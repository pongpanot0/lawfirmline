import { BadRequestException, ConflictException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma';
import { PlatformAdminService } from './platform-admin.service';

describe('PlatformAdminService.updateFirm', () => {
  const firm = {
    id: 'firm-1',
    subscriptionStatus: 'EXPIRED',
    subscriptionPlan: 'SOLO',
    maxUsers: 2,
    trialEndAt: new Date('2026-10-01T00:00:00Z'),
    currentPeriodEnd: null,
  };
  const prisma = {
    firm: { findUnique: jest.fn(), update: jest.fn((args) => args) },
    auditLog: { create: jest.fn((args) => args) },
    $transaction: jest.fn(async (ops: unknown[]) => ops),
  };
  const service = new PlatformAdminService(prisma as any, { delete: jest.fn() } as any, {} as any);
  const admin = { email: 'owner@samnuan.com' } as any;

  beforeEach(() => jest.clearAllMocks());

  it('extends a trial and records who did it', async () => {
    prisma.firm.findUnique.mockResolvedValue(firm);
    await service.updateFirm(admin, 'firm-1', { subscriptionStatus: 'TRIAL' as any, trialEndAt: '2026-12-01T00:00:00Z' });

    const { data } = prisma.firm.update.mock.calls[0][0];
    expect(data.subscriptionStatus).toBe('TRIAL');
    expect(data.trialEndAt).toEqual(new Date('2026-12-01T00:00:00Z'));
    // Untouched fields stay undefined so Prisma leaves them alone.
    expect(data.currentPeriodEnd).toBeUndefined();
    expect(data.maxUsers).toBeUndefined();
    const audit = prisma.auditLog.create.mock.calls[0][0].data;
    expect(audit).toMatchObject({ firmId: 'firm-1', action: 'PLATFORM_FIRM_UPDATED', metadata: { by: 'owner@samnuan.com', from: { subscriptionStatus: 'EXPIRED' } } });
  });

  it('null currentPeriodEnd clears it', async () => {
    prisma.firm.findUnique.mockResolvedValue(firm);
    await service.updateFirm(admin, 'firm-1', { currentPeriodEnd: null });
    expect(prisma.firm.update.mock.calls[0][0].data.currentPeriodEnd).toBeNull();
  });

  it('404s an unknown firm', async () => {
    prisma.firm.findUnique.mockResolvedValue(null);
    await expect(service.updateFirm(admin, 'nope', {})).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('PlatformAdminService firm deletion', () => {
  const firm = {
    id: 'firm-1',
    slug: 'example',
    name: 'Example Firm',
    stripeSubscriptionId: null,
    _count: { members: 2, cases: 3, clients: 4, invoices: 5, receipts: 0 },
  };
  const admin = { id: 'admin-1', email: 'owner@samnuan.com' } as any;
  const db = {
    $queryRaw: jest.fn(),
    firm: { findUnique: jest.fn(), delete: jest.fn() },
    document: { count: jest.fn() },
    storedObject: { findMany: jest.fn() },
  };
  const prisma = { ...db, $transaction: jest.fn((run: (tx: typeof db) => unknown) => run(db)) };
  const storage = { delete: jest.fn() };
  const stripe = { client: { subscriptions: { retrieve: jest.fn() } } };
  const service = new PlatformAdminService(prisma as any, storage as any, stripe as any);

  beforeEach(() => {
    jest.clearAllMocks();
    db.firm.findUnique.mockResolvedValue(firm);
    db.document.count.mockResolvedValue(6);
    db.storedObject.findMany.mockResolvedValue([]);
    stripe.client.subscriptions.retrieve.mockImplementation(async (id: string) => ({ status: id === 'sub_1' ? 'active' : 'canceled' }));
  });

  afterEach(() => jest.restoreAllMocks());

  it('rejects a mismatched slug before deleting anything', async () => {
    await expect(service.deleteFirm(admin, firm.id, { confirmSlug: 'Example' })).rejects.toThrow(
      new BadRequestException('พิมพ์ slug ไม่ตรง'),
    );
    expect(db.firm.delete).not.toHaveBeenCalled();
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('404s an unknown firm', async () => {
    db.firm.findUnique.mockResolvedValue(null);
    await expect(service.deleteFirm(admin, firm.id, { confirmSlug: firm.slug })).rejects.toBeInstanceOf(NotFoundException);
    expect(db.firm.delete).not.toHaveBeenCalled();
  });

  it('previews usage and both blockers', async () => {
    db.firm.findUnique.mockResolvedValue({
      ...firm,
      stripeSubscriptionId: 'sub_1',
      _count: { ...firm._count, receipts: 2 },
    });
    await expect(service.firmDeletionPreview(firm.id)).resolves.toEqual({
      firm: { id: firm.id, name: firm.name, slug: firm.slug },
      counts: { members: 2, cases: 3, clients: 4, documents: 6, invoices: 5 },
      blockers: [{ code: 'STRIPE_SUBSCRIPTION' }, { code: 'HAS_RECEIPTS', count: 2 }],
    });
    expect(db.document.count).toHaveBeenCalledWith({ where: { case: { firmId: firm.id } } });
  });

  it('blocks deletion for an active Stripe subscription', async () => {
    db.firm.findUnique.mockResolvedValue({ ...firm, stripeSubscriptionId: 'sub_1' });
    await expect(service.deleteFirm(admin, firm.id, { confirmSlug: firm.slug })).rejects.toMatchObject({
      constructor: ConflictException,
      response: { blockers: [{ code: 'STRIPE_SUBSCRIPTION' }] },
      status: 409,
    });
    expect(db.firm.delete).not.toHaveBeenCalled();
  });

  it('asks Stripe instead of trusting a locally edited CANCELED status', async () => {
    db.firm.findUnique.mockResolvedValue({ ...firm, stripeSubscriptionId: 'sub_1' });
    await expect(service.deleteFirm(admin, firm.id, { confirmSlug: firm.slug })).rejects.toBeInstanceOf(ConflictException);
    expect(stripe.client.subscriptions.retrieve).toHaveBeenCalledWith('sub_1');
    expect(db.firm.delete).not.toHaveBeenCalled();
  });

  it('treats an unreachable Stripe as still billing, and a missing subscription as ended', async () => {
    db.firm.findUnique.mockResolvedValue({ ...firm, stripeSubscriptionId: 'sub_x' });
    stripe.client.subscriptions.retrieve.mockRejectedValueOnce(new Error('network'));
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await expect(service.firmDeletionPreview(firm.id)).resolves.toMatchObject({ blockers: [{ code: 'STRIPE_SUBSCRIPTION' }] });
    stripe.client.subscriptions.retrieve.mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'resource_missing' }));
    await expect(service.firmDeletionPreview(firm.id)).resolves.toMatchObject({ blockers: [] });
  });

  it('blocks deletion for receipts even when Stripe has been canceled', async () => {
    db.firm.findUnique.mockResolvedValue({
      ...firm,
      stripeSubscriptionId: 'sub_ended',
      _count: { ...firm._count, receipts: 2 },
    });
    await expect(service.deleteFirm(admin, firm.id, { confirmSlug: firm.slug })).rejects.toMatchObject({
      constructor: ConflictException,
      response: { blockers: [{ code: 'HAS_RECEIPTS', count: 2 }] },
      status: 409,
    });
    expect(db.firm.delete).not.toHaveBeenCalled();
  });

  it('blocks deletion of a firm that has recorded client money, even with no receipt', async () => {
    db.firm.findUnique.mockResolvedValue({ ...firm, _count: { ...firm._count, clientMoneyEntries: 1 } });
    await expect(service.deleteFirm(admin, firm.id, { confirmSlug: firm.slug })).rejects.toMatchObject({
      response: { blockers: [{ code: 'HAS_CLIENT_MONEY', count: 1 }] }, status: 409,
    });
    expect(db.firm.delete).not.toHaveBeenCalled();
  });

  it('cleans up storage after the database commits and logs the result even if a file fails', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const committed = jest.fn();
    prisma.$transaction.mockImplementationOnce(async (run) => {
      const result = await run(db);
      committed();
      return result;
    });
    db.firm.findUnique.mockResolvedValue({ ...firm, stripeSubscriptionId: 'sub_expired' });
    db.storedObject.findMany.mockResolvedValue([{ key: 'first' }, { key: 'second' }, { key: 'third' }]);
    storage.delete.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('file delete failed'));

    await expect(service.deleteFirm(admin, firm.id, { confirmSlug: firm.slug })).resolves.toEqual({
      deleted: true,
      filesDeleted: 2,
      filesFailed: 1,
    });
    expect(db.firm.delete).toHaveBeenCalledWith({ where: { id: firm.id } });
    expect(db.storedObject.findMany).toHaveBeenCalledWith({ where: { firmId: firm.id }, select: { key: true } });
    expect(db.storedObject.findMany.mock.invocationCallOrder[0]).toBeLessThan(db.firm.delete.mock.invocationCallOrder[0]);
    expect(committed.mock.invocationCallOrder[0]).toBeLessThan(storage.delete.mock.invocationCallOrder[0]);
    expect(storage.delete.mock.calls).toEqual([['first'], ['second'], ['third']]);
    expect(warn).toHaveBeenCalledWith({
      action: 'PLATFORM_FIRM_DELETED',
      by: admin.email,
      firm: { id: firm.id, slug: firm.slug, name: firm.name },
      counts: { members: 2, cases: 3, clients: 4, documents: 6, invoices: 5 },
      filesDeleted: 2,
      filesFailed: 1,
    });
  });
});

describe('PlatformAdminService user deletion', () => {
  const admin = { id: 'admin-1', email: 'owner@samnuan.com' } as any;
  const user = { id: 'user-1', email: 'person@example.com', firstName: 'Person', lastName: 'Example' };
  const ownerMembership = { firmId: 'firm-1', role: 'OWNER', firm: { name: 'Example Firm', slug: 'example', members: [] } };
  const target = { ...user, firmMembers: [ownerMembership], _count: {} };
  const db = {
    $queryRaw: jest.fn(),
    user: { findUnique: jest.fn(), delete: jest.fn(), update: jest.fn() },
    auditLog: { createMany: jest.fn() },
    firmMember: { deleteMany: jest.fn() },
    session: { deleteMany: jest.fn() },
    mfaCode: { deleteMany: jest.fn() },
    passwordResetToken: { deleteMany: jest.fn() },
    deviceToken: { deleteMany: jest.fn() },
    mcpConnection: { updateMany: jest.fn() },
    invitation: { deleteMany: jest.fn() },
    mailboxConnection: { findMany: jest.fn(), update: jest.fn() },
    outlookCalendarItem: { deleteMany: jest.fn() },
    notification: { deleteMany: jest.fn() },
    userNotificationPreference: { deleteMany: jest.fn() },
    dailyDigestLog: { deleteMany: jest.fn() },
    lawyerLicenseReminderLog: { deleteMany: jest.fn() },
  };
  const prisma = { ...db, $transaction: jest.fn((run: (tx: typeof db) => unknown) => run(db)) };
  const service = new PlatformAdminService(prisma as any, { delete: jest.fn() } as any, {} as any);

  beforeEach(() => {
    jest.clearAllMocks();
    db.user.findUnique.mockResolvedValue(target);
    db.mailboxConnection.findMany.mockResolvedValue([]);
    jest.replaceProperty(process, 'env', { ...process.env, PLATFORM_ADMIN_EMAILS: admin.email });
  });

  afterEach(() => jest.restoreAllMocks());

  it('404s an unknown user', async () => {
    db.user.findUnique.mockResolvedValue(null);
    await expect(service.deleteUser(admin, user.id, { confirmEmail: user.email })).rejects.toBeInstanceOf(NotFoundException);
    expect(db.user.delete).not.toHaveBeenCalled();
  });

  it('rejects deleting the signed-in user', async () => {
    await expect(service.deleteUser({ ...admin, id: user.id }, user.id, { confirmEmail: user.email })).rejects.toMatchObject({
      constructor: ForbiddenException,
      response: { blockers: [{ code: 'SELF' }] },
      status: 403,
    });
    expect(db.user.delete).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('rejects deleting another allowlisted platform admin', async () => {
    process.env.PLATFORM_ADMIN_EMAILS = `${admin.email}, ${user.email.toUpperCase()} `;
    await expect(service.deleteUser(admin, user.id, { confirmEmail: user.email })).rejects.toMatchObject({
      constructor: ForbiddenException,
      response: { blockers: [{ code: 'PLATFORM_ADMIN' }] },
      status: 403,
    });
    expect(db.user.delete).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('rejects a mismatched email before changing the user', async () => {
    await expect(service.deleteUser(admin, user.id, { confirmEmail: 'different@example.com' })).rejects.toThrow(
      new BadRequestException('พิมพ์อีเมลไม่ตรง'),
    );
    expect(db.user.delete).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.auditLog.createMany).not.toHaveBeenCalled();
  });

  it('previews sole-owner firms and sums work relations including task observations', async () => {
    db.user.findUnique.mockResolvedValue({
      ...target,
      _count: { caseComments: 2, assignments: 1, leaveRequests: 3, observedTasks: 4 },
      firmMembers: [
        ownerMembership,
        { firmId: 'firm-2', role: 'OWNER', firm: { name: 'Two Owners', slug: 'two', members: [{ id: 'other-owner-membership' }] } },
        { firmId: 'firm-3', role: 'LAWYER', firm: { name: 'Another Firm', slug: 'another', members: [] } },
      ],
    });

    await expect(service.userDeletionPreview(admin, user.id)).resolves.toEqual({
      user,
      memberships: [
        { firmId: 'firm-1', firmName: 'Example Firm', firmSlug: 'example', role: 'OWNER' },
        { firmId: 'firm-2', firmName: 'Two Owners', firmSlug: 'two', role: 'OWNER' },
        { firmId: 'firm-3', firmName: 'Another Firm', firmSlug: 'another', role: 'LAWYER' },
      ],
      mode: 'ANONYMIZE',
      workRecords: 10,
      ownerlessFirms: [{ firmId: 'firm-1', firmName: 'Example Firm' }],
      blockers: [],
    });
    const { select } = db.user.findUnique.mock.calls[0][0];
    expect(select.firmMembers.select.firm.select.members.where).toEqual({ role: 'OWNER', userId: { not: user.id } });
    expect(select._count.select).toMatchObject({ caseComments: true, assignments: true, leaveRequests: true, observedTasks: true, addedObservations: true });
    for (const field of [
      'sessions', 'mfaCodes', 'passwordResetTokens', 'firmMembers', 'deviceTokens', 'mcpConnections',
      'notifications', 'notificationPreferences', 'dailyDigestLogs', 'licenseReminderLogs', 'auditLogs', 'announcementSeen',
    ]) {
      expect(select._count.select).not.toHaveProperty(field);
    }
  });

  it('audits each membership and deletes a user with no work, including a sole owner', async () => {
    db.user.findUnique.mockResolvedValue({
      ...target,
      firmMembers: [ownerMembership, { ...ownerMembership, firmId: 'firm-2' }],
      _count: { caseComments: 0, leaveRequests: 0 },
    });

    await expect(service.deleteUser(admin, user.id, { confirmEmail: ' PERSON@EXAMPLE.COM ' })).resolves.toEqual({ mode: 'DELETED' });
    expect(db.auditLog.createMany).toHaveBeenCalledWith({
      data: ['firm-1', 'firm-2'].map((firmId) => ({
        firmId, action: 'PLATFORM_USER_DELETED', userId: null, metadata: { by: admin.email, mode: 'DELETE', userId: user.id },
      })),
    });
    expect(db.auditLog.createMany.mock.invocationCallOrder[0]).toBeLessThan(db.user.delete.mock.invocationCallOrder[0]);
    expect(db.user.delete).toHaveBeenCalledWith({ where: { id: user.id } });
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.invitation.deleteMany).toHaveBeenCalledWith({ where: { email: { equals: user.email, mode: 'insensitive' } } });
  });

  it('scrubs a user with work, removes memberships and sessions, and revokes MCP access', async () => {
    db.user.findUnique.mockResolvedValue({ ...target, _count: { caseComments: 1 } });
    db.mailboxConnection.findMany.mockResolvedValue([{ id: 'mbx-1' }]);

    await expect(service.deleteUser(admin, user.id, { confirmEmail: user.email })).resolves.toEqual({ mode: 'ANONYMIZED' });
    expect(db.user.delete).not.toHaveBeenCalled();
    expect(db.user.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: {
        email: `deleted-${user.id}@deleted.invalid`,
        firstName: 'ผู้ใช้ที่ถูกลบ',
        lastName: '',
        passwordHash: expect.stringMatching(/^\$2[ab]\$10\$.{53}$/),
        lineUserId: null,
        lineLinkCode: null,
        lineLinkCodeExpiresAt: null,
        lineConnectedAt: null,
        emailSignature: null,
        lawyerLicenseNo: null,
        lawyerLicenseType: null,
        lawyerLicenseExpiresAt: null,
        mfaEnabled: false,
        dailyDigestEnabled: false,
        primaryMailboxConnectionId: null,
      },
    });
    for (const model of [
      db.firmMember, db.session, db.mfaCode, db.passwordResetToken, db.deviceToken,
      db.notification, db.userNotificationPreference, db.dailyDigestLog, db.lawyerLicenseReminderLog,
    ]) {
      expect(model.deleteMany).toHaveBeenCalledWith({ where: { userId: user.id } });
    }
    expect(db.mcpConnection.updateMany).toHaveBeenCalledWith({
      where: { userId: user.id, revokedAt: null }, data: { revokedAt: expect.any(Date) },
    });
    expect(db.mailboxConnection.findMany).toHaveBeenCalledWith({
      where: { OR: [{ userId: user.id }, { connectedByUserId: user.id }] }, select: { id: true },
    });
    expect(db.mailboxConnection.update).toHaveBeenCalledWith({
      where: { id: 'mbx-1' },
      data: expect.objectContaining({
        status: 'REVOKED', mailboxAddress: 'deleted-mbx-1@deleted.invalid', accessTokenEnc: '', refreshTokenEnc: '',
      }),
    });
    expect(db.outlookCalendarItem.deleteMany).toHaveBeenCalledWith({ where: { connectionId: { in: ['mbx-1'] } } });
    expect(db.invitation.deleteMany).toHaveBeenCalledWith({ where: { email: { equals: user.email, mode: 'insensitive' } } });
    expect(db.auditLog.createMany).toHaveBeenCalledWith({
      data: [{
        firmId: 'firm-1', action: 'PLATFORM_USER_DELETED', userId: null,
        metadata: { by: admin.email, mode: 'ANONYMIZE', userId: user.id },
      }],
    });
  });

  it('falls back to an anonymization transaction if a foreign key blocks the hard delete', async () => {
    db.user.delete.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Foreign key', { code: 'P2003', clientVersion: 'test' }));

    await expect(service.deleteUser(admin, user.id, { confirmEmail: user.email })).resolves.toEqual({ mode: 'ANONYMIZED' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(db.user.delete).toHaveBeenCalledTimes(1);
    expect(db.user.update).toHaveBeenCalledTimes(1);
    expect(db.auditLog.createMany).toHaveBeenLastCalledWith({
      data: [{
        firmId: 'firm-1', action: 'PLATFORM_USER_DELETED', userId: null,
        metadata: { by: admin.email, mode: 'ANONYMIZE', userId: user.id },
      }],
    });
  });
});
