import { ConflictException, NotFoundException } from '@nestjs/common';
import { AuthUser, CourtEventKind } from '@lawfirm/shared';
import { CourtDayService, newCourtDayState } from '../../../calendar/court-day.service';
import { LineConversationStoreService } from '../line-conversation-store.service';
import { ConversationStep as Step } from '../line-conversation.types';
import { LineCourtResultFlowService } from './line-court-result-flow.service';

describe('LINE court result', () => {
  const user = { id: 'u', firmId: 'f', firmRole: 'LAWYER' } as AuthUser;
  const target = { sourceType: 'user' as const, replyToken: 'rt' };
  const event = {
    id: 'e', caseId: 'c', title: 'สืบพยานโจทก์', courtName: 'ศาลแพ่งธนบุรี',
    case: { id: 'c', firmId: 'f', title: 'ทดสอบ', ownRef: 'C1', clientId: 'client', clientName: 'ชื่อทดสอบ' },
    startAt: new Date('2026-12-25T02:00:00Z'), updatedAt: new Date('2026-12-24T02:00:00Z'),
    assigneeId: 'u', assignees: [{ userId: 'u' }],
  };
  const existing = { ...newCourtDayState(), notes: 'keep', checklist: [{ id: 'x', title: 'งาน', done: true }] };
  let db: any, line: any, deadlines: any, workspace: any;
  let store: LineConversationStoreService;
  let service: LineCourtResultFlowService;
  let court: CourtDayService;
  const begin = (action = 'done') => service.begin(user, 'L', target, action, 'e');
  const session = () => store.get('L')!;
  const answer = (text: string) => service.handle(session(), text, user);
  const card = () => line.push.mock.calls.at(-1)[1][0].contents;
  const action = (index: number) => card().footer.contents[index].contents[0].action.data;
  const lastText = () => line.replyWithQuickReply.mock.calls.at(-1)[1];

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-25T09:00:00Z'));
    store = new LineConversationStoreService();
    workspace = { eventId: 'e', state: existing, version: 4, completedAt: null };
    db = {
      $transaction: jest.fn(fn => fn(db)), $queryRaw: jest.fn(),
      case: { findFirst: jest.fn().mockResolvedValue({ blackCaseNumber: 'ผบ 181/2569' }), update: jest.fn() },
      calendarEvent: { findFirst: jest.fn().mockResolvedValue(event), create: jest.fn().mockResolvedValue({ id: 'next', startAt: new Date() }) },
      courtDay: {
        findUnique: jest.fn(async () => workspace), findUniqueOrThrow: jest.fn(async () => workspace),
        createMany: jest.fn(), updateMany: jest.fn(async ({ data }) => {
          workspace = { ...workspace, ...data, version: workspace.version + 1 };
          return { count: 1 };
        }),
        update: jest.fn(async ({ data }) => ({ ...workspace, ...data })),
      },
      task: { count: jest.fn().mockResolvedValue(0) },
      caseActivity: { create: jest.fn().mockResolvedValue({ id: 'activity' }) },
      closingEmailDraft: { create: jest.fn().mockResolvedValue({ id: 'draft' }) },
      auditLog: { create: jest.fn() },
    };
    line = { push: jest.fn().mockResolvedValue(true), pushTo: jest.fn(), replyWithQuickReply: jest.fn().mockResolvedValue(true) };
    deadlines = { applyTrigger: jest.fn() };
    const access = { getCaseFilterForUser: () => ({ firmId: 'f' }) } as any;
    court = new CourtDayService(db, access, deadlines, { syncEventSoon: jest.fn() } as any);
    service = new LineCourtResultFlowService(store, line, court, db, access);
  });
  afterEach(() => { jest.useRealTimers(); });

  it('checks access with the resolved user before opening, and later leaves no session or write', async () => {
    const get = jest.spyOn(court, 'get');
    db.calendarEvent.findFirst.mockResolvedValueOnce(null);
    await begin('next');
    expect(get).toHaveBeenCalledWith(user, 'e');
    expect(session()).toBeUndefined();
    expect(lastText()).toContain('ไม่มีสิทธิ์');
    expect(lastText()).not.toContain(event.title);
    await begin('later');
    expect(lastText()).toContain('ทีหลัง');
    expect(session()).toBeUndefined();
    expect(db.$transaction).not.toHaveBeenCalled();
    workspace.completedAt = new Date();
    await begin();
    expect(lastText()).toBe('บันทึกผลนัดนี้แล้วครับ');
    expect(session()).toBeUndefined();
  });

  it('uses the real court-day workflow, preserves preparation, applies deadlines and only drafts a client report once', async () => {
    await begin('next');
    expect(lastText()).toBe('พิมพ์ผลนัดวันนี้สั้น ๆ ได้เลยครับ');
    await answer('เลื่อนสืบต่อ');
    await answer('31/2/2570');
    expect(session().step).toBe(Step.COURT_RESULT_DATE);
    await answer('16/2/2570');
    await answer('09:00');
    const buttons = line.replyWithQuickReply.mock.calls.at(-1)[2];
    await answer(buttons.find((i: any) => i.label === 'สืบพยาน').data);
    expect(card().footer.contents.map((b: any) => b.contents[0].action.label)).toEqual(['บันทึก', 'แก้ไข']);
    expect(JSON.stringify(card())).toContain('16 ก.พ. 2570 09:00 น.');
    expect(JSON.stringify(card())).toContain('ยังไม่ส่งถึงลูกความ');
    expect(db.$transaction).not.toHaveBeenCalled();
    const get = jest.spyOn(court, 'get');
    const save = jest.spyOn(court, 'save');
    const complete = jest.spyOn(court, 'complete');
    const confirm = session();
    const tap = action(0);
    await Promise.all([service.handle(confirm, tap, user), service.handle(confirm, tap, user)]);
    expect(get.mock.invocationCallOrder[0]).toBeLessThan(save.mock.invocationCallOrder[0]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(user, 'e', { version: 4, state: {
      ...existing, outcome: 'เลื่อนสืบต่อ', nextHearing: true, nextTitle: 'สืบพยาน',
      nextAt: '2027-02-16T02:00:00.000Z', nextKind: CourtEventKind.WITNESS_HEARING,
    } });
    expect(complete).toHaveBeenCalledWith(user, 'e', { version: 5, eventUpdatedAt: event.updatedAt.toISOString() });
    expect(db.calendarEvent.create).toHaveBeenCalledTimes(1);
    expect(deadlines.applyTrigger).toHaveBeenCalledWith(expect.objectContaining({ courtEventKind: 'WITNESS_HEARING' }), db);
    expect(db.closingEmailDraft.create).toHaveBeenCalledTimes(1);
    expect(db.closingEmailDraft.create.mock.calls[0][0].data.recipientClientId).toBe('client');
    expect(db.caseActivity.create).toHaveBeenCalledTimes(1);
    expect(line.push.mock.calls.map(([to]: string[]) => to)).toEqual(['L']);
    expect(line.pushTo).not.toHaveBeenCalled();
    expect(session()).toBeUndefined();
  });

  it('supports no successor, edits, stale buttons, and an existing opt-out of drafting', async () => {
    workspace.state = { ...existing, clientDraft: false, nextKind: CourtEventKind.OTHER };
    await begin();
    await answer('เสร็จ');
    const old = action(0);
    await answer(action(1));
    await answer('จบคดี');
    await answer(old);
    await answer(action(0).replace(':e:', ':other:'));
    expect(db.$transaction).not.toHaveBeenCalled();
    await answer(action(0));
    expect(workspace.state.outcome).toBe('จบคดี');
    expect(workspace.state.nextKind).toBeUndefined();
    expect(db.calendarEvent.create).not.toHaveBeenCalled();
    expect(db.closingEmailDraft.create).not.toHaveBeenCalled();
  });

  it('refuses access lost at confirm without case details', async () => {
    await begin();
    await answer('ผล');
    jest.spyOn(court, 'get').mockRejectedValueOnce(new NotFoundException());
    await answer(action(0));
    expect(lastText()).toContain('ไม่มีสิทธิ์');
    expect(lastText()).not.toContain(event.title);
    expect(session()).toBeUndefined();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it.each(['save', 'complete'] as const)('restarts confirmation on a %s conflict without retrying the write', async method => {
    await begin();
    await answer('ผล');
    const old = action(0);
    if (method === 'save') jest.spyOn(court, 'save').mockRejectedValueOnce(new ConflictException());
    else jest.spyOn(court, 'complete').mockRejectedValueOnce(new ConflictException());
    await answer(old);
    expect(session().step).toBe(Step.COURT_RESULT_CONFIRM);
    expect(action(0)).not.toBe(old);
    expect(JSON.stringify(card())).toContain('ยืนยันอีกครั้ง');
    expect(db.caseActivity.create).not.toHaveBeenCalled();
  });

  it('says the result is kept when only closing the hearing fails', async () => {
    await begin();
    await answer('ผล');
    jest.spyOn(court, 'complete').mockRejectedValueOnce(new Error('db'));
    await answer(action(0));
    expect(workspace.state.outcome).toBe('ผล');
    expect(lastText()).toContain('เก็บผลไว้แล้ว');
    expect(lastText()).not.toContain('บันทึกผลไม่สำเร็จ');
  });

  it('will not complete another editor’s state between save and re-read', async () => {
    await begin();
    await answer('ผล');
    jest.spyOn(court, 'save').mockImplementationOnce(async () => {
      workspace = { ...workspace, version: 6, state: { ...existing, outcome: 'another' } };
      return { version: 5 } as any;
    });
    await answer(action(0));
    expect(session().step).toBe(Step.COURT_RESULT_CONFIRM);
    expect(db.caseActivity.create).not.toHaveBeenCalled();
  });
});
