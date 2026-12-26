import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AuthUser, EventType, FirmRole } from '@lawfirm/shared';
import { CalendarService } from '../../../calendar/calendar.service';
import { CaseAccessService } from '../../../common/services/case-access.service';
import { PlanQuotaService } from '../../../common/services/plan-quota.service';
import { mayHoldCaseNumber, sameCaseNumber } from '../../../common/utils/case-number';
import { HearingNotice, HearingNoticeExtractionService } from '../../../intelligence/hearing-notice-extraction.service';
import { PrismaService } from '../../../prisma/prisma.module';
import { FirmLinkService } from '../../firm-link.service';
import { buildActionCard, LineMessagingService, QuickReplyItem } from '../../line-messaging.service';
import { LineConversationStoreService } from '../line-conversation-store.service';
import { ConversationSession, ConversationStep as Step, ConversationTarget, FlowType, withActionHints } from '../line-conversation.types';
import { parseFlexibleDate, parseHearingTime, todayInBangkok } from './date-parse.util';
import { buildFieldPickerQuickReply, pickQuickReply, withEscape } from './flow-confirmation.util';

const fields = [
  { key: 'case', label: 'คดี' }, { key: 'date', label: 'วันที่' },
  { key: 'time', label: 'เวลา' }, { key: 'title', label: 'ชนิดนัด' },
];
const expired = 'ขั้นตอนนี้หมดเวลาแล้วครับ';
const ask = 'ได้รูปแล้วครับ ให้อ่านวันนัดจากรูปนี้ไหมครับ (ใช้ 1 เครดิต AI)';
const selectCase = {
  id: true, title: true, ownRef: true, courtName: true,
  blackCaseNumber: true, redCaseNumber: true,
};

interface PhotoData extends Record<string, unknown> {
  messageId: string;
  token: string;
  notice?: HearingNotice;
  index?: number;
  date?: string | null;
  time?: string | null;
  title?: string;
  caseId?: string;
  edited?: boolean;
}

function button(data: PhotoData, action: string, label: string) {
  return { label, text: label, data: `photo:${action}:${data.messageId}:${data.token}` };
}

@Injectable()
export class LineDatePhotoFlowService {
  private readonly logger = new Logger(LineDatePhotoFlowService.name);

  constructor(
    private store: LineConversationStoreService,
    private line: LineMessagingService,
    private quota: PlanQuotaService,
    private extraction: HearingNoticeExtractionService,
    private prisma: PrismaService,
    private access: CaseAccessService,
    private calendar: CalendarService,
    private links: FirmLinkService,
  ) {}

  async start(user: AuthUser, lineUserId: string, messageId: string, target: ConversationTarget) {
    const active = this.store.get(lineUserId);
    if (target.sourceType !== 'user' || (active?.flowType && active.flowType !== FlowType.DATE_PHOTO)) return;
    const data = { messageId, token: randomUUID() };
    const session = this.store.start({
      lineUserId, userId: user.id, firmId: user.firmId, target, data,
      flowType: FlowType.DATE_PHOTO, step: Step.DATE_PHOTO_ASK,
    });
    const prefix = active?.flowType ? 'อ่านได้ทีละรูปครับ จะใช้รูปล่าสุดนะครับ\n' : '';
    const buttons = [button(data, 'read', 'อ่านวันนัด'), button(data, 'skip', 'ไม่ต้อง')];
    const card = withActionHints(buildActionCard(ask, [prefix + ask], buttons), ['อ่านแล้วให้ตรวจก่อน', 'ข้ามรูปนี้']);
    if (!await this.line.push(lineUserId, [card])) await this.reply(session, prefix + ask, buttons);
  }

