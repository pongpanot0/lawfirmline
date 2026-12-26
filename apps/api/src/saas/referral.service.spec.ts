import { planPriceThb, BillingPeriod, SubscriptionPlan } from '@lawfirm/shared';
import { ReferralService } from './referral.service';

// Like Stripe's list: awaiting it gives the first page only, iterating it walks every page.
const listed = (...pages: object[][]) => ({
  then: (resolve: (page: object) => void) => resolve({ data: pages[0] }),
  async *[Symbol.asyncIterator]() { for (const page of pages) yield* page; },
});
const PAID_UNTIL = '2099-03-10T00:00:00.000Z';

describe('ReferralService', () => {
  let referral: any;
  let firms: Record<string, any>;
  let paidInvoice: object | null;
  let db: any;
  let customers: { listBalanceTransactions: jest.Mock; createBalanceTransaction: jest.Mock };
  let service: ReferralService;
  const admin = { id: 'admin-1', email: 'ops@x.test' } as any;

  const matches = (where: any) => Object.entries(where).every(([key, want]: [string, any]) => {
    const have = referral[key] ?? null;
    if (want && typeof want === 'object' && 'lt' in want) return have !== null && have < want.lt;
    return want instanceof Date ? have?.getTime() === want.getTime() : have === want;
  });

  beforeEach(() => {
    firms = {
      friend: { id: 'friend', name: 'เพื่อน', subscriptionStatus: 'ACTIVE', subscriptionPlan: 'FIRM', currentPeriodEnd: new Date(PAID_UNTIL), stripeSubscriptionId: null, stripeCustomerId: null },
      host: { id: 'host', name: 'ผู้แนะนำ', subscriptionStatus: 'ACTIVE', subscriptionPlan: 'FIRM', currentPeriodEnd: new Date(PAID_UNTIL), stripeSubscriptionId: 'sub_1', stripeCustomerId: 'cus_1' },
    };
    referral = { id: 'r1', referrerFirmId: 'host', referredFirmId: 'friend', status: 'SIGNED_UP', referredRewardAt: null, referrerRewardAt: null, referredCreditId: null, referrerCreditId: null };
    paidInvoice = { id: 'b1' };
    db = {
      $queryRaw: jest.fn(),
      $transaction: jest.fn((arg: any) => (typeof arg === 'function' ? arg(db) : Promise.all(arg))),
      billingInvoice: { findFirst: jest.fn(async () => paidInvoice) },
      subscription: { findUnique: jest.fn(async () => ({ billingPeriod: 'MONTHLY' })) },
      auditLog: { create: jest.fn() },
      firm: {
        findUnique: jest.fn(async () => null),
        findUniqueOrThrow: jest.fn(async ({ where }: any) => firms[where.id]),
        update: jest.fn(async ({ where, data }: any) => Object.assign(firms[where.id], data)),
      },
      referral: {
        create: jest.fn(),
        findUnique: jest.fn(async ({ where }: any) => (matches(where) ? { ...referral, referrerFirm: firms.host, referredFirm: firms.friend } : null)),
        findUniqueOrThrow: jest.fn(async () => referral),
        findMany: jest.fn(async ({ where }: any) => (matches(where) ? [referral] : [])),
        updateMany: jest.fn(async ({ where, data }: any) => { if (!matches(where)) return { count: 0 }; Object.assign(referral, data); return { count: 1 }; }),
        update: jest.fn(async ({ data }: any) => Object.assign(referral, data)),
      },
    };
    customers = { listBalanceTransactions: jest.fn(() => listed([])), createBalanceTransaction: jest.fn(async () => ({ id: 'cbtxn_1' })) };
    service = new ReferralService(db, { client: { customers } } as any, { getAppUrl: () => 'https://app.test' } as any);
  });

  it('gives a PromptPay friend two months once, and the referrer nothing before review', async () => {
    await service.settle('friend');
    await service.settle('friend');
    expect(firms.friend.currentPeriodEnd.toISOString()).toBe('2099-05-10T00:00:00.000Z');
    expect(referral).toMatchObject({ status: 'PAID', referrerRewardAt: null });
    expect(customers.createBalanceTransaction).not.toHaveBeenCalled();
  });

  it.each([['2099-12-31', '2100-02-28'], ['2099-07-31', '2099-09-30'], ['2103-12-30', '2104-02-29']])('keeps %s plus two months inside the month', async (until, expected) => {
    firms.friend.currentPeriodEnd = new Date(`${until}T00:00:00.000Z`);
    await service.settle('friend');
    expect(firms.friend.currentPeriodEnd.toISOString()).toBe(`${expected}T00:00:00.000Z`);
  });

  it('gives nothing before a real payment', async () => {
    paidInvoice = null;
    await service.settle('friend');
    expect(referral.status).toBe('SIGNED_UP');
    expect(firms.friend.currentPeriodEnd.toISOString()).toBe(PAID_UNTIL);
  });

  it('credits a card referrer on approval without moving the period', async () => {
    await service.settle('friend');
    await service.review(admin, 'r1', 'APPROVED');
    expect(customers.createBalanceTransaction).toHaveBeenCalledWith('cus_1',
      expect.objectContaining({ amount: -planPriceThb(SubscriptionPlan.FIRM, BillingPeriod.MONTHLY) * 200, currency: 'thb' }), { idempotencyKey: 'referral:r1:referrer' });
    expect(referral.referrerCreditId).toBe('cbtxn_1');
    expect(firms.host.currentPeriodEnd.toISOString()).toBe(PAID_UNTIL);
  });

  it('credits two twelfths of a yearly price', async () => {
    db.subscription.findUnique.mockResolvedValue({ billingPeriod: 'YEARLY' });
    Object.assign(referral, { status: 'PAID' });
    await service.review(admin, 'r1', 'APPROVED');
    const [, { amount }] = customers.createBalanceTransaction.mock.calls[0] as any;
    expect(amount).toBe(-Math.round((planPriceThb(SubscriptionPlan.FIRM, BillingPeriod.YEARLY) * 100) / 6));
  });

  it('releases the reservation when Stripe refuses, so the next delivery pays once', async () => {
    Object.assign(firms.friend, { stripeSubscriptionId: 'sub_2', stripeCustomerId: 'cus_2' });
    customers.createBalanceTransaction.mockRejectedValueOnce(new Error('stripe down'));
    await expect(service.settle('friend')).rejects.toThrow('stripe down');
    expect(referral.referredRewardAt).toBeNull();
    await service.settle('friend');
    await service.settle('friend');
    expect(customers.createBalanceTransaction).toHaveBeenCalledTimes(2);
    expect(referral.referredCreditId).toBe('cbtxn_1');
  });

  it('adopts a credit Stripe already holds instead of paying twice', async () => {
    Object.assign(referral, { status: 'APPROVED', referredRewardAt: new Date(), referredCreditId: 'x', referrerRewardAt: new Date(Date.now() - 3_600_000) });
    customers.listBalanceTransactions.mockReturnValue(listed([{ id: 'other', metadata: {} }], [{ id: 'cbtxn_old', metadata: { referral: 'referral:r1:referrer' } }]));
    await service.recheck('r1');
    expect(customers.createBalanceTransaction).not.toHaveBeenCalled();
    expect(referral.referrerCreditId).toBe('cbtxn_old');
  });

  it('holds an approved reward until a lapsed referrer pays again', async () => {
    Object.assign(firms.host, { subscriptionStatus: 'EXPIRED', stripeSubscriptionId: null });
    referral.status = 'PAID';
    await service.review(admin, 'r1', 'APPROVED');
    expect(referral.referrerRewardAt).toBeNull();
    firms.host.subscriptionStatus = 'ACTIVE';
    await service.settle('host');
    expect(firms.host.currentPeriodEnd.toISOString()).toBe('2099-05-10T00:00:00.000Z');
  });

  it('lists the longest waiting payment first, so none falls off the end of the queue', async () => {
    db.referral.findMany.mockResolvedValue([]);
    await service.reviewList('PAID');
    await service.reviewList();
    expect(db.referral.findMany.mock.calls.map(([query]: any) => query.orderBy.createdAt)).toEqual(['asc', 'desc']);
  });

  it('reviews a referral only once and only after payment', async () => {
    await expect(service.review(admin, 'r1', 'APPROVED')).rejects.toThrow('ยังไม่จ่ายเงิน');
    referral.status = 'PAID';
    await service.review(admin, 'r1', 'REJECTED');
    await expect(service.review(admin, 'r1', 'APPROVED')).rejects.toThrow();
    expect(customers.createBalanceTransaction).not.toHaveBeenCalled();
  });

  it('ignores an unknown code at signup', async () => {
    await service.attach(db, 'ABCDEFGH', 'new-firm');
    expect(db.referral.create).not.toHaveBeenCalled();
  });
});
