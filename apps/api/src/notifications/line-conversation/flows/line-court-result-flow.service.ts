import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuthUser, COURT_EVENT_KIND_LABELS, CourtEventKind } from '@lawfirm/shared';
import { randomUUID } from 'crypto';
import { CourtDayService } from '../../../calendar/court-day.service';
import { CourtDayStateDto } from '../../../calendar/dto/court-day.dto';
import { CaseAccessService } from '../../../common/services/case-access.service';
import { bangkokDayKey, formatBangkokDateThai } from '../../../common/utils/bangkok-time';
import { PrismaService } from '../../../prisma/prisma.module';
import { buildActionCard, LineMessagingService, QuickReplyItem } from '../../line-messaging.service';
import { LineConversationStoreService } from '../line-conversation-store.service';
import { ConversationSession, ConversationStep as Step, ConversationTarget, FlowType, withActionHints } from '../line-conversation.types';
import { parseFlexibleDate, parseHearingTime, todayInBangkok } from './date-parse.util';
import { withEscape } from './flow-confirmation.util';

type Day = Awaited<ReturnType<CourtDayService['get']>>;
interface ResultData extends Record<string, unknown> {
  eventId: string;
  nextHearing: boolean;
  outcome?: string;
  date?: string;
  time?: string;
  nextKind?: CourtEventKind;
  token?: string;
  version?: number;
  updatedAt?: string;
}

const expired = 'ขั้นตอนนี้หมดเวลาแล้วครับ';
function askOutcome(day: Day) {
  return bangkokDayKey(day.event.startAt) === todayInBangkok()
    ? 'พิมพ์ผลนัดวันนี้สั้น ๆ ได้เลยครับ' : 'พิมพ์ผลนัดนี้สั้น ๆ ได้เลยครับ';
}
const kinds = Object.values(CourtEventKind);
const unavailable = 'ไม่พบนัดศาลหรือไม่มีสิทธิ์เข้าถึงครับ';
const completed = 'บันทึกผลนัดนี้แล้วครับ';

function button(d: ResultData, action: string, label: string) {
  return { label, text: label, data: `court:${action}:${d.eventId}:${d.token}` };
}

function nextAt(d: ResultData) {
  return new Date(`${d.date}T${d.time}:00+07:00`);
}

@Injectable()
export class LineCourtResultFlowService {
  private readonly logger = new Logger(LineCourtResultFlowService.name);
  constructor(
    private store: LineConversationStoreService,
    private line: LineMessagingService,
    private court: CourtDayService,
    private prisma: PrismaService,
    private access: CaseAccessService,
  ) {}

  async begin(user: AuthUser, lineUserId: string, target: ConversationTarget, action: string, eventId: string) {
    const context = { lineUserId, target };
    const day = await this.load(context, user, eventId);
    if (!day) return;
    if (action === 'later') return this.reply(context, 'ไว้บันทึกผลนัดทีหลังได้ครับ');
    if (this.store.get(lineUserId)?.flowType) return this.reply(context, 'ทำรายการเดิมให้เสร็จหรือพิมพ์ "ยกเลิก" ก่อนครับ');
    this.store.start({
      ...context, userId: user.id, firmId: user.firmId, flowType: FlowType.COURT_RESULT,
      step: Step.COURT_RESULT_OUTCOME, data: { eventId, nextHearing: action === 'next' },
    });
    await this.reply(context, askOutcome(day));
  }

  private async load(context: Pick<ConversationSession, 'lineUserId' | 'target'>, user: AuthUser, id: string, session?: ConversationSession) {
    let day: Day;
    try {
      day = await this.court.get(user, id);
    } catch (error) {
      if (session && this.store.current(session)) this.store.clear(context.lineUserId);
      await this.reply(context, unavailable);
      return;
    }
    if (day.workspace.completedAt || day.event.startAt > new Date()) {
      if (session && this.store.current(session)) this.store.clear(context.lineUserId);
      await this.reply(context, day.workspace.completedAt ? completed : 'ยังไม่ถึงเวลานัดครับ');
      return;
    }
    return day;
  }