  async handle(session: ConversationSession, text: string, user: AuthUser): Promise<void> {
    const { lineUserId, step } = session;
    const d = session.data as PhotoData;
    const tap = text.startsWith('photo:') ? text.split(':')[1] : '';
    if (!this.store.current(session) || (text.startsWith('photo:') && (!tap || text !== button(d, tap, '').data))) return this.reply(session, expired);
    if (text === 'ยกเลิก' || (tap === 'skip' && step === Step.DATE_PHOTO_ASK) ||
        (tap === 'discard' && step === Step.DATE_PHOTO_CONFIRM)) {
      this.store.clear(lineUserId);
      return this.reply(session, 'ไม่ได้บันทึกครับ');
    }
    switch (step) {
      case Step.DATE_PHOTO_ASK:
        if (tap !== 'read') return this.reply(session, tap ? expired : 'กดปุ่มอ่านวันนัดหรือไม่ต้องครับ');
        return this.read(session, d, user);
      case Step.DATE_PHOTO_PICK_DATE: {
        if (!tap && d.index !== undefined) return this.enter(session, d, 'date', text, user);
        const index = !tap && /^\d+$/.test(text) ? Number(text) - 1 : Number(tap.match(/^hearing-(\d+)$/)?.[1]);
        if (!d.notice?.hearings[index]) return this.reply(session, expired);
        return this.choose(session, d, index, user);
      }
      case Step.DATE_PHOTO_TIME:
        return tap ? this.reply(session, expired) : this.enter(session, d, 'time', text, user);
      case Step.DATE_PHOTO_CASE_SEARCH:
        if (tap || !text.trim()) return this.reply(session, expired);
        return this.search(session, d, user, text.trim());
      case Step.DATE_PHOTO_CASE_PICK: {
        if (tap === 'search') return this.askCase(session, d);
        const picked = session.searchResults?.find(r => tap === `pick-${r.id}`);
        if (!picked) return this.reply(session, expired);
        return this.confirm(session, { ...d, caseId: picked.id }, user);
      }
      case Step.DATE_PHOTO_CONFIRM: {
        if (tap === 'save') return this.save(session, d, user);
        if (tap !== 'edit') return this.reply(session, tap ? expired : 'กดปุ่มบนการ์ดเพื่อตรวจหรือบันทึกนัดครับ');
        const data = { ...d, token: randomUUID() };
        this.store.update(lineUserId, { step: Step.DATE_PHOTO_EDIT_PICK_FIELD, data });
        return this.reply(session, 'จะแก้ไขข้อมูลไหนครับ?', withEscape(
          buildFieldPickerQuickReply(fields).map((item, i) => button(data, fields[i].key, item.label)),
        ));
      }
      case Step.DATE_PHOTO_EDIT_PICK_FIELD: {
        const field = fields.find(f => f.key === tap);
        if (!field) return this.reply(session, expired);
        const data = { ...d, edited: true, token: randomUUID() };
        if (tap === 'case') return this.askCase(session, data);
        this.store.update(lineUserId, { step: Step.DATE_PHOTO_EDIT_VALUE, data, editingField: tap });
        return this.reply(session, `พิมพ์${field.label}ใหม่ครับ`);
      }
      case Step.DATE_PHOTO_EDIT_VALUE:
        return tap ? this.reply(session, expired) : this.enter(session, d, session.editingField!, text, user);
    }
  }

  private async read(session: ConversationSession, d: PhotoData, user: AuthUser) {
    // Consume this button synchronously before the first await.
    const reading = this.store.update(session.lineUserId, { target: session.target, data: { ...d, token: randomUUID() } })!;
    try {
      await this.quota.assertAiAvailable(user);
    } catch (error) {
      return this.stop(reading, error instanceof ForbiddenException
        ? 'เครดิต AI ไม่พอสำหรับอ่านรูปนี้ครับ' : 'ตรวจเครดิต AI ไม่สำเร็จครับ ลองใหม่อีกครั้ง');
    }
    if (!this.store.current(reading)) return;
    let notice: HearingNotice | null;
    try {
      await this.line.showLoading(session.lineUserId);
      const image = await this.line.getMessageContent(d.messageId);
      if (!this.store.current(reading)) return;
      if (!image) return this.stop(reading, 'ดาวน์โหลดรูปไม่สำเร็จครับ ลองส่งใหม่อีกครั้ง');
      notice = await this.extraction.extract(image);
      if (!notice?.hearings.length) return this.stop(reading, 'อ่านวันนัดไม่ได้ครับ ลองส่งรูปที่ชัดขึ้นอีกครั้ง');
      await this.quota.recordAi(user, 'LINE_PHOTO_DATE');
    } catch {
      this.logger.warn('LINE hearing notice read failed');
      return this.stop(reading, 'อ่านรูปไม่สำเร็จครับ ลองส่งใหม่อีกครั้ง');
    }
    if (!this.store.current(reading)) return;
    const data = { ...d, token: randomUUID(), notice };
    if (notice.hearings.length === 1) return this.choose(reading, data, 0, user);
    this.store.update(session.lineUserId, { step: Step.DATE_PHOTO_PICK_DATE, data });
    const choices = notice.hearings.map((h, i) => `${i + 1}. ${h.dateText} ${h.timeText ?? ''} ${h.title}`);
    await this.reply(reading, `พบหลายวันนัด เลือกทีละนัดหรือพิมพ์ลำดับครับ\n${choices.join('\n')}`,
      withEscape(choices.map((label, i) => button(data, `hearing-${i}`, label))));
  }

  private choose(session: ConversationSession, d: PhotoData, index: number, user: AuthUser) {
    const hearing = d.notice!.hearings[index];
    // An undated fragment in a document cannot safely inherit the current year.
    const date = parseFlexibleDate(hearing.dateText, new Date(), true);
    const time = parseHearingTime(hearing.timeText ?? '');
    return this.advance(session, { ...d, index, date, time, title: hearing.title }, user);
  }

