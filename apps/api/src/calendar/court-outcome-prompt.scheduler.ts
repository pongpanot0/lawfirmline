import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AuthUser, FirmRole } from '@lawfirm/shared';
import { CaseAccessService } from '../common/services/case-access.service';
import { addBangkokDays, bangkokDayKey, formatBangkokDateThai, formatBangkokTime } from '../common/utils/bangkok-time';
import { NotificationCategory, Prisma } from '../generated/prisma';
import { isBangkokWorkingDay, usersOnLeave } from '../holidays/working-day';
import { withActionHints } from '../notifications/line-conversation/line-conversation.types';
import { buildActionCard, LineMessagingService } from '../notifications/line-messaging.service';
import { NotificationCenterService } from '../notifications/notification-center.service';
import { PrismaService } from '../prisma/prisma.module';
import { eventForUserWhere } from './event-people';

type Prompt = {
  id: string;
  firmId: string;
  updatedAt: Date;
  card: ReturnType<typeof withActionHints>;
};

@Injectable()
export class CourtOutcomePromptScheduler {
  private readonly logger = new Logger(CourtOutcomePromptScheduler.name);

  constructor(
    private prisma: PrismaService,
    private access: CaseAccessService,
    private center: NotificationCenterService,
    private line: LineMessagingService,
  ) {}

  @Cron('0 16 * * 1-5', { timeZone: 'Asia/Bangkok' })
  async processPrompts(now = new Date()) {
    if (!await isBangkokWorkingDay(this.prisma, now)) return;
    const cutoff = new Date(`${bangkokDayKey(now)}T15:00:00+07:00`);
    const pending: Prisma.CalendarEventWhereInput = {
      type: 'COURT_DATE', outcomeAskedAt: null, startAt: { gte: addBangkokDays(cutoff, -4), lt: cutoff },
      OR: [{ courtDay: null }, { courtDay: { completedAt: null } }],
    };
    const members = await this.prisma.firmMember.findMany({
      // Match TenantService.buildAuthUser's default membership for a LINE tap.
      where: { user: { lineUserId: { not: null } } },
      orderBy: { createdAt: 'asc' }, distinct: ['userId'],
      select: { userId: true, firmId: true, role: true, user: { select: { lineUserId: true } } },
    });
    const ids = [...new Set(members.map(m => m.userId))];
    if (!ids.length) return;
    const [channels, away] = await Promise.all([
      this.center.channelsFor(ids, NotificationCategory.CALENDAR), usersOnLeave(this.prisma, ids, now, true),
    ]);
    const batches = new Map<string, Prompt[]>();
    // LINE account -> what its owner may be asked about, for the check right before sending.
    const allowed = new Map<string, Prisma.CalendarEventWhereInput>();
    for (const { userId, firmId, role, user } of members) {
      const to = user.lineUserId;
      if (role === FirmRole.EXTERNAL || !to || !channels.get(userId)?.line || away.has(userId)) continue;
      const batch = batches.get(to) ?? [];
      if (batch.length >= 5) continue;
      const auth = { id: userId, firmId, firmRole: role } as AuthUser;
      const openCase: Prisma.CaseWhereInput = { ...this.access.getCaseFilterForUser(auth), status: { notIn: ['CLOSED', 'ARCHIVED'] } };
      allowed.set(to, {
        ...eventForUserWhere(userId),
        case: { ...openCase, firm: { members: { some: { userId, role, user: { lineUserId: to } } } } },
      });
      const events = await this.prisma.calendarEvent.findMany({
        where: { AND: [pending, eventForUserWhere(userId)], case: openCase },
        select: {
          id: true, updatedAt: true, startAt: true, title: true, courtName: true,
          case: { select: { courtName: true, blackCaseNumber: true, redCaseNumber: true, ownRef: true } },
        },
        orderBy: [{ startAt: 'asc' }, { id: 'asc' }], take: 5 - batch.length,
      });
      for (const e of events) {
        const today = bangkokDayKey(now) === bangkokDayKey(e.startAt);
        const heading = today ? 'นัดวันนี้เป็นอย่างไรครับ' : 'นัดนี้เป็นอย่างไรครับ';
        const ref = e.case.blackCaseNumber ?? e.case.redCaseNumber ?? e.case.ownRef;
        const button = (action: string, label: string) => ({ label, text: label, data: `court:${action}:${e.id}` });
        const card = buildActionCard(heading, [
          heading, e.title, [e.courtName ?? e.case.courtName, ref].filter(Boolean).join(' '),
          `${today ? '' : formatBangkokDateThai(e.startAt) + ' '}${formatBangkokTime(e.startAt)} น.`,
        ], [button('next', 'มีนัดต่อ'), button('done', 'ไม่มีนัดต่อ'), button('later', 'ไว้ทีหลัง')]);
        batch.push({
          id: e.id, firmId, updatedAt: e.updatedAt,
          card: withActionHints(card, ['ระบุวันนัดใหม่', 'กรอกแค่ผล', 'ข้ามครั้งนี้']),
        });
      }
      if (batch.length) batches.set(to, batch);
    }

    // One claim per event even with co-counsel. Keep the claim if anyone received it.
    const claims = new Map<string, Prompt | null>();
    const delivered = new Set<string>();
    // Nothing below may throw: hearings already claimed would never be asked about again.
    const failed = (what: string) => (err: unknown) => {
      this.logger.warn(`LINE court result prompt: ${what} failed: ${err instanceof Error ? err.message : err}`);
    };
    for (const [to, batch] of batches) {
      const mayAsk = allowed.get(to);
      if (!mayAsk) continue;
      const ready: Prompt[] = [];
      for (const prompt of batch) {
        const { id, firmId, updatedAt } = prompt;
        if (!claims.has(id)) {
          const claim = await this.prisma.calendarEvent.updateMany({
            where: { ...pending, id, updatedAt, case: { firmId, deletedAt: null } },
            // A notification must not invalidate an open court-day editor.
            data: { outcomeAskedAt: now, updatedAt },
          }).catch(failed('claim'));
          claims.set(id, claim?.count === 1 ? prompt : null);
        }
        if (claims.get(id)) ready.push(prompt);
      }
      if (!ready.length) continue;
      // Sending to everyone takes a while: access, role or the LINE link may be gone by now.
      const permitted = await this.prisma.calendarEvent.findMany({
        where: { ...mayAsk, id: { in: ready.map(p => p.id) } }, select: { id: true },
      }).catch(failed('access check'));
      const still = new Set(permitted?.map(e => e.id));
      const sending = ready.filter(p => still.has(p.id));
      if (!sending.length) continue;
      const sent = await this.line.push(to, sending.map(p => p.card)).catch(() => false);
      if (sent) sending.forEach(p => delivered.add(p.id));
      else this.logger.warn('LINE court result prompt push failed');
    }
    for (const [id, prompt] of claims) {
      if (!prompt || delivered.has(id)) continue;
      await this.prisma.calendarEvent.updateMany({
        where: { id, outcomeAskedAt: now, case: { firmId: prompt.firmId } },
        data: { outcomeAskedAt: null },
      }).catch(failed(`release of ${id}`));
    }
  }
}
