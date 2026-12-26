import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import {
  AuthUser,
  FirmRole,
  SubscriptionPlan,
  SubscriptionStatus,
  TRIAL_DAYS,
  PLAN_CONFIG,
  maskEmail,
} from '@lawfirm/shared';
import { PrismaService } from '../prisma/prisma.module';
import { TenantService } from './tenant.service';
import { RegisterDto } from '../auth/dto/register.dto';
import { CaseTypesService } from '../case-types/case-types.service';
import { DeadlineRulesService } from '../deadlines/deadline-rules.service';
import { EmailService } from '../notifications/email.service';
import { ReferralService } from './referral.service';

@Injectable()
export class SaasAuthService {
  constructor(
    private prisma: PrismaService,
    private tenant: TenantService,
    private caseTypes: CaseTypesService,
    private deadlineRules: DeadlineRulesService,
    private email: EmailService,
    private referrals: ReferralService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthUser> {
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) {
      throw new ConflictException('Email already registered');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const trialEndAt = this.tenant.trialEndDate();
    const slug = await this.tenant.allocateSlug(dto.firmName);

    const user = await this.prisma.$transaction(async (tx) => {
      const firm = await tx.firm.create({
        data: {
          name: dto.firmName,
          slug,
          subscriptionStatus: SubscriptionStatus.TRIAL,
          trialStartAt: new Date(),
          trialEndAt,
          // Trial = Team seats so new firms can try working as a team
          maxUsers: PLAN_CONFIG[SubscriptionPlan.TEAM].maxUsers,
        },
      });

      const createdUser = await tx.user.create({
        data: {
          email: dto.email,
          passwordHash,
          firstName: dto.firstName,
          lastName: dto.lastName,
          role: 'ADMIN',
        },
      });

      await tx.firmMember.create({
        data: {
          firmId: firm.id,
          userId: createdUser.id,
          role: FirmRole.OWNER,
        },
      });

      await tx.pettyCashFund.create({
        data: { firmId: firm.id },
      });

      await this.caseTypes.provisionDefaults(firm.id, tx);
      await this.deadlineRules.provisionDefaults(tx);
      await this.referrals.attach(tx, dto.ref, firm.id);

      await tx.auditLog.create({
        data: {
          firmId: firm.id,
          userId: createdUser.id,
          action: 'FIRM_REGISTERED',
          metadata: { email: maskEmail(dto.email), slug },
        },
      });

      return createdUser;
    });

    const authUser = await this.tenant.buildAuthUser(user.id);
    if (!authUser) throw new BadRequestException('Registration failed');
    return authUser;
  }

  async createPasswordResetToken(email: string): Promise<{ token: string } | null> {
    // Fail uniformly before looking up the account if recovery cannot work.
    if (process.env.NODE_ENV === 'production' && !this.email.isConfigured()) {
      throw new ServiceUnavailableException('Password recovery is temporarily unavailable. Please contact your firm owner.');
    }
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) return null;

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await this.prisma.passwordResetToken.create({
      data: { userId: user.id, token, expiresAt },
    });

    if (this.email.isConfigured()) {
      await this.email.sendPasswordResetEmail(email, `${this.email.getAppUrl()}/reset-password?token=${encodeURIComponent(token)}`);
    }

    return { token };
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.prisma.$transaction(async (tx) => {
      // Claim the token in one statement so two concurrent requests cannot both use it.
      const record = await tx.passwordResetToken.findUnique({ where: { token } });
      const claimed = record && await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (!record || !claimed?.count) throw new BadRequestException('Invalid or expired reset token');
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      // A reset is how someone takes their account back: every existing login ends here.
      await tx.session.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.mcpConnection.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    });
  }
}
