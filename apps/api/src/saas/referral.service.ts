import { BadGatewayException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AuthUser, BillingPeriod, planPriceThb, REFERRAL_REWARD_MONTHS, ReferralOverview, ReferralReviewRow, ReferralStatus,
  SubscriptionPlan, SubscriptionStatus,
} from '@lawfirm/shared';
import { randomInt } from 'node:crypto';
import { Prisma } from '../generated/prisma';
import { EmailService } from '../notifications/email.service';
import { PrismaService } from '../prisma/prisma.module';
import { StripeService } from './stripe.service';

/** No 0/O/1/I: people read these codes out loud. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

/** Stored in place of a Stripe credit id when the reward was extra prepaid time. */
const PERIOD_EXTENDED = 'PERIOD_EXTENDED';
/** A reservation this old without a credit id was abandoned mid-way, not in progress. */
const STALE_MS = 5 * 60_000;

type Side = 'referrer' | 'referred';
const FIELDS = {
  referrer: { rewardAt: 'referrerRewardAt', creditId: 'referrerCreditId' },
  referred: { rewardAt: 'referredRewardAt', creditId: 'referredCreditId' },
} as const;

const FIRM_SUMMARY = {
  select: { id: true, name: true, members: { where: { role: 'OWNER' }, take: 1, select: { user: { select: { email: true } } } } },
} satisfies Prisma.FirmDefaultArgs;

@Injectable()
export class ReferralService {
  private readonly logger = new Logger(ReferralService.name);

  constructor(private prisma: PrismaService, private stripe: StripeService, private email: EmailService) {}

