import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ActivityType, AuthUser, CaseStage, CaseStatus, ENFORCEMENT_ASSET_KIND_LABELS, EnforcementView, PartyRole,
} from '@lawfirm/shared';
import { syncManagedDeadlineEvent } from '../common/managed-deadline-event';
import { CaseFeedService } from '../common/services/case-feed.service';
import { bangkokDayKey } from '../common/utils/bangkok-time';
import { EnforcementAsset, Prisma } from '../generated/prisma';
import { PrismaService } from '../prisma/prisma.module';
import {
  CreateEnforcementAssetDto, CreateEnforcementRecoveryDto, UpdateEnforcementAssetDto, UpdateEnforcementDto,
} from './dto/enforcement.dto';
import { COURT_LEVEL_ORDER } from './proceeding-mirror';

function calendarDay(value: string, allowFuture = false): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value || value.startsWith('0000')) {
    throw new BadRequestException('ระบุวันที่ให้ถูกต้อง');
  }
  if (!allowFuture && value > bangkokDayKey(new Date())) throw new BadRequestException('วันที่ต้องไม่เกินวันนี้');
  return date;
}

const optionalDay = (value?: string | null) => value == null ? value : calendarDay(value);

/** A follow-up is set for today or later. One already saved may have passed since, and saving it again is fine. */
function followUpDay(value?: string | null, saved?: Date | null) {
  if (value == null) return value;
  const date = calendarDay(value, true);
  if (value < bangkokDayKey(new Date()) && date.getTime() !== saved?.getTime()) {
    throw new BadRequestException('วันติดตามต้องเป็นวันนี้หรือหลังจากนี้');
  }
  return date;
}
const dayKey = (value?: Date | null) => value ? bangkokDayKey(value) : null;
const satang = (amount: Prisma.Decimal) => BigInt(amount.times(100).toFixed(0));

@Injectable()
export class EnforcementService {
  constructor(private readonly prisma: PrismaService, private readonly caseFeed: CaseFeedService) {}

  view(user: AuthUser, caseId: string) {
    return this.read(this.prisma, user, caseId);
  }

