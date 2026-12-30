import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.module';
import type { AuthUser } from '@lawfirm/shared';
import { platformAdminEmails } from '../common/guards/platform-admin.guard';
import { FileStorageService } from '../common/services/file-storage.service';
import { StripeService } from './stripe.service';
import { MailboxConnectionStatus, Prisma } from '../generated/prisma';
import { DeletePlatformFirmDto, DeletePlatformUserDto, UpdatePlatformFirmDto } from './dto/platform-admin.dto';

const DAY_MS = 24 * 60 * 60 * 1000;

const ACCOUNT_ONLY_USER_RELATIONS = new Set([
  'sessions',
  'mfaCodes',
  'passwordResetTokens',
  'firmMembers',
  'deviceTokens',
  'mcpConnections',
  'notifications',
  'notificationPreferences',
  'dailyDigestLogs',
  'licenseReminderLogs',
  'auditLogs',
  'announcementSeen',
]);

// New list relations must count as work until explicitly classified as account-only.
const USER_WORK_RELATION_COUNTS: Prisma.UserCountOutputTypeSelect = Object.fromEntries(
  Prisma.dmmf.datamodel.models.find((model) => model.name === 'User')!.fields
    .filter((field) => field.kind === 'object' && field.isList && !ACCOUNT_ONLY_USER_RELATIONS.has(field.name))
    .map((field) => [field.name, true]),
);

type FirmDeletionBlocker = { code: 'STRIPE_SUBSCRIPTION' } | { code: 'HAS_RECEIPTS' | 'HAS_CLIENT_MONEY'; count: number };
type UserDeletionBlocker = { code: 'SELF' | 'PLATFORM_ADMIN' };
type UserDeletionMode = 'DELETE' | 'ANONYMIZE';

/** The operator's console across every firm; callers are gated by PlatformAdminGuard. */
@Injectable()
export class PlatformAdminService {
  private readonly logger = new Logger(PlatformAdminService.name);

  constructor(private prisma: PrismaService, private storage: FileStorageService, private stripe: StripeService) {}

  /**
   * Asks Stripe, not our status column: an operator can PATCH the local status to CANCELED
   * while Stripe keeps billing. Anything we cannot confirm as ended counts as still billing.
   */
  private async stripeStillBilling(subscriptionId: string): Promise<boolean> {
    try {
      const sub = await this.stripe.client.subscriptions.retrieve(subscriptionId);
      return sub.status !== 'canceled' && sub.status !== 'incomplete_expired';
    } catch (error) {
      if ((error as { code?: string })?.code === 'resource_missing') return false;
      this.logger.warn(`Could not check Stripe subscription ${subscriptionId}: ${error}`);
      return true;
    }
  }

  async overview() {
    const since = new Date(Date.now() - 30 * DAY_MS);
    const [byStatus, newFirms30d, users, paid30d] = await Promise.all([
      this.prisma.firm.groupBy({ by: ['subscriptionStatus'], _count: { _all: true } }),
      this.prisma.firm.count({ where: { createdAt: { gte: since } } }),
      this.prisma.user.count(),
      this.prisma.billingInvoice.aggregate({ where: { status: 'PAID', paidAt: { gte: since } }, _sum: { amount: true } }),
    ]);
    return {
      firmsByStatus: Object.fromEntries(byStatus.map((row) => [row.subscriptionStatus, row._count._all])),
      newFirms30d,
      users,
      revenue30d: paid30d._sum.amount ?? 0,
    };
  }

