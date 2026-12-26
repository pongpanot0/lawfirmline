import { FirmLinkService } from '../firm-link.service';
import { LineBotRouterService } from './line-bot-router.service';

describe('LineBotRouter — notification buttons and chat questions', () => {
  const line = {
    replyWithQuickReply: jest.fn(),
    pushTo: jest.fn(),
    replyHomeMenu: jest.fn(),
    getMessageContent: jest.fn(),
  } as any;
  const auth = { resolve: jest.fn() } as any;
  const flow = () => ({ start: jest.fn(), handle: jest.fn(), handleImage: jest.fn() }) as any;
  const caseFlow = flow();
  const photo = flow();
  const expense = flow();
  const result = { begin: jest.fn(), handle: jest.fn() } as any;
  const agenda = { getMyDay: jest.fn() } as any;
  const config = { get: jest.fn(() => 'https://app.example.com') } as any;
  const store = { acceptPhoto: jest.fn(() => true), forgetPhoto: jest.fn(), get: jest.fn(), start: jest.fn((s) => s), update: jest.fn((_id, patch) => ({ ...patch })), clear: jest.fn() } as any;
  const reviewFlow = { begin: jest.fn(), handle: jest.fn() } as any;
  const quickActions = { handle: jest.fn() } as any;
  const query = { caseQuery: jest.fn(), openTasks: jest.fn(), findCase: jest.fn() } as any;
  const user = { id: 'u1', firmId: 'f1', firmSlug: 'acme', firmRole: 'LAWYER' };
  const dm = { replyToken: 'rt', sourceType: 'user' as const };
  const group = { replyToken: 'rt', sourceType: 'group' as const, groupId: 'G1' };

  let router: LineBotRouterService;
  beforeEach(() => {
    jest.clearAllMocks();
    auth.resolve.mockResolvedValue(user);
    store.get.mockReturnValue(undefined);
    quickActions.handle.mockResolvedValue(null);
    query.caseQuery.mockImplementation((text: string) => /^คดี\s+(\S+)/.exec(text)?.[1] ?? null);
    router = new LineBotRouterService(
      line, auth, store, caseFlow, flow(), flow(), expense, flow(), agenda, config,
      new FirmLinkService({ firm: { findUnique: async () => ({ slug: 'acme' }) } } as any, config),
      flow(), quickActions, query, reviewFlow, {} as any, {} as any,
      {} as any, photo, result,
    );
  });

  it('only offers a linked private photo, without fetching the image', async () => {
    await router.routeImage('L1', 'm', group);
    expect(auth.resolve).not.toHaveBeenCalled();
    auth.resolve.mockResolvedValueOnce(null);
    await router.routeImage('L1', 'm', dm);
    expect(photo.start).not.toHaveBeenCalled();
    await router.routeImage('L1', 'm', dm);
    expect(photo.start).toHaveBeenCalledWith(user, 'L1', 'm', dm);
    expect(line.getMessageContent).not.toHaveBeenCalled();
  });

  it('lets LINE redeliver a photo whose account lookup failed', async () => {
    auth.resolve.mockRejectedValueOnce(new Error('db'));
    await expect(router.routeImage('L1', 'm', dm)).rejects.toThrow('db');
    expect(store.forgetPhoto).toHaveBeenCalledWith('m');
  });

  it('keeps the latest photo when account lookups finish in reverse order', async () => {
    let resolveFirst!: (user: unknown) => void;
    auth.resolve.mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve; }));
    const first = router.routeImage('L1', 'first', dm);
    await router.routeImage('L1', 'newest', dm);
    resolveFirst(user);
    await first;
    expect(photo.start).toHaveBeenCalledTimes(1);
    expect(photo.start).toHaveBeenCalledWith(user, 'L1', 'newest', dm);
  });

  it('leaves another flow alone and sends a pending receipt to the expense step', async () => {
    store.get.mockReturnValue({ flowType: 'TASK', target: dm });
    await router.routeImage('L1', 'm1', dm);
    store.get.mockReturnValue({ flowType: 'EXPENSE', step: 'EXPENSE_RECEIPT', target: dm });
    const image = { buffer: Buffer.from('receipt'), contentType: 'image/jpeg' };
    line.getMessageContent.mockResolvedValue(image);
    await router.routeImage('L1', 'm2', dm);
    expect(expense.handleImage).toHaveBeenCalledWith(expect.anything(), image);
    expect(photo.start).not.toHaveBeenCalled();
    expect(line.getMessageContent).toHaveBeenCalledTimes(1);
  });

  it('intercepts private court taps first, keeps group taps silent and protects an open flow', async () => {
    await router.route('L1', 'court:next:e1', group, true);
    expect(result.begin).not.toHaveBeenCalled();
    await router.route('L1', 'court:next:e1', dm, true);
    expect(result.begin).toHaveBeenCalledWith(user, 'L1', dm, 'next', 'e1');
    store.get.mockReturnValue({ flowType: 'CASE', target: group });
    await router.route('L1', 'court:done:e2', dm, true);
    expect(result.begin).toHaveBeenCalledTimes(1);
    expect(line.replyWithQuickReply).toHaveBeenCalledWith('rt', expect.stringContaining('ยกเลิก'), undefined);
    expect(quickActions.handle).not.toHaveBeenCalled();
    expect(store.start).not.toHaveBeenCalled();
    expect(store.update).not.toHaveBeenCalled();
    expect(store.clear).not.toHaveBeenCalled();
  });

  it.each(['photo:save:m:old', 'court:save:e:old'])('expired %s never reaches AI or quick actions', async data => {
    await router.route('L1', data, dm, true);
    expect(line.replyWithQuickReply).toHaveBeenCalledWith('rt', expect.stringContaining('หมดเวลา'), undefined);
    expect(quickActions.handle).not.toHaveBeenCalled();
  });

  it('a button postback is answered by the action service and never reaches a flow', async () => {
    quickActions.handle.mockResolvedValue('อนุมัติใบเบิกแล้วครับ');
    store.get.mockReturnValue({ flowType: 'CASE', target: dm });
    await router.route('L1', 'claim:approve:11111111-1111-1111-1111-111111111111', dm, true);
    expect(quickActions.handle).toHaveBeenCalledWith(user, 'claim:approve:11111111-1111-1111-1111-111111111111');
    expect(line.replyWithQuickReply).toHaveBeenCalledWith('rt', 'อนุมัติใบเบิกแล้วครับ', undefined);
    expect(caseFlow.handle).not.toHaveBeenCalled();
  });

  it('"งานค้างของฉัน" answers in a direct chat', async () => {
    query.openTasks.mockResolvedValue({ text: '📌 งานค้างของฉัน 2 งาน' });
    await router.route('L1', 'งานค้างของฉัน', dm, false);
    expect(line.replyWithQuickReply).toHaveBeenCalledWith('rt', '📌 งานค้างของฉัน 2 งาน', expect.any(Array));
  });

  it('a case question in a group is answered privately', async () => {
    query.findCase.mockResolvedValue({ text: '⚖️ TSB-1 — คดีลับ' });
    await router.route('L1', 'คดี TSB-1 นัดครั้งหน้าเมื่อไหร่', group, true);
    expect(query.findCase).toHaveBeenCalledWith(user, 'TSB-1');
    expect(line.pushTo).toHaveBeenCalledWith('L1', '⚖️ TSB-1 — คดีลับ', expect.any(Array));
    expect(line.replyWithQuickReply).toHaveBeenCalledWith('rt', expect.stringContaining('แชตส่วนตัว'), undefined);
  });

  it('"คดี …" inside a flow is that flow\'s answer, not a search', async () => {
    store.get.mockReturnValue({ flowType: 'CASE', target: dm });
    await router.route('L1', 'คดี ฟ้องผิดสัญญา', dm, false);
    expect(query.findCase).not.toHaveBeenCalled();
    expect(caseFlow.handle).toHaveBeenCalled();
  });

  it('a "ส่งกลับ"/"ส่งตรวจ" button starts the note follow-up instead of acting at once', async () => {
    await router.route('L1', 'task:reject:11111111-1111-1111-1111-111111111111', dm, false);
    expect(reviewFlow.begin).toHaveBeenCalledWith(expect.anything(), 'reject', '11111111-1111-1111-1111-111111111111');
    expect(quickActions.handle).not.toHaveBeenCalled();
  });

  it('a review postback never overwrites a flow in progress', async () => {
    store.get.mockReturnValue({ flowType: 'LEAVE', target: dm });
    await router.route('L1', 'task:handoff:11111111-1111-1111-1111-111111111111', dm, false);
    expect(store.start).not.toHaveBeenCalled();
    expect(reviewFlow.begin).not.toHaveBeenCalled();
    expect(line.replyWithQuickReply).toHaveBeenCalledWith('rt', expect.stringContaining('ยกเลิก'), undefined);
  });

  it('a group tap never overwrites a flow open in the 1:1 chat', async () => {
    store.get.mockReturnValue({ flowType: 'LEAVE', target: dm });
    await router.route('L1', 'task:handoff:11111111-1111-1111-1111-111111111111', group, true);
    expect(store.start).not.toHaveBeenCalled();
    expect(reviewFlow.begin).not.toHaveBeenCalled();
    expect(line.replyWithQuickReply).toHaveBeenCalledWith('rt', expect.stringContaining('ยกเลิก'), undefined);
  });

  it('a new review tap restarts an active review flow for the new task', async () => {
    store.get.mockReturnValue({ flowType: 'TASK_REVIEW', target: dm });
    await router.route('L1', 'task:reject:22222222-2222-2222-2222-222222222222', dm, false);
    expect(reviewFlow.begin).toHaveBeenCalledWith(expect.anything(), 'reject', '22222222-2222-2222-2222-222222222222');
  });

  it('a failed push to the 1:1 chat clears the session and tells the group to add the bot, without a title', async () => {
    reviewFlow.begin.mockResolvedValueOnce(false);
    await router.route('L1', 'task:reject:11111111-1111-1111-1111-111111111111', group, true);
    expect(store.clear).toHaveBeenCalledWith('L1');
    expect(line.replyWithQuickReply).toHaveBeenCalledWith('rt', 'เพิ่มบอทเป็นเพื่อนก่อน แล้วกดปุ่มอีกครั้งครับ', undefined);
    expect(line.replyWithQuickReply).not.toHaveBeenCalledWith('rt', expect.stringContaining('ส่งขั้นตอนต่อไป'), undefined);
  });

  it('from a group, the note follow-up moves to the 1:1 chat', async () => {
    await router.route('L1', 'task:reject:11111111-1111-1111-1111-111111111111', group, true);
    const started = store.start.mock.calls[0][0];
    expect(started.target).toEqual({ sourceType: 'user' });
    expect(reviewFlow.begin).toHaveBeenCalled();
    expect(line.replyWithQuickReply).toHaveBeenCalledWith('rt', expect.stringContaining('ส่งขั้นตอนต่อไป'), undefined);
  });

  it('the next message in that flow goes to the review flow', async () => {
    store.get.mockReturnValue({ flowType: 'TASK_REVIEW', target: dm });
    await router.route('L1', 'แก้ทุนทรัพย์ข้อ 2', dm, false);
    expect(reviewFlow.handle).toHaveBeenCalled();
  });
});