  async overview(user: AuthUser): Promise<ReferralOverview> {
    const code = await this.ensureCode(user.firmId);
    const rows = await this.prisma.referral.findMany({
      where: { referrerFirmId: user.firmId },
      include: { referredFirm: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return {
      code,
      url: `${this.email.getAppUrl()}/register?ref=${code}`,
      items: rows.map((row) => ({
        id: row.id, firmName: row.referredFirm.name, status: row.status,
        createdAt: row.createdAt.toISOString(), rewardedAt: row.referrerRewardAt?.toISOString() ?? null,
      })),
    };
  }

  async lookup(code: string): Promise<{ firmName: string }> {
    const firm = await this.prisma.firm.findUnique({ where: { referralCode: code.trim().toUpperCase() }, select: { name: true } });
    if (!firm) throw new NotFoundException('ไม่พบรหัสแนะนำ');
    return { firmName: firm.name };
  }

  /** Called while a firm signs up. An unknown code is ignored: it must never block a signup. */
  async attach(tx: Prisma.TransactionClient, code: string | undefined, referredFirmId: string) {
    if (!code) return;
    const referrer = await tx.firm.findUnique({ where: { referralCode: code }, select: { id: true } });
    if (referrer) await tx.referral.create({ data: { referrerFirmId: referrer.id, referredFirmId } });
  }

  /**
   * Gives everything this firm is owed now that it has paid. Safe to call on every
   * delivery of a paid event; a throw makes Stripe deliver again.
   */
  async settle(firmId: string) {
    // Add-on packs are not BillingInvoice rows, so buying one never counts as a first payment.
    const paid = await this.prisma.billingInvoice.findFirst({ where: { firmId, status: 'PAID', amount: { gt: 0 } }, select: { id: true } });
    if (!paid) return;
    await this.prisma.referral.updateMany({ where: { referredFirmId: firmId, status: 'SIGNED_UP' }, data: { status: 'PAID', paidAt: new Date() } });
    const mine = await this.prisma.referral.findUnique({ where: { referredFirmId: firmId }, select: { id: true } });
    if (mine) await this.grant(mine.id, 'referred');
    const owed = await this.prisma.referral.findMany({
      where: { referrerFirmId: firmId, status: 'APPROVED', referrerRewardAt: null }, select: { id: true }, orderBy: { createdAt: 'asc' },
    });
    for (const { id } of owed) await this.grant(id, 'referrer');
  }

  async reviewList(status?: ReferralStatus): Promise<ReferralReviewRow[]> {
    const rows = await this.prisma.referral.findMany({
      where: status ? { status } : {}, include: { referrerFirm: FIRM_SUMMARY, referredFirm: FIRM_SUMMARY },
      // Work waiting for a decision comes oldest first, so nothing waits beyond the limit unseen.
      orderBy: { createdAt: status === 'PAID' ? 'asc' : 'desc' }, take: 200,
    });
    const side = (firm: (typeof rows)[number]['referrerFirm'], rewardedAt: Date | null) => ({
      firmId: firm.id, firmName: firm.name, ownerEmail: firm.members[0]?.user.email ?? null, rewardedAt: rewardedAt?.toISOString() ?? null,
    });
    return rows.map((row) => ({
      id: row.id, status: row.status, paidAt: row.paidAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(),
      referrer: side(row.referrerFirm, row.referrerRewardAt), referred: side(row.referredFirm, row.referredRewardAt),
      needsCheck: (!!row.referrerRewardAt && !row.referrerCreditId) || (!!row.referredRewardAt && !row.referredCreditId),
    }));
  }

  async review(admin: AuthUser, id: string, status: 'APPROVED' | 'REJECTED') {
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.referral.updateMany({ where: { id, status: 'PAID' }, data: { status, reviewedById: admin.id, reviewedAt: new Date() } });
      if (!changed.count) throw new ConflictException('รายการนี้ตรวจไปแล้ว หรือเพื่อนยังไม่จ่ายเงิน กรุณาโหลดล่าสุด');
      const { referrerFirmId } = await tx.referral.findUniqueOrThrow({ where: { id }, select: { referrerFirmId: true } });
      await tx.auditLog.create({ data: { firmId: referrerFirmId, action: `REFERRAL_${status}`, metadata: { by: admin.email, referralId: id } } });
    });
    if (status === 'APPROVED') await this.grantForAdmin(id, 'referrer');
    return { id, status };
  }

  /** Finishes a reward that stopped half-way. The Stripe lookup in `creditCard` keeps it from paying twice. */
  async recheck(id: string) {
    const row = await this.prisma.referral.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('ไม่พบรายการแนะนำ');
    for (const side of ['referred', 'referrer'] as const) {
      const { rewardAt, creditId } = FIELDS[side];
      await this.prisma.referral.updateMany({
        where: { id, [creditId]: null, [rewardAt]: { lt: new Date(Date.now() - STALE_MS) } }, data: { [rewardAt]: null },
      });
      await this.grantForAdmin(id, side);
    }
    return { id };
  }

  private async grantForAdmin(id: string, side: Side) {
    try {
      await this.grant(id, side);
    } catch (error) {
      this.logger.error(`Referral ${id} ${side} reward failed: ${error instanceof Error ? error.message : error}`);
      throw new BadGatewayException('บันทึกผลตรวจแล้ว แต่เพิ่มเครดิตใน Stripe ไม่สำเร็จ กด "ตรวจซ้ำ" อีกครั้ง');
    }
  }

  /** Does nothing when the reward was already given, is not earned yet, or the firm is not on a paid plan now. */
  private async grant(id: string, side: Side) {
    const { rewardAt } = FIELDS[side];
    const row = await this.prisma.referral.findUnique({ where: { id }, include: { referrerFirm: true, referredFirm: true } });
    if (!row || row[rewardAt]) return;
    if (side === 'referrer' ? row.status !== 'APPROVED' : row.status === 'SIGNED_UP') return;
    const firm = side === 'referrer' ? row.referrerFirm : row.referredFirm;
    if (firm.subscriptionStatus !== SubscriptionStatus.ACTIVE || !firm.subscriptionPlan) return;
    if (firm.stripeSubscriptionId && firm.stripeCustomerId) {
      await this.creditCard(id, side, { ...firm, stripeSubscriptionId: firm.stripeSubscriptionId, stripeCustomerId: firm.stripeCustomerId });
    } else {
      await this.extendPrepaid(id, side, firm.id);
    }
  }

  private async extendPrepaid(id: string, side: Side, firmId: string) {
    const { rewardAt, creditId } = FIELDS[side];
    await this.prisma.$transaction(async (tx) => {
      // Same lock as SubscriptionService.activatePrepaid, so neither overwrites the other's new end date.
      await tx.$queryRaw`SELECT "id" FROM "Firm" WHERE "id" = ${firmId} FOR UPDATE`;
      const firm = await tx.firm.findUniqueOrThrow({ where: { id: firmId } });
      const now = new Date();
      if (firm.subscriptionStatus !== SubscriptionStatus.ACTIVE || firm.stripeSubscriptionId || !firm.currentPeriodEnd || firm.currentPeriodEnd <= now) return;
      const claimed = await tx.referral.updateMany({ where: { id, [rewardAt]: null }, data: { [rewardAt]: now, [creditId]: PERIOD_EXTENDED } });
      if (!claimed.count) return;
      const currentPeriodEnd = new Date(firm.currentPeriodEnd);
      const day = currentPeriodEnd.getUTCDate();
      currentPeriodEnd.setUTCMonth(currentPeriodEnd.getUTCMonth() + REFERRAL_REWARD_MONTHS);
      // 31 December plus two months is the last day of February, not 3 March.
      if (currentPeriodEnd.getUTCDate() !== day) currentPeriodEnd.setUTCDate(0);
      await tx.firm.update({ where: { id: firmId }, data: { currentPeriodEnd, trialReminderSentDays: null } });
      await tx.auditLog.create({ data: { firmId, action: 'REFERRAL_REWARDED', metadata: { referralId: id, side, months: REFERRAL_REWARD_MONTHS, currentPeriodEnd: currentPeriodEnd.toISOString() } } });
    });
  }

  /** Credit rather than a longer period: free time could be moved to a dearer plan without paying. */
  private async creditCard(id: string, side: Side, firm: { id: string; subscriptionPlan: string | null; stripeSubscriptionId: string; stripeCustomerId: string }) {
    const { rewardAt, creditId } = FIELDS[side];
    const current = await this.prisma.subscription.findUnique({ where: { stripeSubscriptionId: firm.stripeSubscriptionId }, select: { billingPeriod: true } });
    const period = current?.billingPeriod === 'YEARLY' ? BillingPeriod.YEARLY : BillingPeriod.MONTHLY;
    const price = planPriceThb(firm.subscriptionPlan as SubscriptionPlan, period);
    const satang = Math.round((price * 100 * REFERRAL_REWARD_MONTHS) / (period === BillingPeriod.YEARLY ? 12 : 1));
    if (satang <= 0) return;

    const reservedAt = new Date();
    const claimed = await this.prisma.referral.updateMany({ where: { id, [rewardAt]: null }, data: { [rewardAt]: reservedAt } });
    if (!claimed.count) return;

    const key = `referral:${id}:${side}`;
    let credit: { id: string } | undefined;
    try {
      const customers = this.stripe.client.customers;
      // Idempotency keys expire. A credit from an attempt whose answer never reached us is still listed here.
      for await (const past of customers.listBalanceTransactions(firm.stripeCustomerId, { limit: 100 })) {
        if (past.metadata?.referral === key) { credit = past; break; }
      }
      credit ??= await customers.createBalanceTransaction(
        firm.stripeCustomerId,
        { amount: -satang, currency: 'thb', description: `แนะนำสำนักงานเพื่อน ใช้ฟรี ${REFERRAL_REWARD_MONTHS} เดือน`, metadata: { referral: key } },
        { idempotencyKey: key },
      );
    } catch (error) {
      await this.prisma.referral.updateMany({ where: { id, [rewardAt]: reservedAt, [creditId]: null }, data: { [rewardAt]: null } });
      throw error;
    }
    await this.prisma.$transaction([
      this.prisma.referral.update({ where: { id }, data: { [creditId]: credit.id } }),
      this.prisma.auditLog.create({ data: { firmId: firm.id, action: 'REFERRAL_REWARDED', metadata: { referralId: id, side, amountThb: satang / 100, stripeCreditId: credit.id } } }),
    ]);
  }

  private async ensureCode(firmId: string): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const firm = await this.prisma.firm.findUniqueOrThrow({ where: { id: firmId }, select: { referralCode: true } });
      if (firm.referralCode) return firm.referralCode;
      try {
        await this.prisma.firm.updateMany({ where: { id: firmId, referralCode: null }, data: { referralCode: newCode() } });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
      }
    }
    throw new ConflictException('สร้างรหัสแนะนำไม่สำเร็จ ลองใหม่อีกครั้ง');
  }
}