  private enter(session: ConversationSession, d: PhotoData, field: string, text: string, user: AuthUser) {
    const value = field === 'date' ? parseFlexibleDate(text) : field === 'time' ? parseHearingTime(text) : text.trim();
    if (!value || value.length > 200) {
      return this.reply(session, field === 'date' ? 'พิมพ์วันที่ เช่น 19/1/2570 ครับ'
        : field === 'time' ? 'พิมพ์เวลา เช่น 09:00 ครับ' : 'พิมพ์ชนิดนัดไม่เกิน 200 ตัวอักษรครับ');
    }
    return this.advance(session, { ...d, [field]: value, edited: true }, user);
  }

  private advance(session: ConversationSession, d: PhotoData, user: AuthUser): Promise<void> {
    const data = { ...d, token: randomUUID() };
    if (!d.date || d.date < todayInBangkok() || (d.time && this.startAt(d) <= new Date())) {
      this.store.update(session.lineUserId, { step: Step.DATE_PHOTO_PICK_DATE, data: { ...data, date: null } });
      return this.reply(session, 'พิมพ์วันนัดที่ยังไม่ผ่านไป เช่น 19/1/2570 ครับ');
    }
    if (!d.time) {
      this.store.update(session.lineUserId, { step: Step.DATE_PHOTO_TIME, data });
      return this.reply(session, 'นัดกี่โมงครับ พิมพ์เวลา เช่น 09:00');
    }
    return d.caseId ? this.confirm(session, data, user) : this.search(session, data, user);
  }

  private askCase(session: ConversationSession, d: PhotoData) {
    this.store.update(session.lineUserId, {
      step: Step.DATE_PHOTO_CASE_SEARCH, data: { ...d, token: randomUUID() }, searchResults: undefined,
    });
    return this.reply(session, 'พิมพ์ชื่อคดีหรือเลขคดีเพื่อค้นหาครับ');
  }

  private async search(session: ConversationSession, d: PhotoData, user: AuthUser, term?: string) {
    const notice = d.notice!;
    if (!term && !notice.blackCaseNumber && !notice.redCaseNumber) return this.askCase(session, d);
    const contains = { contains: term, mode: 'insensitive' as const };
    const rows = await this.prisma.case.findMany({
      where: { AND: [this.access.getCaseFilterForUser(user), {
        OR: term ? [{ title: contains }, { ownRef: contains }, { blackCaseNumber: contains }, { redCaseNumber: contains }]
          : [...mayHoldCaseNumber('blackCaseNumber', notice.blackCaseNumber), ...mayHoldCaseNumber('redCaseNumber', notice.redCaseNumber)],
      }] },
      select: selectCase, orderBy: { updatedAt: 'desc' }, take: term ? 10 : undefined,
    });
    if (!this.store.current(session)) return;
    const matches = term ? rows : rows.filter(c => sameCaseNumber(c.blackCaseNumber, notice.blackCaseNumber)
      || sameCaseNumber(c.redCaseNumber, notice.redCaseNumber));
    if (!matches.length) return this.askCase(session, d);
    if (!term && matches.length === 1) return this.confirm(session, { ...d, caseId: matches[0].id }, user);
    const results = matches.slice(0, 10).map(c => ({ id: c.id, label: `${c.ownRef} — ${c.title}` }));
    const data = { ...d, token: randomUUID() };
    this.store.update(session.lineUserId, { step: Step.DATE_PHOTO_CASE_PICK, searchResults: results, data });
    const items = pickQuickReply(results).map((item, i) => button(data, `pick-${results[i].id}`, item.label));
    await this.reply(session, `เลือกคดีครับ\n${results.map(r => r.label).join('\n')}`,
      withEscape([...items, button(data, 'search', 'ค้นหาใหม่')]));
  }

  private startAt(d: PhotoData) {
    return new Date(`${d.date}T${d.time}:00+07:00`);
  }

