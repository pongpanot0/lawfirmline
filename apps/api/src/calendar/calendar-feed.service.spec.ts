import { FirmRole, SubscriptionPlan } from '@lawfirm/shared';
import { CaseAccessService } from '../common/services/case-access.service';
import { PublicCalendarFeedController } from './calendar-feed.controller';
import { buildIcs, CalendarFeedService, FeedEvent } from './calendar-feed.service';

const event = (over: Partial<FeedEvent> = {}): FeedEvent => ({
  id: 'ev1', caseId: 'c1', type: 'COURT_DATE', courtEventKind: 'WITNESS_HEARING', courtName: 'ศาลแพ่ง, ห้อง 5; ชั้น 2',
  startAt: new Date('2027-01-12T02:00:00Z'), endAt: null, updatedAt: new Date('2026-12-01T00:00:00Z'),
  case: { blackCaseNumber: 'พ.123/2569', redCaseNumber: null, ownRef: 'TSB1' }, ...over,
});

describe('buildIcs', () => {
  it('writes UTC times, a stable UID, escaped text and CRLF lines', () => {
    const ics = buildIcs('สำนวน', [event()], 'https://f.samnuan.com');
    expect(ics).toContain('DTSTART:20270112T020000Z\r\nDTEND:20270112T030000Z\r\n');
    expect(ics).toContain('UID:ev1@samnuan\r\n');
    expect(ics).toContain('SUMMARY:สืบพยาน พ.123/2569\r\n');
    expect(ics.replace(/\r\n /g, '')).toContain('LOCATION:ศาลแพ่ง\\, ห้อง 5\\; ชั้น 2');
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('folds long Thai lines at 75 octets without breaking a character', () => {
    const court = 'ศาลแพ่งกรุงเทพใต้'.repeat(12);
    const ics = buildIcs('x', [event({ courtName: court })], 'https://f.samnuan.com');
    expect(Math.max(...ics.split('\r\n').map((line) => Buffer.byteLength(line)))).toBeLessThanOrEqual(75);
    expect(ics).not.toContain('\uFFFD');
    expect(ics.replace(/\r\n /g, '')).toContain(`LOCATION:${court}`);
  });

  it('cannot be broken out of by a line break in a court name', () => {
    const ics = buildIcs('x', [event({ courtName: 'ศาล\r\nEND:VCALENDAR' })], 'https://f.samnuan.com');
    expect(ics.match(/^END:VCALENDAR/gm)).toHaveLength(1);
  });
});

describe('CalendarFeedService', () => {
  let feed: any;
  let member: any;
  let prisma: any;
  let service: CalendarFeedService;
  const user = { id: 'u1', firmId: 'f1', firmSlug: 'f', firmRole: FirmRole.LAWYER, subscriptionPlan: SubscriptionPlan.FIRM } as any;

  beforeEach(() => {
    feed = null;
    member = user;
    prisma = {
      calendarFeed: {
        findUnique: jest.fn(async ({ where }: any) => (feed && (where.userId_firmId || where.tokenHash === feed.tokenHash) ? feed : null)),
        upsert: jest.fn(async ({ create }: any) => { feed = { id: 'feed1', ...create }; }),
        deleteMany: jest.fn(async () => { feed = null; }),
        updateMany: jest.fn(),
      },
      calendarEvent: { findMany: jest.fn(async () => [event()]) },
    };
    service = new CalendarFeedService(prisma, { buildAuthUser: jest.fn(async () => member) } as any, new CaseAccessService(prisma),
      { originForSlug: () => 'https://f.samnuan.com' } as any, { get: (key: string) => (key === 'API_PUBLIC_URL' ? 'https://api.test/' : undefined) } as any);
  });
  const file = (url: string) => url.split('/').pop()!;

  it('forbids caching, so a revoked address stops working at once', async () => {
    const res = { set: jest.fn() };
    await new PublicCalendarFeedController({ render: async () => 'BEGIN:VCALENDAR' } as any).render('x.ics', res as any);
    expect(res.set.mock.calls[0][0]['Cache-Control']).toBe('private, no-store');
  });

  it('stores only a hash, and a new link kills the old one', async () => {
    const first = await service.rotate(user, 'MINE');
    expect(first.url).toMatch(/^https:\/\/api\.test\/calendar-feed\/[\w-]{43}\.ics$/);
    expect(JSON.stringify(feed)).not.toContain(file(first.url).replace('.ics', ''));
    const second = await service.rotate(user, 'MINE');
    await expect(service.render(file(first.url))).rejects.toThrow('ไม่พบปฏิทิน');
    await expect(service.render(file(second.url))).resolves.toContain('BEGIN:VEVENT');
  });

  it('answers a removed member exactly like an unknown token', async () => {
    const { url } = await service.rotate(user, 'MINE');
    member = null;
    const removed = await service.render(file(url)).catch((e) => e.getResponse());
    const unknown = await service.render(`${'A'.repeat(43)}.ics`).catch((e) => e.getResponse());
    const malformed = await service.render('x').catch((e) => e.getResponse());
    expect(removed).toEqual(unknown);
    expect(malformed).toEqual(unknown);
    expect(prisma.calendarEvent.findMany).not.toHaveBeenCalled();
  });

  it('limits both scopes to cases the user can open now, and never selects names or titles', async () => {
    const { url } = await service.rotate(user, 'TEAM');
    await service.render(file(url));
    const { where, select } = prisma.calendarEvent.findMany.mock.calls[0][0];
    expect(where.AND).toEqual([{ case: new CaseAccessService(prisma).getCaseFilterForUser(user) }]);
    expect(select).not.toHaveProperty('title');
    expect(select).not.toHaveProperty('description');
    expect(Object.keys(select.case.select)).toEqual(['blackCaseNumber', 'redCaseNumber', 'ownRef']);
  });

  it('falls back to own dates after a downgrade, and refuses a new team link', async () => {
    const { url } = await service.rotate(user, 'TEAM');
    member = { ...user, subscriptionPlan: SubscriptionPlan.FREE };
    await service.render(file(url));
    expect(prisma.calendarEvent.findMany.mock.calls[0][0].where.AND).toHaveLength(2);
    expect(await service.status(member)).toMatchObject({ active: true, scope: 'MINE', teamAllowed: false });
    await expect(service.rotate(member, 'TEAM')).rejects.toMatchObject({ response: { code: 'PLAN_FEATURE_LOCKED' } });
  });
});
