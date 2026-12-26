import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AuthUser } from '@lawfirm/shared';
import { CaseFeedService } from '../common/services/case-feed.service';
import { Enforcement, EnforcementAsset, EnforcementRecovery, Prisma } from '../generated/prisma';
import { PrismaService } from '../prisma/prisma.module';
import { EnforcementService } from './enforcement.service';

const actor = { id: 'lawyer', firmId: 'firm' } as AuthUser;
const caseId = 'case';
const asset = { kind: 'LAND', description: 'โฉนด 123', nextAt: '2027-01-02' } as const;
const recovery = { amount: 0.1, receivedAt: '2024-01-01' };
const judgment = (courtLevel: string, amount: string | null) =>
  ({ courtLevel, judgmentAmount: amount === null ? null : new Prisma.Decimal(amount) });

function arrange() {
  const row = {
    stage: 'HEARING', partyRole: 'PLAINTIFF' as string | null, status: 'OPEN',
    proceedings: [] as ReturnType<typeof judgment>[],
    enforcement: null as Enforcement | null,
    enforcementAssets: [] as EnforcementAsset[],
    enforcementRecoveries: [] as EnforcementRecovery[],
  };
  const events = new Map<string, { id: string; startAt: Date; title: string }>();
  let sequence = 0;
  const defined = (data: object) => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  const child = (rows: { id: string; caseId: string }[], where: { id: string; caseId: string; case: { firmId: string } }) => {
    const all = [...rows, { id: 'foreign', caseId: 'another-case' }];
    return all.find(r => r.id === where.id && (!where.caseId || r.caseId === where.caseId) && where.case.firmId === actor.firmId);
  };
  const db = {
    case: {
      findFirst: jest.fn(async ({ where }) =>
        where.id === caseId && where.firmId === actor.firmId && where.deletedAt === null ? row : null),
    },
    enforcement: {
      findUnique: jest.fn(async () => row.enforcement && { ...row.enforcement }),
      upsert: jest.fn(async ({ create, update }) => {
        if (!row.enforcement) row.enforcement = { searchEventId: null, nextSearchAt: null, ...defined(create) } as Enforcement;
        else Object.assign(row.enforcement, defined(update));
        return { ...row.enforcement };
      }),
      update: jest.fn(async ({ data }) => Object.assign(row.enforcement!, data)),
    },
    enforcementAsset: {
      findFirst: jest.fn(async ({ where }) => child(row.enforcementAssets, where)),
      create: jest.fn(async ({ data }) => {
        const item = { id: 'a', calendarEventId: null, nextAt: null, status: 'FOUND', estimatedValue: null, note: null, ...defined(data) } as EnforcementAsset;
        row.enforcementAssets.push(item);
        return item;
      }),
      update: jest.fn(async ({ data, where }) =>
        Object.assign(row.enforcementAssets.find(a => a.id === where.id && a.caseId === where.caseId)!, defined(data))),
      delete: jest.fn(async ({ where }) => {
        row.enforcementAssets = row.enforcementAssets.filter(a => a.id !== where.id || a.caseId !== where.caseId);
        for (const r of row.enforcementRecoveries) if (r.assetId === where.id) r.assetId = null;
      }),
    },
    enforcementRecovery: {
      findFirst: jest.fn(async ({ where }) => child(row.enforcementRecoveries, where)),
      create: jest.fn(async ({ data }) => {
        row.enforcementRecoveries.unshift({
          id: 'r' + row.enforcementRecoveries.length, voidedAt: null, voidReason: null, note: null, assetId: null,
          ...defined(data), amount: new Prisma.Decimal(data.amount), createdBy: { firstName: 'หนึ่ง', lastName: 'สอง' },
        } as unknown as EnforcementRecovery);
      }),
      update: jest.fn(async ({ data, where }) =>
        Object.assign(row.enforcementRecoveries.find(r => r.id === where.id && r.caseId === where.caseId)!, data)),
    },
    calendarEvent: {
      findFirst: jest.fn(async ({ where }) => events.get(where.id)),
      create: jest.fn(async ({ data }) => {
        const event = { ...data, id: 'event-' + ++sequence };
        events.set(event.id, event);
        return event;
      }),
      updateMany: jest.fn(async ({ where, data }) => {
        Object.assign(events.get(where.id)!, data);
        return { count: 1 };
      }),
      deleteMany: jest.fn(async ({ where }) => ({ count: Number(events.delete(where.id)) })),
    },
    reminderLog: { deleteMany: jest.fn() },
  };
  // Only the FOR UPDATE statement serializes callers. Entering the transaction itself does not.
  let unlocked = Promise.resolve();
  const locks = jest.fn((query: TemplateStringsArray, id: string, firmId: string) => {
    expect(query.join('?').replace(/\s+/g, ' ')).toContain(
      'FROM "Case" WHERE "id" = ? AND "firmId" = ? AND "deletedAt" IS NULL FOR UPDATE',
    );
    return id === caseId && firmId === actor.firmId ? [{ status: row.status }] : [];
  });
  const prisma = {
    case: db.case,
    $transaction: async (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
      let release: (() => void) | undefined;
      const tx = {
        ...db,
        $queryRaw: async (...args: Parameters<typeof locks>) => {
          const rows = locks(...args);
          const previous = unlocked;
          unlocked = new Promise<void>(resolve => { release = resolve; });
          await previous;
          return rows;
        },
      };
      try { return await run(tx as unknown as Prisma.TransactionClient); }
      finally { release?.(); }
    },
  };
  const feed = { log: jest.fn() };
  const service = new EnforcementService(prisma as unknown as PrismaService, feed as unknown as CaseFeedService);
  return { service, row, events, db, locks, feed };
}