  private async confirm(session: ConversationSession, d: PhotoData, user: AuthUser) {
    const c = await this.prisma.case.findFirst({
      where: { id: d.caseId, ...this.access.getCaseFilterForUser(user) }, select: selectCase,
    });
    if (!this.store.current(session)) return;
    if (!c) return this.stop(session, 'ไม่พบคดีหรือไม่มีสิทธิ์เข้าถึงครับ');
    const data = { ...d, token: randomUUID() };
    this.store.update(session.lineUserId, { step: Step.DATE_PHOTO_CONFIRM, data, editingField: undefined });
    const notice = d.notice!;
    const number = [notice.blackCaseNumber, notice.redCaseNumber].filter(Boolean).join(' / ');
    const matched = sameCaseNumber(c.blackCaseNumber, notice.blackCaseNumber)
      || sameCaseNumber(c.redCaseNumber, notice.redCaseNumber);
    const day = this.startAt(d).toLocaleDateString('th-TH', {
      weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok',
    }).replace(/^วัน/, '').replace('ที่ ', ' ');
    const title = 'ตรวจวันนัดก่อนบันทึก';
    const buttons = [button(data, 'save', 'บันทึกนัด'), button(data, 'edit', 'แก้ไข'), button(data, 'discard', 'ไม่บันทึก')];
    const lines = [
      title, `ศาล  ${notice.courtName ?? c.courtName ?? 'ไม่ระบุ'}`,
      `เลขคดี  ${number || c.blackCaseNumber || c.redCaseNumber || c.ownRef}`,
      `คดี  ${number && !matched ? c.ownRef + ' — ' : ''}${c.title}`, `นัด  ${d.title}`, `วันเวลา  ${day} ${d.time} น.`,
      `ข้อความในรูป: “${notice.hearings[d.index!].excerpt}”`,
    ];
    const card = withActionHints(buildActionCard(title, lines, buttons), ['เพิ่มในคดี', 'แก้ข้อมูล', 'ทิ้งรายการ']);
    if (!await this.line.push(session.lineUserId, [card])) {
      await this.reply(session, lines.join('\n'), buttons);
    }
  }

  private async save(session: ConversationSession, d: PhotoData, user: AuthUser) {
    const startAt = this.startAt(d);
    if (startAt <= new Date()) return this.advance(session, d, user);
    this.store.clear(session.lineUserId);
    const caseId = d.caseId!;
    let result: string | null;
    try {
      result = await this.prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT "id" FROM "Case" WHERE "id" = ${caseId} AND "firmId" = ${user.firmId} FOR UPDATE`;
        const scope = this.access.getCaseFilterForUser(user);
        const c = await tx.case.findFirst({ where: { id: caseId, ...scope }, select: { leadLawyerId: true } });
        if (!c) return null;
        const existing = await tx.calendarEvent.findFirst({
          where: { caseId, case: scope, startAt, type: EventType.COURT_DATE }, select: { id: true },
        });
        if (existing) return '';
        const lawyer = [FirmRole.LAWYER, FirmRole.SENIOR_LAWYER].includes(user.firmRole);
        const event = await this.calendar.createInternal({
          caseId, type: EventType.COURT_DATE, startAt: startAt.toISOString(), title: d.title!,
          courtName: d.notice!.courtName ?? undefined, description: d.notice!.hearings[d.index!].excerpt,
          assigneeIds: [lawyer ? user.id : c.leadLawyerId],
        }, user.id, tx);
        await tx.auditLog.create({ data: {
          userId: user.id, firmId: user.firmId, action: 'LINE_PHOTO_DATE_SAVED',
          metadata: { eventId: event.id, edited: !!d.edited },
        } });
        return event.id;
      });
    } catch {
      this.logger.warn('LINE hearing save failed');
      if (!this.store.get(session.lineUserId)) this.store.start(session);
      return this.reply(session, 'บันทึกนัดไม่สำเร็จครับ ลองกดบันทึกอีกครั้ง');
    }
    if (result === null) return this.reply(session, 'ไม่พบคดีหรือไม่มีสิทธิ์เข้าถึงครับ');
    if (!result) return this.reply(session, 'คดีนี้มีนัดศาลเวลานี้อยู่แล้วครับ');
    const text = 'บันทึกนัดแล้วครับ\nจะเตือนก่อนวันนัดตามที่ตั้งไว้';
    const uri = `${this.links.originForSlug(user.firmSlug)}/court-day/${result}`;
    const card = buildActionCard(text, [text], []);
    const footer = { ...card.contents.footer, contents: [
      { type: 'button', style: 'secondary', action: { type: 'uri', label: 'เปิดนัดนี้', uri } },
    ] };
    const saved = withActionHints({ ...card, contents: { ...card.contents, footer } }, ['ดูรายละเอียดนัดในสำนวน']);
    if (!await this.line.push(session.lineUserId, [saved])) {
      await this.reply(session, `${text}\nเปิดนัดนี้ ${uri}`);
    }
  }

  private async stop(session: ConversationSession, text: string) {
    if (!this.store.current(session)) return;
    this.store.clear(session.lineUserId);
    await this.reply(session, text);
  }

  private async reply(session: ConversationSession, text: string, items?: QuickReplyItem[]) {
    const token = session.target.replyToken;
    if (token && await this.line.replyWithQuickReply(token, text, items)) return;
    await this.line.pushTo(session.lineUserId, text, items);
  }
}
