import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuthUser, CalendarFeedScope, CalendarFeedStatus, COURT_EVENT_KIND_LABELS, CourtEventKind, DEFAULT_ROOT_DOMAIN,
  PLAN_CONFIG, PLAN_FEATURE_LOCKED,
} from '@lawfirm/shared';
import { createHash, randomBytes } from 'node:crypto';
import { CaseAccessService } from '../common/services/case-access.service';
import { FirmLinkService } from '../notifications/firm-link.service';
import { PrismaService } from '../prisma/prisma.module';
import { TenantService } from '../saas/tenant.service';
import { eventForUserWhere } from './event-people';

const DAY_MS = 86_400_000;
const PAST_DAYS = 30;
const FUTURE_DAYS = 365;
const FETCH_STAMP_MS = 5 * 60_000;
const DEFAULT_LENGTH_MS = 60 * 60_000;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const teamAllowed = (user: AuthUser) => !user.subscriptionPlan || PLAN_CONFIG[user.subscriptionPlan].maxUsers > 1;

export type FeedEvent = {
  id: string; caseId: string; type: string; courtEventKind: string | null; courtName: string | null;
  startAt: Date; endAt: Date | null; updatedAt: Date;
  case: { blackCaseNumber: string | null; redCaseNumber: string | null; ownRef: string };
};

const TYPE_LABELS: Record<string, string> = { COURT_DATE: 'นัดศาล', CLIENT_MEETING: 'นัดลูกความ', DEADLINE: 'วันครบกำหนด', OTHER: 'นัดหมาย' };

function kindLabel(event: FeedEvent) {
  const kind = event.courtEventKind as CourtEventKind | null;
  return event.type === 'COURT_DATE' && kind && kind !== CourtEventKind.OTHER ? COURT_EVENT_KIND_LABELS[kind] : TYPE_LABELS[event.type] ?? TYPE_LABELS.OTHER;
}

const utc = (date: Date) => date.toISOString().replace(/[-:]|\.\d{3}/g, '');
const text = (value: string) => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');

/** RFC 5545: at most 75 octets a line, and never cut inside a UTF-8 character. */
function fold(line: string): string {
  let out = '';
  let bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > 75) {
      out += '\r\n ';
      bytes = 1;
    }
    out += char;
    bytes += size;
  }
  return out;
}

/** The typed title, the case title and the client's name are left out on purpose: calendars get shared. */
export function buildIcs(name: string, events: FeedEvent[], origin: string): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Samnuan//Calendar//TH', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${text(name)}`, 'X-PUBLISHED-TTL:PT1H'];
  for (const event of events) {
    const link = `${origin}/cases/${event.caseId}`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.id}@samnuan`,
      `DTSTAMP:${utc(event.updatedAt)}`,
      `DTSTART:${utc(event.startAt)}`,
      `DTEND:${utc(event.endAt && event.endAt > event.startAt ? event.endAt : new Date(event.startAt.getTime() + DEFAULT_LENGTH_MS))}`,
      `SUMMARY:${text(`${kindLabel(event)} ${event.case.blackCaseNumber || event.case.redCaseNumber || event.case.ownRef}`)}`,
      ...(event.courtName ? [`LOCATION:${text(event.courtName)}`] : []),
      `DESCRIPTION:${text(`เปิดในสำนวน: ${link}`)}`,
      `URL:${link}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

@Injectable()
export class CalendarFeedService {
  constructor(
    private prisma: PrismaService,
    private tenant: TenantService,
    private caseAccess: CaseAccessService,
    private links: FirmLinkService,
    private config: ConfigService,
  ) {}

  async status(user: AuthUser): Promise<CalendarFeedStatus> {
    const feed = await this.prisma.calendarFeed.findUnique({ where: { userId_firmId: { userId: user.id, firmId: user.firmId } } });
    const allowed = teamAllowed(user);
    return {
      active: !!feed,
      scope: feed?.scope === 'TEAM' && allowed ? 'TEAM' : 'MINE',
      createdAt: feed?.createdAt.toISOString() ?? null,
      lastFetchedAt: feed?.lastFetchedAt?.toISOString() ?? null,
      teamAllowed: allowed,
    };
  }

  /** Creates the link, or replaces it: the old address stops working at once. The token is never readable again. */
  async rotate(user: AuthUser, scope: CalendarFeedScope): Promise<{ url: string; scope: CalendarFeedScope }> {
    if (scope === 'TEAM' && !teamAllowed(user)) {
      throw new ForbiddenException({ code: PLAN_FEATURE_LOCKED, message: 'นัดทั้งทีมใช้ได้ตั้งแต่แพ็กเกจ Team' });
    }
    const token = randomBytes(32).toString('base64url');
    const data = { tokenHash: hash(token), scope, createdAt: new Date(), lastFetchedAt: null };
    await this.prisma.calendarFeed.upsert({
      where: { userId_firmId: { userId: user.id, firmId: user.firmId } },
      create: { userId: user.id, firmId: user.firmId, ...data }, update: data,
    });
    return { url: `${this.apiOrigin()}/calendar-feed/${token}.ics`, scope };
  }

  async revoke(user: AuthUser) {
    await this.prisma.calendarFeed.deleteMany({ where: { userId: user.id, firmId: user.firmId } });
  }

  /** Every fetch re-reads membership, role, plan and case access. Every refusal looks the same. */
  async render(file: string): Promise<string> {
    const token = /^([A-Za-z0-9_-]{43})\.ics$/.exec(file)?.[1];
    const feed = token ? await this.prisma.calendarFeed.findUnique({ where: { tokenHash: hash(token) } }) : null;
    const user = feed ? await this.tenant.buildAuthUser(feed.userId, feed.firmId) : null;
    if (!feed || !user) throw new NotFoundException('ไม่พบปฏิทิน');

    const now = Date.now();
    const team = feed.scope === 'TEAM' && teamAllowed(user);
    const events = await this.prisma.calendarEvent.findMany({
      where: {
        AND: [{ case: this.caseAccess.getCaseFilterForUser(user) }, ...(team ? [] : [eventForUserWhere(user.id)])],
        startAt: { gte: new Date(now - PAST_DAYS * DAY_MS), lte: new Date(now + FUTURE_DAYS * DAY_MS) },
      },
      select: {
        id: true, caseId: true, type: true, courtEventKind: true, courtName: true, startAt: true, endAt: true, updatedAt: true,
        case: { select: { blackCaseNumber: true, redCaseNumber: true, ownRef: true } },
      },
      orderBy: { startAt: 'asc' },
    });
    await this.prisma.calendarFeed.updateMany({
      where: { id: feed.id, OR: [{ lastFetchedAt: null }, { lastFetchedAt: { lt: new Date(now - FETCH_STAMP_MS) } }] },
      data: { lastFetchedAt: new Date(now) },
    });
    return buildIcs(team ? 'สำนวน นัดทั้งทีม' : 'สำนวน นัดของฉัน', events, this.links.originForSlug(user.firmSlug));
  }

  private apiOrigin() {
    return (this.config.get<string>('API_PUBLIC_URL')?.trim() || `https://api.${this.config.get<string>('ROOT_DOMAIN') ?? DEFAULT_ROOT_DOMAIN}`).replace(/\/$/, '');
  }
}