describe('enforcement', () => {
  // The follow-up days in these tests must stay in the future.
  beforeEach(() => { jest.useFakeTimers({ now: new Date('2026-12-01T05:00:00Z') }); });
  afterEach(() => jest.useRealTimers());

  it.each([
    ['PLAINTIFF', 'HEARING', true], [null, 'HEARING', true], ['DEFENDANT', 'HEARING', false],
    ['RESPONDENT', 'ENFORCEMENT', false], ['DEFENDANT', 'ENFORCEMENT', false],
  ] as const)('applies visibility to %s at %s with an award', async (partyRole, stage, visible) => {
    const { service, row } = arrange();
    Object.assign(row, { partyRole, stage });
    row.proceedings = [judgment('APPEAL', '10.01'), judgment('TRIAL', '100'), judgment('SUPREME', null)];
    expect(await service.view(actor, caseId)).toMatchObject({ visible, judgmentAmount: 10.01, remaining: 10.01 });
    row.proceedings = [judgment('SUPREME', '0'), judgment('APPEAL', '10.01'), judgment('TRIAL', '100')];
    expect((await service.view(actor, caseId)).judgmentAmount).toBe(0);
  });

  it('uses the stage without a judgment and keeps existing data visible after a side change', async () => {
    const { service, row } = arrange();
    expect(await service.view(actor, caseId)).toEqual({
      visible: false, judgmentAmount: null, recovered: 0, remaining: null, decreeAt: null, writAt: null,
      officeFiledAt: null, officeName: null, officeFileNo: null, nextSearchAt: null, assets: [], recoveries: [],
    });
    row.stage = 'ENFORCEMENT';
    expect((await service.view(actor, caseId)).visible).toBe(true);
    await service.update(actor, caseId, { officeName: 'สำนักงาน' });
    Object.assign(row, { stage: 'HEARING', partyRole: 'DEFENDANT' });
    expect((await service.view(actor, caseId)).visible).toBe(true);
  });

  it('locks before two parallel updates, moves one event and clears only supplied fields', async () => {
    const { service, events, locks, feed, db } = arrange();
    await Promise.all([
      service.update(actor, caseId, { nextSearchAt: '2027-01-01', decreeAt: '2024-02-29', officeName: 'ก' }),
      service.update(actor, caseId, { nextSearchAt: '2027-01-02' }),
    ]);
    expect(locks).toHaveBeenCalledTimes(2);
    expect(locks.mock.invocationCallOrder[0]).toBeLessThan(db.enforcement.upsert.mock.invocationCallOrder[0]);
    expect([...events.values()]).toEqual([expect.objectContaining({
      title: 'สืบทรัพย์รอบถัดไป', assigneeId: null, startAt: new Date('2027-01-02T09:30:00Z'),
    })]);
    expect(feed.log).toHaveBeenCalledWith(expect.objectContaining({ caseId, userId: actor.id }), expect.objectContaining(db));
    expect(await service.update(actor, caseId, { nextSearchAt: null, decreeAt: null })).toMatchObject({
      nextSearchAt: null, decreeAt: null, officeName: 'ก',
    });
    expect(events.size).toBe(0);
  });

  it.each(['SOLD', 'RELEASED'] as const)('keeps one asset event until clearing nextAt or marking %s', async status => {
    const { service, events } = arrange();
    await service.createAsset(actor, caseId, { ...asset, description: 'x'.repeat(80) });
    expect([...events.values()][0].title).toBe('ติดตามทรัพย์: ที่ดิน ' + 'x'.repeat(60));
    await service.updateAsset(actor, caseId, 'a', { nextAt: null });
    expect(events.size).toBe(0);
    await Promise.all([
      service.updateAsset(actor, caseId, 'a', { nextAt: '2027-02-01' }),
      service.updateAsset(actor, caseId, 'a', { nextAt: '2027-02-02' }),
    ]);
    expect(events.size).toBe(1);
    await service.updateAsset(actor, caseId, 'a', { status });
    expect(events.size).toBe(0);
  });

  it('removes the event and retains the recovery on deleting its asset', async () => {
    const { service, events } = arrange();
    await service.createAsset(actor, caseId, asset);
    await service.createRecovery(actor, caseId, { ...recovery, assetId: 'a' });
    expect(await service.deleteAsset(actor, caseId, 'a')).toMatchObject({
      visible: true, assets: [], recovered: 0.1, remaining: null, recoveries: [{ assetId: null, amount: 0.1 }],
    });
    expect(events.size).toBe(0);
  });

  it('adds satang exactly, clamps the balance and voids once with an attributed reason', async () => {
    jest.useFakeTimers({ now: new Date('2026-01-01T17:01:00Z') });
    const { service, row } = arrange();
    row.proceedings = [judgment('TRIAL', '0.29')];
    await service.createRecovery(actor, caseId, recovery);
    expect(await service.createRecovery(actor, caseId, { ...recovery, amount: 0.2 })).toMatchObject({
      recovered: 0.3, remaining: 0,
    });
    await expect(service.voidRecovery(actor, caseId, 'r1', '  ')).rejects.toThrow(BadRequestException);
    const result = await service.voidRecovery(actor, caseId, 'r1', ' ซ้ำ ');
    expect(result).toMatchObject({ recovered: 0.1, remaining: 0.19 });
    expect(result.recoveries).toHaveLength(2);
    expect(result.recoveries[0]).toEqual({
      id: 'r1', receivedAt: recovery.receivedAt, amount: 0.2, voidedAt: '2026-01-02', voidReason: 'ซ้ำ',
      createdByName: 'หนึ่ง สอง', assetId: null, note: null,
    });
    expect(row.enforcementRecoveries[0].voidedById).toBe(actor.id);
    await expect(service.voidRecovery(actor, caseId, 'r1', 'ซ้ำ')).rejects.toThrow(ConflictException);
  });

  it('propagates calendar and feed failures to the transaction', async () => {
    const { service, db, feed } = arrange();
    db.calendarEvent.create.mockRejectedValueOnce(new Error('calendar unavailable'));
    await expect(service.createAsset(actor, caseId, asset)).rejects.toThrow('calendar unavailable');
    expect(feed.log).not.toHaveBeenCalled();
    feed.log.mockRejectedValueOnce(new Error('feed unavailable'));
    await expect(service.update(actor, caseId, { officeName: 'สำนักงาน' })).rejects.toThrow('feed unavailable');
  });

  it('rejects other firms, closed writes and foreign child ids before changes', async () => {
    const { service, row, feed, db } = arrange();
    const foreign = { ...actor, firmId: 'another' };
    await expect(service.view(foreign, caseId)).rejects.toThrow(NotFoundException);
    await expect(service.createAsset(foreign, caseId, asset)).rejects.toThrow(NotFoundException);
    await expect(service.updateAsset(actor, caseId, 'foreign', {})).rejects.toThrow(NotFoundException);
    await expect(service.deleteAsset(actor, caseId, 'foreign')).rejects.toThrow(NotFoundException);
    await expect(service.createRecovery(actor, caseId, { ...recovery, assetId: 'foreign' })).rejects.toThrow(NotFoundException);
    await expect(service.voidRecovery(actor, caseId, 'foreign', 'ผิด')).rejects.toThrow(NotFoundException);
    row.status = 'CLOSED';
    await expect(service.view(actor, caseId)).resolves.toMatchObject({ visible: false });
    await expect(service.update(actor, caseId, {})).rejects.toThrow('คดีปิดแล้ว');
    expect(db.enforcementAsset.create).not.toHaveBeenCalled();
    expect(db.enforcementRecovery.create).not.toHaveBeenCalled();
    expect(feed.log).not.toHaveBeenCalled();
  });

  it('refuses a new follow-up day in the past but keeps one that has already passed', async () => {
    jest.useFakeTimers({ now: new Date('2026-06-09T17:01:00Z') }); // 10 June in Bangkok
    const { service } = arrange();
    await expect(service.update(actor, caseId, { nextSearchAt: '2026-06-09' })).rejects.toThrow('วันติดตาม');
    await expect(service.createAsset(actor, caseId, { ...asset, nextAt: '2026-06-09' })).rejects.toThrow('วันติดตาม');
    await service.update(actor, caseId, { nextSearchAt: '2026-06-10' });
    await service.createAsset(actor, caseId, { ...asset, nextAt: '2026-06-10' });
    jest.setSystemTime(new Date('2026-07-01T05:00:00Z'));
    await service.update(actor, caseId, { nextSearchAt: '2026-06-10', officeName: 'ก' });
    await service.updateAsset(actor, caseId, 'a', { nextAt: '2026-06-10', status: 'SEIZED' });
    await expect(service.update(actor, caseId, { nextSearchAt: '2026-06-11' })).rejects.toThrow('วันติดตาม');
    await expect(service.updateAsset(actor, caseId, 'a', { nextAt: '2026-06-11' })).rejects.toThrow('วันติดตาม');
  });

  it('requires real days and measures today in Bangkok for each past step and recovery', async () => {
    jest.useFakeTimers({ now: new Date('2025-02-27T17:01:00Z') });
    const { service } = arrange();
    for (const key of ['decreeAt', 'writAt', 'officeFiledAt']) {
      await expect(service.update(actor, caseId, { [key]: '2025-03-01' })).rejects.toThrow(BadRequestException);
    }
    await expect(service.update(actor, caseId, { nextSearchAt: '2025-02-29' })).rejects.toThrow(BadRequestException);
    await expect(service.createAsset(actor, caseId, { ...asset, nextAt: '2025-04-31' })).rejects.toThrow(BadRequestException);
    await expect(service.createRecovery(actor, caseId, { ...recovery, receivedAt: '2025-03-01' })).rejects.toThrow(BadRequestException);
    expect(await service.update(actor, caseId, { writAt: '2025-02-28' })).toMatchObject({ writAt: '2025-02-28' });
  });
});