  async listFirms(q?: string) {
    const search = q?.trim();
    const firms = await this.prisma.firm.findMany({
      where: search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { slug: { contains: search, mode: 'insensitive' } },
              { members: { some: { user: { email: { contains: search, mode: 'insensitive' } } } } },
            ],
          }
        : undefined,
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true,
        name: true,
        slug: true,
        subscriptionStatus: true,
        subscriptionPlan: true,
        trialEndAt: true,
        currentPeriodEnd: true,
        maxUsers: true,
        stripeSubscriptionId: true,
        createdAt: true,
        _count: { select: { members: true, cases: true } },
        members: { where: { role: 'OWNER' }, take: 1, orderBy: { createdAt: 'asc' }, select: { user: { select: { email: true } } } },
      },
    });
    return firms.map(({ members, _count, stripeSubscriptionId, ...firm }) => ({
      ...firm,
      memberCount: _count.members,
      caseCount: _count.cases,
      ownerEmail: members[0]?.user.email ?? null,
      // Stripe's webhook rewrites status/plan for these firms, so a manual edit may not stick.
      stripeManaged: !!stripeSubscriptionId,
    }));
  }

  async listMembers(firmId: string) {
    await this.findFirm(firmId);
    const members = await this.prisma.firmMember.findMany({
      where: { firmId },
      orderBy: { createdAt: 'asc' },
      select: { role: true, createdAt: true, user: { select: { id: true, email: true, firstName: true, lastName: true, mfaEnabled: true } } },
    });
    const lastSeen = await this.prisma.session.groupBy({
      by: ['userId'],
      where: { userId: { in: members.map((m) => m.user.id) } },
      _max: { lastUsedAt: true },
    });
    const seenBy = new Map(lastSeen.map((row) => [row.userId, row._max.lastUsedAt]));
    return members.map(({ user, ...member }) => ({ ...user, ...member, lastSeenAt: seenBy.get(user.id) ?? null }));
  }

  /** Everything the console's firm page shows, in one call. */
  async firmDetail(firmId: string) {
    const firm = await this.findFirm(firmId);
    const since = new Date(Date.now() - 30 * DAY_MS);
    const [members, cases, clients, intakes, documents, ai30d, billingInvoices, auditLogs, openErrors, pendingInvitations] = await Promise.all([
      this.listMembers(firmId),
      this.prisma.case.count({ where: { firmId } }),
      this.prisma.client.count({ where: { firmId } }),
      this.prisma.intake.count({ where: { firmId } }),
      this.prisma.document.count({ where: { case: { firmId } } }),
      this.prisma.aiRun.aggregate({ where: { firmId, createdAt: { gte: since } }, _count: { _all: true }, _sum: { inputTokens: true, outputTokens: true } }),
      this.prisma.billingInvoice.findMany({
        where: { firmId },
        orderBy: { createdAt: 'desc' },
        take: 12,
        select: { id: true, invoiceNumber: true, plan: true, billingPeriod: true, amount: true, currency: true, status: true, paidAt: true, createdAt: true },
      }),
      this.prisma.auditLog.findMany({
        where: { firmId },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: { id: true, action: true, metadata: true, createdAt: true, user: { select: { email: true, firstName: true, lastName: true } } },
      }),
      this.prisma.errorLog.count({ where: { firmId, resolvedAt: null } }),
      this.prisma.invitation.count({ where: { firmId, acceptedAt: null, expiresAt: { gt: new Date() } } }),
    ]);
    const { stripeSubscriptionId, stripeCustomerId, ...rest } = firm;
    return {
      firm: { ...rest, stripeManaged: !!stripeSubscriptionId, stripeCustomerId },
      members,
      usage: {
        cases,
        clients,
        intakes,
        documents,
        pendingInvitations,
        aiRuns30d: ai30d._count._all,
        aiTokens30d: (ai30d._sum.inputTokens ?? 0) + (ai30d._sum.outputTokens ?? 0),
      },
      billingInvoices,
      auditLogs,
      openErrors,
    };
  }

  async updateFirm(admin: AuthUser, firmId: string, dto: UpdatePlatformFirmDto) {
    const before = await this.findFirm(firmId);
    const data = {
      subscriptionStatus: dto.subscriptionStatus,
      subscriptionPlan: dto.subscriptionPlan,
      maxUsers: dto.maxUsers,
      trialEndAt: dto.trialEndAt ? new Date(dto.trialEndAt) : undefined,
      // null clears the period end (a firm that never lapses).
      currentPeriodEnd: dto.currentPeriodEnd === undefined ? undefined : dto.currentPeriodEnd && new Date(dto.currentPeriodEnd),
    };
    const [firm] = await this.prisma.$transaction([
      this.prisma.firm.update({ where: { id: firmId }, data }),
      this.prisma.auditLog.create({
        data: {
          firmId,
          action: 'PLATFORM_FIRM_UPDATED',
          metadata: {
            by: admin.email,
            from: {
              subscriptionStatus: before.subscriptionStatus,
              subscriptionPlan: before.subscriptionPlan,
              maxUsers: before.maxUsers,
              trialEndAt: before.trialEndAt.toISOString(),
              currentPeriodEnd: before.currentPeriodEnd?.toISOString() ?? null,
            },
            to: JSON.parse(JSON.stringify(dto)),
          },
        },
      }),
    ]);
    return firm;
  }

  /** `stripeBilling` lets deleteFirm ask Stripe before taking the row lock, not while holding it. */
  async firmDeletionPreview(firmId: string, db: Prisma.TransactionClient = this.prisma, stripeBilling?: boolean) {
    const row = await db.firm.findUnique({
      where: { id: firmId },
      select: {
        id: true,
        name: true,
        slug: true,
        stripeSubscriptionId: true,
        _count: { select: { members: true, cases: true, clients: true, invoices: true, receipts: true, clientMoneyEntries: true } },
      },
    });
    if (!row) throw new NotFoundException('ไม่พบสำนักงาน');

    const { stripeSubscriptionId, _count: { receipts, clientMoneyEntries, ...counts }, ...firm } = row;
    const blockers: FirmDeletionBlocker[] = [];
    if (stripeSubscriptionId && (stripeBilling ?? await this.stripeStillBilling(stripeSubscriptionId))) {
      blockers.push({ code: 'STRIPE_SUBSCRIPTION' });
    }
    if (receipts > 0) blockers.push({ code: 'HAS_RECEIPTS', count: receipts });
    // Records of money held for clients must outlive the account, receipt or not.
    if (clientMoneyEntries > 0) blockers.push({ code: 'HAS_CLIENT_MONEY', count: clientMoneyEntries });

    const documents = await db.document.count({ where: { case: { firmId } } });
    return { firm, counts: { ...counts, documents }, blockers };
  }

  async deleteFirm(admin: AuthUser, firmId: string, dto: DeletePlatformFirmDto) {
    const billing = await this.prisma.firm.findUnique({ where: { id: firmId }, select: { stripeSubscriptionId: true } });
    const stripeBilling = billing?.stripeSubscriptionId ? await this.stripeStillBilling(billing.stripeSubscriptionId) : false;
    const { firm, counts, objects } = await this.prisma.$transaction(async (tx) => {
      // Serialize with subscription updates and new foreign keys to this firm.
      await tx.$queryRaw`SELECT "id" FROM "Firm" WHERE "id" = ${firmId} FOR UPDATE`;
      const { firm, counts, blockers } = await this.firmDeletionPreview(firmId, tx, stripeBilling);
      if (dto.confirmSlug !== firm.slug) throw new BadRequestException('พิมพ์ slug ไม่ตรง');
      if (blockers.length) throw new ConflictException({ message: 'ไม่สามารถลบสำนักงานได้', blockers });

      const objects = await tx.storedObject.findMany({ where: { firmId }, select: { key: true } });
      await tx.firm.delete({ where: { id: firmId } });
      return { firm, counts, objects };
    });

    let filesDeleted = 0;
    let filesFailed = 0;
    for (const { key } of objects) {
      try {
        await this.storage.delete(key);
        filesDeleted++;
      } catch {
        filesFailed++;
      }
    }

    this.logger.warn({ action: 'PLATFORM_FIRM_DELETED', by: admin.email, firm, counts, filesDeleted, filesFailed });
    return { deleted: true as const, filesDeleted, filesFailed };
  }

  async userDeletionPreview(admin: AuthUser, userId: string, db: Prisma.TransactionClient = this.prisma) {
    const row = await db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        firmMembers: {
          select: {
            firmId: true,
            role: true,
            firm: {
              select: {
                name: true,
                slug: true,
                members: { where: { role: 'OWNER', userId: { not: userId } }, take: 1, select: { id: true } },
              },
            },
          },
        },
        _count: { select: USER_WORK_RELATION_COUNTS },
      },
    });
    if (!row) throw new NotFoundException('ไม่พบผู้ใช้');

    const { firmMembers, _count, ...user } = row;
    const workRecords = Object.values(_count).reduce((total, count) => total + count, 0);
    const mode: UserDeletionMode = workRecords === 0 ? 'DELETE' : 'ANONYMIZE';
    const memberships = firmMembers.map(({ firmId, firm, role }) => ({ firmId, firmName: firm.name, firmSlug: firm.slug, role }));
    const ownerlessFirms = firmMembers
      .filter(({ role, firm }) => role === 'OWNER' && firm.members.length === 0)
      .map(({ firmId, firm }) => ({ firmId, firmName: firm.name }));
    const blockers: UserDeletionBlocker[] = [];
    if (userId === admin.id) blockers.push({ code: 'SELF' });
    if (platformAdminEmails().has(user.email.toLowerCase())) blockers.push({ code: 'PLATFORM_ADMIN' });

    return { user, memberships, mode, workRecords, ownerlessFirms, blockers };
  }

  async deleteUser(admin: AuthUser, userId: string, dto: DeletePlatformUserDto) {
    let hardDeleteAttempted = false;
    const remove = (forceAnonymize: boolean) => this.prisma.$transaction(async (tx) => {
      // Wait for in-flight references and prevent new ones between counting and deleting.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      const preview = await this.userDeletionPreview(admin, userId, tx);
      if (dto.confirmEmail.trim().toLowerCase() !== preview.user.email.toLowerCase()) {
        throw new BadRequestException('พิมพ์อีเมลไม่ตรง');
      }
      if (preview.blockers.length) {
        throw new ForbiddenException({ message: 'ไม่สามารถลบผู้ใช้นี้ได้', blockers: preview.blockers });
      }

      const mode = forceAnonymize ? 'ANONYMIZE' : preview.mode;
      if (preview.memberships.length) {
        await tx.auditLog.createMany({
          data: preview.memberships.map(({ firmId }) => ({
            firmId,
            action: 'PLATFORM_USER_DELETED',
            userId: null,
            metadata: { by: admin.email, mode, userId },
          })),
        });
      }
      // Invitation.email is plain text, not a User FK, so neither path would scrub it.
      await tx.invitation.deleteMany({ where: { email: { equals: preview.user.email, mode: 'insensitive' } } });
      if (mode === 'DELETE') {
        hardDeleteAttempted = true;
        await tx.user.delete({ where: { id: userId } });
        return { mode: 'DELETED' as const };
      }

      await this.anonymizeUser(tx, userId);
      return { mode: 'ANONYMIZED' as const };
    });

    try {
      return await remove(false);
    } catch (error) {
      if (!hardDeleteAttempted || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2003') throw error;
      // The failed transaction rolled back its audit rows. Record the fallback in a fresh one.
      return remove(true);
    }
  }

  private async anonymizeUser(tx: Prisma.TransactionClient, userId: string) {
    const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
    await tx.user.update({
      where: { id: userId },
      data: {
        email: `deleted-${userId}@deleted.invalid`,
        firstName: 'ผู้ใช้ที่ถูกลบ',
        lastName: '',
        passwordHash,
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
    // Same wipe as an Outlook disconnect (tokens gone, row kept for the threads that point at it),
    // plus the address, which is usually the person's own email. The Graph subscription expires on its own.
    const mailboxes = await tx.mailboxConnection.findMany({
      where: { OR: [{ userId }, { connectedByUserId: userId }] },
      select: { id: true },
    });
    for (const { id } of mailboxes) {
      await tx.mailboxConnection.update({
        where: { id },
        data: {
          status: MailboxConnectionStatus.REVOKED, mailboxAddress: `deleted-${id}@deleted.invalid`,
          accessTokenEnc: '', refreshTokenEnc: '', graphSubscriptionId: null, subscriptionExpiresAt: null,
          deltaLink: null, sentDeltaLink: null, calendarDeltaLink: null, calendarDeltaStartedAt: null,
        },
      });
    }
    await tx.outlookCalendarItem.deleteMany({ where: { connectionId: { in: mailboxes.map(({ id }) => id) } } });
    await tx.notification.deleteMany({ where: { userId } });
    await tx.userNotificationPreference.deleteMany({ where: { userId } });
    await tx.dailyDigestLog.deleteMany({ where: { userId } });
    await tx.lawyerLicenseReminderLog.deleteMany({ where: { userId } });
    await tx.firmMember.deleteMany({ where: { userId } });
    await tx.session.deleteMany({ where: { userId } });
    await tx.mfaCode.deleteMany({ where: { userId } });
    await tx.passwordResetToken.deleteMany({ where: { userId } });
    await tx.deviceToken.deleteMany({ where: { userId } });
    await tx.mcpConnection.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private async findFirm(id: string) {
    const firm = await this.prisma.firm.findUnique({ where: { id } });
    if (!firm) throw new NotFoundException('ไม่พบสำนักงาน');
    return firm;
  }
}
