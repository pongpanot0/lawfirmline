import { AuthUser, FirmRole } from '@lawfirm/shared';
import { ForbiddenException } from '@nestjs/common';
import { LineConversationStoreService } from '../line-conversation-store.service';
import { ConversationStep as Step } from '../line-conversation.types';
import { LineDatePhotoFlowService } from './line-date-photo-flow.service';

describe('LINE notice photo', () => {
  const target = { sourceType: 'user' as const, replyToken: 'rt' };
  const hearing = { title: 'สืบพยานโจทก์', dateText: '๑๙ มกราคม ๒๕๗๐', timeText: '๙.๐๐ นาฬิกา', excerpt: 'นัดสืบพยานโจทก์วันที่ 19 มกราคม 2570 เวลา 9.00 นาฬิกา' };
  const notice = { courtName: 'ศาลแพ่งธนบุรี', blackCaseNumber: 'ผบ 181/2569', redCaseNumber: null, hearings: [hearing] };
  const legalCase = { id: 'c', leadLawyerId: 'lead', title: 'คดีทดสอบ', ownRef: 'C1', blackCaseNumber: 'ผ.บ. ๑๘๑/๒๕๖๙' };
  const scope = { firmId: 'f', OR: [{ leadLawyerId: 'u' }] };
  let user: AuthUser;
  let store: LineConversationStoreService;
  let service: LineDatePhotoFlowService;
  let db: any, line: any, quota: any, ai: any, calendar: any;
  const start = (id = 'm') => service.start(user, 'L', id, target);
  const session = () => store.get('L')!;
  const answer = (text: string) => service.handle(session(), text, user);
  const items = () => line.replyWithQuickReply.mock.calls.at(-1)[2];
  const tap = (index: number) => answer(items()[index].data);
  const card = () => line.push.mock.calls.at(-1)[1][0].contents;
  const action = (index: number) => card().footer.contents[index].contents[0].action;
  const read = async () => { await start(); await answer(action(0).data); };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-25T09:00:00Z'));
    user = { id: 'u', firmId: 'f', firmRole: FirmRole.LAWYER, firmSlug: 'acme' } as AuthUser;
    store = new LineConversationStoreService();
    db = {
      $transaction: jest.fn(fn => fn(db)), $queryRaw: jest.fn(),
      case: { findMany: jest.fn().mockResolvedValue([legalCase]), findFirst: jest.fn().mockResolvedValue(legalCase) },
      calendarEvent: { findFirst: jest.fn().mockResolvedValue(null) }, auditLog: { create: jest.fn() },
    };
    line = {
      getMessageContent: jest.fn().mockResolvedValue({ buffer: Buffer.from('image'), contentType: 'image/jpeg' }),
      replyWithQuickReply: jest.fn().mockResolvedValue(true), push: jest.fn().mockResolvedValue(true),
      pushTo: jest.fn(), showLoading: jest.fn(),
    };
    quota = { assertAiAvailable: jest.fn(), recordAi: jest.fn() };
    ai = { extract: jest.fn().mockResolvedValue(notice) };
    calendar = { createInternal: jest.fn().mockResolvedValue({ id: 'event' }) };
    service = new LineDatePhotoFlowService(store, line, quota, ai, db,
      { getCaseFilterForUser: () => scope } as any, calendar, { originForSlug: () => 'https://acme.example' } as any);
  });
  afterEach(() => { jest.useRealTimers(); });

  it('keeps only the newest message, never downloads or runs AI on receipt, skip, typed text or stale taps', async () => {
    await start();
    expect([action(0).label, action(1).label]).toEqual(['อ่านวันนัด', 'ไม่ต้อง']);
    expect(card().body.contents[0].text).toBe('ได้รูปแล้วครับ ให้อ่านวันนัดจากรูปนี้ไหมครับ (ใช้ 1 เครดิต AI)');
    const stale = action(0).data;
    await start('m2');
    const skip = action(1).data;
    expect(card().body.contents[0].text).toContain('ทีละรูป');
    expect(session().data).toEqual({ messageId: 'm2', token: expect.any(String) });
    await answer(stale);
    await answer('อ่านวันนัด');
    await answer(skip);
    expect(session()).toBeUndefined();
    expect(line.getMessageContent).not.toHaveBeenCalled();
    expect(ai.extract).not.toHaveBeenCalled();
    expect(quota.assertAiAvailable).not.toHaveBeenCalled();
    expect(store.acceptPhoto('a')).toBe(true);
    expect(store.acceptPhoto('a')).toBe(false);
  });

  it('rejects insufficient credit before download or AI, and charges nothing on a failed read', async () => {
    quota.assertAiAvailable.mockRejectedValueOnce(new ForbiddenException());
    await read();
    expect(line.replyWithQuickReply.mock.calls.at(-1)[1]).toContain('เครดิต AI ไม่พอ');
    expect(line.getMessageContent).not.toHaveBeenCalled();
    expect(ai.extract).not.toHaveBeenCalled();
    ai.extract.mockResolvedValueOnce(null);
    await read();
    expect(quota.recordAi).not.toHaveBeenCalled();
  });

  it('charges once on overlapping taps, shows the excerpt and saves one locked, audited Buddhist-year hearing', async () => {
    await start();
    const data = action(0).data;
    await Promise.all([answer(data), answer(data)]);
    expect(ai.extract).toHaveBeenCalledTimes(1);
    expect(quota.recordAi).toHaveBeenCalledTimes(1);
    expect(db.case.findMany.mock.calls[0][0].where.AND).toContainEqual(scope);
    expect(calendar.createInternal).not.toHaveBeenCalled();
    expect(card().footer.contents.map((b: any) => b.contents[0].action.label)).toEqual(['บันทึกนัด', 'แก้ไข', 'ไม่บันทึก']);
    expect(JSON.stringify(card())).toContain(hearing.excerpt);
    expect(JSON.stringify(card())).toContain('19 ม.ค. 2570 09:00 น.');
    const confirm = session();
    const save = action(0).data;
    await Promise.all([service.handle(confirm, save, user), service.handle(confirm, save, user)]);
    expect(session()).toBeUndefined();
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(db.calendarEvent.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { caseId: 'c', case: scope, startAt: new Date('2027-01-19T02:00:00Z'), type: 'COURT_DATE' },
    }));
    expect(calendar.createInternal).toHaveBeenCalledTimes(1);
    expect(calendar.createInternal).toHaveBeenCalledWith({
      caseId: 'c', type: 'COURT_DATE', startAt: '2027-01-19T02:00:00.000Z', title: hearing.title,
      courtName: notice.courtName, description: hearing.excerpt, assigneeIds: ['u'],
    }, 'u', db);
    expect(db.auditLog.create).toHaveBeenCalledWith({ data: {
      firmId: 'f', userId: 'u', action: 'LINE_PHOTO_DATE_SAVED', metadata: { eventId: 'event', edited: false },
    } });
    expect(action(0)).toEqual({ label: 'เปิดนัดนี้', type: 'uri', uri: 'https://acme.example/court-day/event' });
  });

  it('asks for missing time, rejects invalid input, and does not create a duplicate', async () => {
    ai.extract.mockResolvedValue({ ...notice, hearings: [{ ...hearing, timeText: null }] });
    await read();
    expect(session().step).toBe(Step.DATE_PHOTO_TIME);
    await answer('25:00');
    expect(session().step).toBe(Step.DATE_PHOTO_TIME);
    expect(calendar.createInternal).not.toHaveBeenCalled();
    await answer('10:20');
    db.calendarEvent.findFirst.mockResolvedValue({ id: 'existing' });
    await answer(action(0).data);
    expect(calendar.createInternal).not.toHaveBeenCalled();
    expect(line.replyWithQuickReply.mock.calls.at(-1)[1]).toContain('อยู่แล้ว');
    expect(session()).toBeUndefined();
  });

  it('asks for one date, requires correction for a past date and lets staff edit before saving to the lead', async () => {
    user.firmRole = FirmRole.ASSISTANT;
    ai.extract.mockResolvedValue({ ...notice, hearings: [hearing, { ...hearing, dateText: '1/2/2569' }] });
    await read();
    expect(session().step).toBe(Step.DATE_PHOTO_PICK_DATE);
    await tap(1);
    await answer('31/2/2570');
    expect(session().step).toBe(Step.DATE_PHOTO_PICK_DATE);
    await answer('16/2/2570');
    const old = action(0).data;
    await answer(action(1).data);
    expect(items().slice(0, 4).map((i: any) => i.label)).toEqual(['คดี', 'วันที่', 'เวลา', 'ชนิดนัด']);
    await tap(3);
    await answer('ไกล่เกลี่ย');
    await answer(old);
    expect(calendar.createInternal).not.toHaveBeenCalled();
    await answer(action(0).data);
    expect(calendar.createInternal).toHaveBeenCalledWith(expect.objectContaining({
      title: 'ไกล่เกลี่ย', assigneeIds: ['lead'], startAt: '2027-02-16T02:00:00.000Z',
    }), 'u', db);
    expect(db.auditLog.create.mock.calls[0][0].data.metadata.edited).toBe(true);
  });

  it('lists multiple red matches and permits a fresh case search, then refuses revoked access', async () => {
    ai.extract.mockResolvedValue({ ...notice, blackCaseNumber: null, redCaseNumber: 'อ ๘/๒๕๖๙' });
    const c = { ...legalCase, redCaseNumber: 'อ.8/2569' };
    db.case.findMany.mockResolvedValueOnce([c, { ...c, id: 'c2' }]);
    await read();
    expect(session().step).toBe(Step.DATE_PHOTO_CASE_PICK);
    await tap(2);
    await answer('ทดสอบ');
    await tap(0);
    db.case.findFirst.mockResolvedValue(null);
    await answer(action(0).data);
    expect(calendar.createInternal).not.toHaveBeenCalled();
    expect(session()).toBeUndefined();
  });

  it('asks the database only for cases that can hold the number on the notice', async () => {
    await read();
    const { OR } = db.case.findMany.mock.calls[0][0].where.AND[1];
    expect(OR).toEqual([['181', '2569'], ['๑๘๑', '๒๕๖๙']].map(parts => ({ AND: parts.map(contains => ({ blackCaseNumber: { contains } })) })));
  });

  it('asks for search if nothing matches, restores a failed write and supports discard', async () => {
    db.case.findMany.mockResolvedValueOnce([]);
    await read();
    expect(session().step).toBe(Step.DATE_PHOTO_CASE_SEARCH);
    await answer('C1');
    await tap(0);
    db.$transaction.mockRejectedValueOnce(new Error());
    await answer(action(0).data);
    expect(session().step).toBe(Step.DATE_PHOTO_CONFIRM);
    await answer(action(2).data);
    expect(session()).toBeUndefined();
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });
});
