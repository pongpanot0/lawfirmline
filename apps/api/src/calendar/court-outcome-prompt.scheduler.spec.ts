import { CourtOutcomePromptScheduler } from './court-outcome-prompt.scheduler';

describe('CourtOutcomePromptScheduler', () => {
  const now = new Date('2026-12-25T09:00:00Z'); // Friday 16:00 Bangkok
  const member = { userId: 'u', firmId: 'f', role: 'LAWYER', user: { lineUserId: 'L' } };
  const event = {
    id: 'e', startAt: new Date('2026-12-25T02:00:00Z'), updatedAt: new Date('2026-12-22T00:00:00Z'),
    title: 'สืบพยานโจทก์', courtName: 'ศาลแพ่งธนบุรี', case: { blackCaseNumber: 'ผบ 181/2569' },
  };
  let db: any, center: any, access: any, line: any;
  let scheduler: CourtOutcomePromptScheduler;
  let claimed: Set<string>;
  beforeEach(() => {
    claimed = new Set();
    db = {
      publicHoliday: { findUnique: jest.fn().mockResolvedValue(null) },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      firmMember: { findMany: jest.fn().mockResolvedValue([member]) },
      calendarEvent: {
        findMany: jest.fn().mockResolvedValue([event]),
        updateMany: jest.fn(async ({ where, data }) => {
          if (where.outcomeAskedAt === null && claimed.has(where.id)) return { count: 0 };
          if (data.outcomeAskedAt) claimed.add(where.id);
          else claimed.delete(where.id);
          return { count: 1 };
        }),
      },
    };
    center = { channelsFor: jest.fn().mockResolvedValue(new Map([['u', { line: true }], ['v', { line: true }]])) };
    access = { getCaseFilterForUser: jest.fn(() => ({ firmId: 'f', deletedAt: null, OR: [{ leadLawyerId: 'u' }] })) };
    line = { push: jest.fn().mockResolvedValue(true) };
    scheduler = new CourtOutcomePromptScheduler(db, access, center, line);
  });

  it('overlapping runs claim before pushing once, scoped to uncompleted events before 15:00 Bangkok', async () => {
    await Promise.all([scheduler.processPrompts(now), scheduler.processPrompts(now)]);
    expect(center.channelsFor).toHaveBeenCalledWith(['u'], 'CALENDAR');
    expect(access.getCaseFilterForUser).toHaveBeenCalledWith({ id: 'u', firmId: 'f', firmRole: 'LAWYER' });
    const { where, take } = db.calendarEvent.findMany.mock.calls[0][0];
    expect(take).toBe(5);
    expect(where.case).toMatchObject({ firmId: 'f', OR: [{ leadLawyerId: 'u' }] });
    expect(where.AND[0]).toEqual({
      type: 'COURT_DATE', outcomeAskedAt: null,
      startAt: { gte: new Date('2026-12-21T08:00:00Z'), lt: new Date('2026-12-25T08:00:00Z') },
      OR: [{ courtDay: null }, { courtDay: { completedAt: null } }],
    });
    expect(where.AND[1].OR).toContainEqual({ assignees: { none: {} }, case: { leadLawyerId: 'u' } });
    expect(db.calendarEvent.updateMany.mock.calls[0][0].where).toMatchObject({ id: 'e', outcomeAskedAt: null, case: { firmId: 'f' } });
    expect(db.calendarEvent.updateMany.mock.invocationCallOrder[0]).toBeLessThan(line.push.mock.invocationCallOrder[0]);
    expect(line.push).toHaveBeenCalledTimes(1);
    const [to, [card]] = line.push.mock.calls[0];
    expect(to).toBe('L');
    expect(card.contents.body.contents.map((r: any) => r.text)).toEqual([
      'นัดวันนี้เป็นอย่างไรครับ', 'สืบพยานโจทก์', 'ศาลแพ่งธนบุรี ผบ 181/2569', '09:00 น.',
    ]);
    expect(card.contents.footer.contents.map((b: any) => [b.contents[0].action.label, b.contents[0].action.data])).toEqual([
      ['มีนัดต่อ', 'court:next:e'], ['ไม่มีนัดต่อ', 'court:done:e'], ['ไว้ทีหลัง', 'court:later:e'],
    ]);
  });

  it('skips holidays and weekends and groups five catch-up cards on the next workday', async () => {
    db.publicHoliday.findUnique.mockResolvedValueOnce({ id: 'h' });
    await scheduler.processPrompts(now);
    await scheduler.processPrompts(new Date('2026-12-26T09:00:00Z'));
    expect(db.calendarEvent.findMany).not.toHaveBeenCalled();
    db.calendarEvent.findMany.mockResolvedValue(Array.from({ length: 5 }, (_, i) => ({ ...event, id: String(i) })));
    await scheduler.processPrompts(new Date('2026-12-28T09:00:00Z'));
    expect(line.push).toHaveBeenCalledTimes(1);
    expect(line.push.mock.calls[0][1]).toHaveLength(5);
    expect(JSON.stringify(line.push.mock.calls[0][1])).toContain('25 ธ.ค. 2569');
  });

  it.each(['unlinked', 'leave', 'disabled', 'inaccessible'])('does not claim for %s recipients', async reason => {
    if (reason === 'unlinked') db.firmMember.findMany.mockResolvedValue([]);
    if (reason === 'leave') db.leaveRequest.findMany.mockResolvedValue([{ userId: 'u' }]);
    if (reason === 'disabled') center.channelsFor.mockResolvedValue(new Map([['u', { line: false }]]));
    if (reason === 'inaccessible') db.calendarEvent.findMany.mockResolvedValue([]);
    await scheduler.processPrompts(now);
    expect(line.push).not.toHaveBeenCalled();
    expect(db.calendarEvent.updateMany).not.toHaveBeenCalled();
  });

  it('checks access again right before sending, and frees the hearing for someone who still has it', async () => {
    db.firmMember.findMany.mockResolvedValue([member, { ...member, userId: 'v', user: { lineUserId: 'V' } }]);
    db.calendarEvent.findMany.mockImplementation(async ({ where }: any) =>
      // After selection, u loses the case.
      where.id && where.case.firm.members.some.userId === 'u' ? [] : [event]);
    await scheduler.processPrompts(now);
    expect(line.push.mock.calls.map(([to]: any) => to)).toEqual(['V']);
    const recheck = db.calendarEvent.findMany.mock.calls.map(([q]: any) => q.where).find((w: any) => w.id);
    expect(recheck).toMatchObject({
      id: { in: ['e'] }, OR: expect.arrayContaining([{ assignees: { some: { userId: 'u' } } }]),
      case: { firmId: 'f', OR: [{ leadLawyerId: 'u' }], firm: { members: { some: { userId: 'u', role: 'LAWYER', user: { lineUserId: 'L' } } } } },
    });

    db.firmMember.findMany.mockResolvedValue([member]);
    claimed.clear();
    await scheduler.processPrompts(now);
    expect(line.push).toHaveBeenCalledTimes(1);
    expect(claimed.size).toBe(0);

    // A failed check sends nothing and leaves the hearing to be asked about next time.
    db.calendarEvent.findMany.mockImplementation(async ({ where }: any) => { if (where.id) throw new Error('db'); return [event]; });
    await scheduler.processPrompts(now);
    expect(line.push).toHaveBeenCalledTimes(1);
    expect(claimed.size).toBe(0);
  });

  it('a database error on one hearing neither stops the others nor leaves them claimed', async () => {
    const update = db.calendarEvent.updateMany.getMockImplementation();
    const failOnce = (match: (q: any) => boolean) => {
      let failed = false;
      db.calendarEvent.updateMany.mockImplementation(async (q: any) => {
        if (!failed && match(q)) { failed = true; throw new Error('db'); }
        return update(q);
      });
    };
    db.calendarEvent.findMany.mockResolvedValue([event, { ...event, id: 'e2' }]);

    failOnce(q => q.where.id === 'e2' && !!q.data.outcomeAskedAt);
    await scheduler.processPrompts(now);
    expect(line.push.mock.calls[0][1]).toHaveLength(1);
    expect([...claimed]).toEqual(['e']);

    claimed.clear();
    line.push.mockResolvedValue(false);
    failOnce(q => q.where.id === 'e' && q.data.outcomeAskedAt === null);
    await scheduler.processPrompts(now);
    expect([...claimed]).toEqual(['e']);
  });

  it('releases on push failure, but not if one co-counsel received it', async () => {
    line.push.mockRejectedValueOnce(new Error('failed'));
    await scheduler.processPrompts(now);
    expect(claimed.size).toBe(0);
    expect(db.calendarEvent.updateMany.mock.calls[1][0]).toMatchObject({
      where: { id: 'e', outcomeAskedAt: now, case: { firmId: 'f' } }, data: { outcomeAskedAt: null },
    });
    db.firmMember.findMany.mockResolvedValue([member, { ...member, userId: 'v', user: { lineUserId: 'V' } }]);
    line.push.mockResolvedValueOnce(false);
    await scheduler.processPrompts(now);
    expect(line.push).toHaveBeenCalledTimes(3);
    expect(claimed.has('e')).toBe(true);
  });
});