  async handle(session: ConversationSession, text: string, user: AuthUser): Promise<void> {
    const d = session.data as ResultData;
    const tap = text.startsWith('court:') ? text.split(':')[1] : '';
    if (text.startsWith('court:') && (!d.token || !tap || text !== button(d, tap, '').data)) {
      return this.reply(session, expired);
    }
    const day = await this.load(session, user, d.eventId, session);
    if (!day) return;
    if (!this.store.current(session)) return this.reply(session, expired);
    const input = text.trim();
    const change = (step: Step, data: ResultData) => this.store.update(session.lineUserId, { step, data });
    switch (session.step) {
      case Step.COURT_RESULT_OUTCOME: {
        if (!input || input.length > 280) return this.reply(session, 'พิมพ์ผลนัดสั้น ๆ ไม่เกิน 280 ตัวอักษรครับ');
        const data = { ...d, outcome: input };
        if (!d.nextHearing) return this.confirm(session, data, user, day);
        change(Step.COURT_RESULT_DATE, data);
        return this.reply(session, 'นัดครั้งต่อไปวันที่เท่าไรครับ');
      }
      case Step.COURT_RESULT_DATE: {
        const date = parseFlexibleDate(input);
        if (!date || date < todayInBangkok()) return this.reply(session, 'พิมพ์วันนัดที่ยังไม่ผ่านไป เช่น 16/2/2570 ครับ');
        change(Step.COURT_RESULT_TIME, { ...d, date });
        return this.reply(session, 'นัดกี่โมงครับ');
      }
      case Step.COURT_RESULT_TIME: {
        const time = parseHearingTime(input);
        if (!time || nextAt({ ...d, time }) <= new Date()) return this.reply(session, 'พิมพ์เวลาที่ยังไม่ผ่านไป เช่น 09:00 ครับ');
        const data = { ...d, time, token: randomUUID() };
        change(Step.COURT_RESULT_KIND, data);
        return this.reply(session, 'เลือกชนิดนัดถัดไปได้เลยครับ',
          withEscape(kinds.map(k => button(data, `kind-${k}`, COURT_EVENT_KIND_LABELS[k]))));
      }
      case Step.COURT_RESULT_KIND: {
        const nextKind = kinds.find(k => tap === `kind-${k}` || COURT_EVENT_KIND_LABELS[k] === input);
        if (!nextKind) return this.reply(session, tap ? expired : 'เลือกชนิดนัดจากปุ่มครับ');
        return this.confirm(session, { ...d, nextKind }, user, day);
      }
      case Step.COURT_RESULT_CONFIRM:
        if (tap === 'edit') {
          change(Step.COURT_RESULT_OUTCOME, { eventId: d.eventId, nextHearing: d.nextHearing });
          return this.reply(session, askOutcome(day));
        }
        if (tap !== 'save') return this.reply(session, tap ? expired : 'กดบันทึกหรือแก้ไขบนการ์ดครับ');
        return this.save(session, d, user, day);
    }
  }