  private async read(db: Prisma.TransactionClient, user: AuthUser, caseId: string): Promise<EnforcementView> {
    const row = await db.case.findFirst({
      where: { id: caseId, firmId: user.firmId, deletedAt: null },
      select: {
        stage: true, partyRole: true, enforcement: true,
        proceedings: { select: { courtLevel: true, judgmentAmount: true } },
        enforcementAssets: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        enforcementRecoveries: {
          orderBy: [{ receivedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          include: { createdBy: { select: { firstName: true, lastName: true } } },
        },
      },
    });
    if (!row) throw new NotFoundException('ไม่พบคดี');
    const { enforcement, enforcementAssets: assets, enforcementRecoveries: recoveries } = row;
    const judgment = COURT_LEVEL_ORDER.reduce<Prisma.Decimal | null>((amount, level) =>
      row.proceedings.find(p => p.courtLevel === level)?.judgmentAmount ?? amount, null);
    const recovered = recoveries.reduce((sum, r) => r.voidedAt ? sum : sum + satang(r.amount), 0n);
    const defendant = row.partyRole === PartyRole.DEFENDANT || row.partyRole === PartyRole.RESPONDENT;

    return {
      visible: !!enforcement || assets.length > 0 || recoveries.length > 0 ||
        (!defendant && (row.stage === CaseStage.ENFORCEMENT || judgment !== null)),
      judgmentAmount: judgment === null ? null : Number(judgment),
      recovered: Number(recovered) / 100,
      remaining: judgment === null ? null : Math.max(0, Number(satang(judgment) - recovered)) / 100,
      decreeAt: dayKey(enforcement?.decreeAt),
      writAt: dayKey(enforcement?.writAt),
      officeFiledAt: dayKey(enforcement?.officeFiledAt),
      officeName: enforcement?.officeName ?? null,
      officeFileNo: enforcement?.officeFileNo ?? null,
      nextSearchAt: dayKey(enforcement?.nextSearchAt),
      assets: assets.map(a => ({
        id: a.id, kind: a.kind, description: a.description, status: a.status, note: a.note,
        estimatedValue: a.estimatedValue === null ? null : Number(a.estimatedValue), nextAt: dayKey(a.nextAt),
      })),
      recoveries: recoveries.map(r => ({
        id: r.id, amount: Number(r.amount), receivedAt: bangkokDayKey(r.receivedAt), assetId: r.assetId, note: r.note,
        createdByName: `${r.createdBy.firstName} ${r.createdBy.lastName}`.trim(),
        voidedAt: dayKey(r.voidedAt), voidReason: r.voidReason,
      })),
    };
  }

  private write(
    user: AuthUser, caseId: string, title: string, change: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<EnforcementView> {
    return this.prisma.$transaction(async tx => {
      const [row] = await tx.$queryRaw<{ status: CaseStatus }[]>`
        SELECT "status" FROM "Case"
        WHERE "id" = ${caseId} AND "firmId" = ${user.firmId} AND "deletedAt" IS NULL FOR UPDATE
      `;
      if (!row) throw new NotFoundException('ไม่พบคดี');
      if (row.status === CaseStatus.CLOSED || row.status === CaseStatus.ARCHIVED) {
        throw new BadRequestException('คดีปิดแล้ว');
      }
      await change(tx);
      await this.caseFeed.log({ caseId, userId: user.id, type: ActivityType.NOTE, title }, tx);
      return this.read(tx, user, caseId);
    });
  }

  update(user: AuthUser, caseId: string, dto: UpdateEnforcementDto) {
    return this.write(user, caseId, 'แก้ไขข้อมูลบังคับคดี', async tx => {
      const saved = dto.nextSearchAt ? await tx.enforcement.findUnique({ where: { caseId } }) : null;
      const data = {
        decreeAt: optionalDay(dto.decreeAt), writAt: optionalDay(dto.writAt), officeFiledAt: optionalDay(dto.officeFiledAt),
        officeName: dto.officeName, officeFileNo: dto.officeFileNo, nextSearchAt: followUpDay(dto.nextSearchAt, saved?.nextSearchAt),
        updatedById: user.id,
      };
      const row = await tx.enforcement.upsert({ where: { caseId }, create: { caseId, ...data }, update: data });
      const searchEventId = await syncManagedDeadlineEvent(
        tx, caseId, row.searchEventId, row.nextSearchAt, 'สืบทรัพย์รอบถัดไป',
      );
      if (searchEventId !== row.searchEventId) {
        await tx.enforcement.update({ where: { caseId }, data: { searchEventId } });
      }
    });
  }

  private async syncAsset(tx: Prisma.TransactionClient, asset: EnforcementAsset) {
    const { id, caseId, status, kind, description } = asset;
    const due = status === 'SOLD' || status === 'RELEASED' ? null : asset.nextAt;
    const title = `ติดตามทรัพย์: ${ENFORCEMENT_ASSET_KIND_LABELS[kind]} ${Array.from(description).slice(0, 60).join('')}`;
    const calendarEventId = await syncManagedDeadlineEvent(tx, caseId, asset.calendarEventId, due, title);
    if (calendarEventId !== asset.calendarEventId) {
      await tx.enforcementAsset.update({ where: { id, caseId }, data: { calendarEventId } });
    }
  }

  private async requireAsset(tx: Prisma.TransactionClient, user: AuthUser, caseId: string, id: string) {
    const asset = await tx.enforcementAsset.findFirst({ where: { id, caseId, case: { firmId: user.firmId } } });
    if (!asset) throw new NotFoundException('ไม่พบทรัพย์ในคดีนี้');
    return asset;
  }

  createAsset(user: AuthUser, caseId: string, dto: CreateEnforcementAssetDto) {
    return this.write(user, caseId, 'เพิ่มทรัพย์ที่พบ', async tx => {
      const asset = await tx.enforcementAsset.create({
        data: { ...dto, nextAt: followUpDay(dto.nextAt), caseId, createdById: user.id },
      });
      await this.syncAsset(tx, asset);
    });
  }

  updateAsset(user: AuthUser, caseId: string, id: string, dto: UpdateEnforcementAssetDto) {
    return this.write(user, caseId, 'แก้ไขข้อมูลทรัพย์', async tx => {
      const saved = await this.requireAsset(tx, user, caseId, id);
      const asset = await tx.enforcementAsset.update({
        where: { id, caseId }, data: { ...dto, nextAt: followUpDay(dto.nextAt, saved.nextAt) },
      });
      await this.syncAsset(tx, asset);
    });
  }

  deleteAsset(user: AuthUser, caseId: string, id: string) {
    return this.write(user, caseId, 'ลบทรัพย์ออกจากรายการ', async tx => {
      const asset = await this.requireAsset(tx, user, caseId, id);
      await syncManagedDeadlineEvent(tx, caseId, asset.calendarEventId, null, '');
      // The asset FK uses ON DELETE SET NULL to preserve recovery history.
      await tx.enforcementAsset.delete({ where: { id, caseId } });
    });
  }

  createRecovery(user: AuthUser, caseId: string, dto: CreateEnforcementRecoveryDto) {
    return this.write(user, caseId, 'บันทึกเงินที่ได้คืนจากการบังคับคดี', async tx => {
      if (dto.assetId != null) await this.requireAsset(tx, user, caseId, dto.assetId);
      await tx.enforcementRecovery.create({
        data: { caseId, amount: dto.amount, receivedAt: calendarDay(dto.receivedAt), assetId: dto.assetId,
          note: dto.note, createdById: user.id },
      });
    });
  }

  voidRecovery(user: AuthUser, caseId: string, id: string, reason: string) {
    return this.write(user, caseId, 'ยกเลิกรายการเงินที่ได้คืน', async tx => {
      if (!reason?.trim()) throw new BadRequestException('ระบุเหตุผลที่ยกเลิก');
      const row = await tx.enforcementRecovery.findFirst({
        where: { id, caseId, case: { firmId: user.firmId } }, select: { voidedAt: true },
      });
      if (!row) throw new NotFoundException('ไม่พบรายการเงินที่ได้คืนในคดีนี้');
      if (row.voidedAt) throw new ConflictException('รายการนี้ถูกยกเลิกแล้ว');
      await tx.enforcementRecovery.update({
        where: { id, caseId }, data: { voidedAt: new Date(), voidedById: user.id, voidReason: reason.trim() },
      });
    });
  }
}
