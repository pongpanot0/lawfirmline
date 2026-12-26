import { AuthUser, FirmRole, SubscriptionPlan } from '@lawfirm/shared';
import { ClientMoneyService } from './client-money.service';
import { CreateClientMoneyEntryDto } from './dto/client-money.dto';

const owner = { id: 'u1', firmId: 'f1', firmRole: FirmRole.OWNER, subscriptionPlan: SubscriptionPlan.FIRM } as AuthUser;
const day = (key: string) => new Date(`${key}T00:00:00.000Z`);

describe('ClientMoneyService', () => {
  let ledger: any[];
  let expense: any;
  let db: any;
  let collections: { recordPaymentInTransaction: jest.Mock };
  let service: ClientMoneyService;

  const add = (kind: string, amount: number, occurredAt: string, extra = {}) =>
    ledger.push({ id: `e${ledger.length + 1}`, caseId: 'c1', firmId: 'f1', kind, amount, occurredAt: day(occurredAt), createdAt: new Date(ledger.length), voidedAt: null,
      createdBy: { firstName: 'สมใจ', lastName: 'ตัวอย่าง' }, expense: null, invoicePayment: null, note: null, method: null, voidReason: null, createRequestId: `old-${ledger.length}`, ...extra });
  const create = (dto: Partial<CreateClientMoneyEntryDto>) =>
    service.create(owner, 'c1', { occurredAt: '2026-12-01', createRequestId: 'r1', ...dto } as CreateClientMoneyEntryDto);

  beforeEach(() => {
    ledger = [];
    expense = { id: 'x1', amount: 1850, description: 'ค่าส่งหมาย', date: new Date(), clientMoneyEntryId: null };
    db = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'c1' }]),
      $transaction: jest.fn(async (run: any) => {
        const before = [...ledger];
        try { return await run(db); } catch (error) { ledger = before; throw error; }
      }),
      clientMoneyEntry: {
        findMany: jest.fn(async () => ledger),
        findUnique: jest.fn(async ({ where }: any) => ledger.find((e) => e.createRequestId === where.firmId_createRequestId.createRequestId) ?? null),
        create: jest.fn(async ({ data }: any) => { add(data.kind, data.amount, data.occurredAt.toISOString().slice(0, 10), data); return ledger[ledger.length - 1]; }),
        update: jest.fn(async ({ where, data }: any) => Object.assign(ledger.find((e) => e.id === where.id), data)),
      },
      expense: {
        findFirst: jest.fn(async () => (expense.clientMoneyEntryId ? null : expense)),
        findMany: jest.fn(async () => []),
        updateMany: jest.fn(async ({ data }: any) => { expense.clientMoneyEntryId = data.clientMoneyEntryId; return { count: 1 }; }),
      },
      invoice: { findFirst: jest.fn(async () => ({ id: 'i1' })), findMany: jest.fn(async () => []) },
      auditLog: { create: jest.fn() },
    };
    collections = { recordPaymentInTransaction: jest.fn(async () => ({ payment: { id: 'p1' } })) };
    service = new ClientMoneyService(db, collections as any);
  });

  it('adds a deposit and reports the running balance', async () => {
    const view = await create({ kind: 'DEPOSIT', amount: 60000.1, method: 'TRANSFER' });
    expect(view).toMatchObject({ balance: 60000.1, deposited: 60000.1, used: 0 });
    expect(db.$queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE');
  });

  it('refuses to go below zero and writes nothing', async () => {
    add('DEPOSIT', 100, '2026-11-01');
    await expect(create({ kind: 'REFUND', amount: 100.01, method: 'CASH' })).rejects.toThrow('ไม่พอ');
    expect(ledger).toHaveLength(1);
  });

  it('refuses a back-dated withdrawal that precedes its deposit', async () => {
    add('DEPOSIT', 5000, '2026-11-20');
    await expect(create({ kind: 'REFUND', amount: 1000, method: 'CASH', occurredAt: '2026-11-10' })).rejects.toThrow('10/11/2026');
  });

  it('pays the whole expense, ignores a typed amount and claims it', async () => {
    add('DEPOSIT', 5000, '2026-11-01');
    const view = await create({ kind: 'EXPENSE', expenseId: 'x1', amount: 1 });
    expect(view.balance).toBe(3150);
    expect(expense.clientMoneyEntryId).toBe('e2');
  });

  it('rolls back when the expense was billed at the same moment', async () => {
    add('DEPOSIT', 5000, '2026-11-01');
    db.expense.updateMany.mockResolvedValue({ count: 0 });
    await expect(create({ kind: 'EXPENSE', expenseId: 'x1' })).rejects.toThrow('เปลี่ยนไปแล้ว');
    expect(ledger).toHaveLength(1);
  });

  it('settles an invoice through collections in the same transaction', async () => {
    add('DEPOSIT', 5000, '2026-11-01');
    await create({ kind: 'INVOICE', invoiceId: 'i1', amount: 2000 });
    expect(collections.recordPaymentInTransaction).toHaveBeenCalledWith(db, owner, 'i1', expect.objectContaining({ amount: 2000, method: 'CLIENT_MONEY' }));
  });

  it('leaves the ledger alone when the invoice refuses the payment', async () => {
    add('DEPOSIT', 5000, '2026-11-01');
    collections.recordPaymentInTransaction.mockRejectedValue(new Error('เกินยอดค้าง'));
    await expect(create({ kind: 'INVOICE', invoiceId: 'i1', amount: 2000 })).rejects.toThrow('เกินยอดค้าง');
    expect(ledger).toHaveLength(1);
  });

  it('records a repeated request once, and refuses it with other data', async () => {
    await create({ kind: 'DEPOSIT', amount: 500, method: 'CASH' });
    expect((await create({ kind: 'DEPOSIT', amount: 500, method: 'CASH' })).balance).toBe(500);
    await expect(create({ kind: 'DEPOSIT', amount: 900, method: 'CASH' })).rejects.toThrow('ข้อมูลอื่น');
    await expect(create({ kind: 'DEPOSIT', amount: 500, method: 'TRANSFER' })).rejects.toThrow('ข้อมูลอื่น');
    await expect(create({ kind: 'DEPOSIT', amount: 500, method: 'CASH', note: 'งวดสอง' })).rejects.toThrow('ข้อมูลอื่น');
    expect(ledger).toHaveLength(1);
  });

  it('rejects a future date', async () => {
    await expect(create({ kind: 'DEPOSIT', amount: 1, method: 'CASH', occurredAt: '2999-01-01' })).rejects.toThrow('ไม่เกินวันนี้');
  });

  it('voids an expense entry, releases the expense and keeps its name', async () => {
    add('DEPOSIT', 5000, '2026-11-01');
    await create({ kind: 'EXPENSE', expenseId: 'x1' });
    const view = await service.void(owner, 'c1', 'e2', 'บันทึกซ้ำ');
    expect(view.balance).toBe(5000);
    expect(expense.clientMoneyEntryId).toBeNull();
    expect(view.entries[0]).toMatchObject({ label: 'ค่าส่งหมาย', voidReason: 'บันทึกซ้ำ', canVoid: false, balanceAfter: 5000 });
    // The voided entry no longer knows its expense, so a repeat cannot be proven the same.
    await expect(create({ kind: 'EXPENSE', expenseId: 'x2' })).rejects.toThrow('ข้อมูลอื่น');
  });

  it('refuses to void a deposit already spent, or an invoice entry', async () => {
    add('DEPOSIT', 5000, '2026-11-01');
    add('INVOICE', 4000, '2026-11-02');
    await expect(service.void(owner, 'c1', 'e1', 'ผิด')).rejects.toThrow('ไม่พอ');
    await expect(service.void(owner, 'c1', 'e2', 'ผิด')).rejects.toThrow('ยกเลิกไม่ได้');
  });

  it('shows a lawyer the ledger without write controls', async () => {
    add('DEPOSIT', 5000, '2026-11-01');
    const view = await service.view({ ...owner, firmRole: FirmRole.LAWYER }, 'c1');
    expect(view.canManage).toBe(false);
    expect(view.entries[0].canVoid).toBe(false);
  });
});