  private async confirm(session: ConversationSession, d: ResultData, user: AuthUser, day: Day, conflict = false) {
    const { event, workspace } = day;
    // CourtDay.get authorizes the event. Only the display numbers are absent from its projection.
    const numbers = await this.prisma.case.findFirst({
      where: { id: event.caseId, ...this.access.getCaseFilterForUser(user) },
      select: { blackCaseNumber: true, redCaseNumber: true },
    });
    if (!this.store.current(session)) return;
    if (!numbers) {
      this.store.clear(session.lineUserId);
      return this.reply(session, unavailable);
    }
    const data = { ...d, token: randomUUID(), version: workspace.version, updatedAt: event.updatedAt.toISOString() };
    this.store.update(session.lineUserId, { step: Step.COURT_RESULT_CONFIRM, data });
    const title = 'ตรวจก่อนบันทึกผลนัด';
    const state = workspace.state as unknown as CourtDayStateDto;
    const effects = [d.nextHearing && 'เพิ่มนัดถัดไป', state.clientDraft && 'ร่างรายงานลูกความให้'].filter(Boolean);
    const lines = [
      title, conflict ? 'มีคนแก้ไขนัดนี้แล้วครับ ตรวจข้อมูลแล้วยืนยันอีกครั้ง' : '',
      [event.courtName ?? event.case.courtName, numbers.blackCaseNumber ?? numbers.redCaseNumber ?? event.case.ownRef].filter(Boolean).join(' '),
      `ผลนัด  ${d.outcome}`,
      `นัดต่อ  ${d.nextKind ? COURT_EVENT_KIND_LABELS[d.nextKind] : 'ไม่มีนัดต่อ'}`,
      d.nextHearing ? `วันเวลา  ${formatBangkokDateThai(nextAt(d)).split(' ').slice(1).join(' ')} ${d.time} น.` : '',
      [effects.length ? `ระบบจะ${effects.join('และ')}` : '', 'ยังไม่ส่งถึงลูกความ'].filter(Boolean).join(' '),
    ];
    const buttons = [button(data, 'save', 'บันทึก'), button(data, 'edit', 'แก้ไข')];
    const card = withActionHints(buildActionCard(title, lines, buttons), ['เก็บผลนัดในคดี', 'เปลี่ยนข้อมูล']);
    if (!await this.line.push(session.lineUserId, [card])) {
      await this.reply(session, lines.filter(Boolean).join('\n'), buttons);
    }
  }

  private async save(session: ConversationSession, d: ResultData, user: AuthUser, day: Day) {
    const { event, workspace } = day;
    if (workspace.version !== d.version || event.updatedAt.toISOString() !== d.updatedAt) {
      return this.confirm(session, d, user, day, true);
    }
    // Keep the session busy while saving, but invalidate the button immediately.
    const busy = this.store.update(session.lineUserId, { target: session.target, data: { ...d, token: undefined } })!;
    let kept = false;
    try {
      const state = workspace.state as unknown as CourtDayStateDto;
      const saved = await this.court.save(user, d.eventId, {
        version: workspace.version,
        state: {
          ...state, outcome: d.outcome!, nextHearing: d.nextHearing, nextKind: d.nextKind,
          nextTitle: d.nextKind ? COURT_EVENT_KIND_LABELS[d.nextKind] : '',
          nextAt: d.nextHearing ? nextAt(d).toISOString() : '',
        },
      });
      kept = true;
      const latest = await this.court.get(user, d.eventId);
      if (!latest.workspace.completedAt) {
        if (latest.workspace.version !== saved.version || latest.event.updatedAt.toISOString() !== d.updatedAt) {
          return this.confirm(busy, d, user, latest, true);
        }
        await this.court.complete(user, d.eventId, {
          version: latest.workspace.version, eventUpdatedAt: latest.event.updatedAt.toISOString(),
        });
      }
    } catch (error) {
      if (error instanceof ConflictException) {
        const latest = await this.load(busy, user, d.eventId, busy);
        if (latest) await this.confirm(busy, d, user, latest, true);
        return;
      }
      if (this.store.current(busy)) this.store.clear(session.lineUserId);
      if (error instanceof NotFoundException || error instanceof ForbiddenException) return this.reply(session, unavailable);
      this.logger.warn('LINE court result could not be recorded');
      return this.reply(session, kept
        ? 'เก็บผลไว้แล้วครับ แต่ยังปิดนัดไม่สำเร็จ เปิดนัดนี้ในสำนวนเพื่อบันทึกให้เสร็จ'
        : 'บันทึกผลไม่สำเร็จครับ กรุณาตรวจข้อมูลนัดในสำนวน');
    }
    if (this.store.current(busy)) this.store.clear(session.lineUserId);
    await this.reply(session, completed);
  }

  private async reply(context: Pick<ConversationSession, 'lineUserId' | 'target'>, text: string, items?: QuickReplyItem[]) {
    const token = context.target.replyToken;
    if (token && await this.line.replyWithQuickReply(token, text, items)) return;
    await this.line.pushTo(context.lineUserId, text, items);
  }
}
