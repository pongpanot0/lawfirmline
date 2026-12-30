import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AdminAnnouncement, ANNOUNCEMENT_IMAGE_MAX_BYTES, AnnouncementInput, AnnouncementPlatform, announcementStatus,
  AuthUser, FirmRole, meetsMinVersion, NextAnnouncementResponse, validateAnnouncement,
} from '@lawfirm/shared';
import { randomUUID } from 'node:crypto';
import { FileStorageService } from '../common/services/file-storage.service';
import { bangkokDateOnly, bangkokDayEnd, bangkokDayKey, bangkokDayStart } from '../common/utils/bangkok-time';
import { Announcement, Prisma } from '../generated/prisma';
import { PrismaService } from '../prisma/prisma.module';

export const IMAGE_ERROR = 'ใช้ได้เฉพาะ PNG, JPG หรือ WebP ไม่เกิน 2 MB';

function handleMissingAnnouncement(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
    throw new NotFoundException('ไม่พบประกาศ');
  }
  throw error;
}

function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return { mime: 'image/png', ext: 'png' };
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return { mime: 'image/jpeg', ext: 'jpg' };
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

function imageUrl(row: Announcement) {
  return row.imagePath ? `/announcements/${row.id}/image?v=${row.updatedAt.getTime()}` : null;
}

function adminView(row: Announcement, today = bangkokDayKey(new Date())): AdminAnnouncement {
  const startsOn = row.startsOn.toISOString().slice(0, 10);
  const endsOn = row.endsOn.toISOString().slice(0, 10);
  return {
    id: row.id, title: row.title, body: row.body, imageUrl: imageUrl(row),
    showWeb: row.showWeb, showMobile: row.showMobile, webPath: row.webPath, mobilePath: row.mobilePath,
    minMobileVersion: row.minMobileVersion, roles: row.roles.map((role) => FirmRole[role]), startsOn, endsOn,
    status: announcementStatus({ published: !!row.publishedAt, startsOn, endsOn }, today),
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  };
}

function announcementData(input: AnnouncementInput, publishedAt: Date | null = null) {
  const normalized = {
    ...input, title: input.title.trim(), body: input.body.trim(),
    webPath: input.webPath?.trim() || null, mobilePath: input.mobilePath?.trim() || null,
    minMobileVersion: input.minMobileVersion?.trim() || null, roles: [...new Set(input.roles)],
  };
  const errors = validateAnnouncement(normalized);
  const [message] = Object.values(errors);
  if (message) throw new BadRequestException({ message, errors });
  const { publish, startsOn, endsOn, ...fields } = normalized;
  return {
    ...fields, startsOn: new Date(startsOn), endsOn: new Date(endsOn),
    publishedAt: publish ? publishedAt ?? new Date() : null,
  };
}

function inAudience(row: Announcement, role: FirmRole, createdAt: Date) {
  // A DATE is represented at UTC midnight. Compare the account against Bangkok midnight instead.
  return createdAt < bangkokDayStart(row.startsOn) && (!row.roles.length || row.roles.includes(role));
}

function destination(row: Announcement, platform: AnnouncementPlatform, appVersion?: string) {
  if (platform === 'web') return row.showWeb && row.webPath;
  return row.showMobile && meetsMinVersion(appVersion, row.minMobileVersion) && row.mobilePath;
}

@Injectable()
export class AnnouncementsService {
  private readonly logger = new Logger(AnnouncementsService.name);

  constructor(private prisma: PrismaService, private storage: FileStorageService) {}

  private account(user: AuthUser) {
    if (!user.firmRole || user.firmRole === FirmRole.EXTERNAL) return null;
    return this.prisma.user.findUnique({ where: { id: user.id }, select: { createdAt: true } });
  }

  async next(user: AuthUser, platform: string, appVersion?: string): Promise<NextAnnouncementResponse> {
    if (platform !== 'web' && platform !== 'ios' && platform !== 'android') {
      throw new BadRequestException('แพลตฟอร์มไม่ถูกต้อง');
    }
    const now = new Date();
    const account = await this.account(user);
    if (!account) return { announcement: null };
    const seenToday = await this.prisma.announcementSeen.findFirst({
      where: { userId: user.id, seenAt: { gte: bangkokDayStart(now), lt: bangkokDayEnd(now) } },
      select: { announcementId: true },
    });
    if (seenToday) return { announcement: null };

    const today = bangkokDateOnly(now);
    const rows = await this.prisma.announcement.findMany({
      where: {
        publishedAt: { not: null }, startsOn: { lte: today }, endsOn: { gte: today },
        seenBy: { none: { userId: user.id } },
      },
      orderBy: [{ startsOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const row of rows) {
      if (!inAudience(row, user.firmRole, account.createdAt)) continue;
      const path = destination(row, platform, appVersion);
      if (path) return { announcement: { id: row.id, title: row.title, body: row.body, path, imageUrl: imageUrl(row) } };
    }
    return { announcement: null };
  }

  async markSeen(user: AuthUser, id: string) {
    const account = await this.account(user);
    const row = await this.requireAnnouncement(id);
    // An impression can arrive after midnight or from another device.
    if (!account || !row.publishedAt || row.startsOn > bangkokDateOnly(new Date()) ||
        !inAudience(row, user.firmRole, account.createdAt)) {
      throw new NotFoundException('ไม่พบประกาศ');
    }
    await this.prisma.announcementSeen.createMany({
      data: [{ announcementId: id, userId: user.id }], skipDuplicates: true,
    });
  }

  async image(id: string) {
    const row = await this.prisma.announcement.findUnique({ where: { id }, select: { imagePath: true, imageMime: true } });
    if (!row?.imagePath) throw new NotFoundException('ไม่พบรูปภาพ');
    return { imagePath: row.imagePath, imageMime: row.imageMime };
  }

  async list(): Promise<AdminAnnouncement[]> {
    const rows = await this.prisma.announcement.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
    const today = bangkokDayKey(new Date());
    return rows.map((row) => adminView(row, today));
  }

  async create(createdById: string, input: AnnouncementInput) {
    const data = { ...announcementData(input), createdById };
    return adminView(await this.prisma.announcement.create({ data }));
  }

  async update(id: string, input: AnnouncementInput) {
    const row = await this.requireAnnouncement(id);
    const data = announcementData(input, row.publishedAt);
    const updated = await this.prisma.announcement.update({ where: { id }, data }).catch(handleMissingAnnouncement);
    return adminView(updated);
  }

  async remove(id: string) {
    const row = await this.prisma.announcement.delete({
      where: { id }, select: { imagePath: true },
    }).catch(handleMissingAnnouncement);
    await this.deleteFile(row.imagePath);
  }

  async uploadImage(id: string, file?: Express.Multer.File) {
    const type = file && imageType(file.buffer);
    if (!file || !type || file.size > ANNOUNCEMENT_IMAGE_MAX_BYTES || file.buffer.length > ANNOUNCEMENT_IMAGE_MAX_BYTES) {
      throw new BadRequestException(IMAGE_ERROR);
    }
    const row = await this.requireAnnouncement(id);
    const key = `announcements/${row.id}/${randomUUID()}.${type.ext}`;
    const imagePath = await this.storage.put(key, file.buffer, type.mime);
    return this.replaceImage(row, imagePath, type.mime);
  }

  async removeImage(id: string) {
    return this.replaceImage(await this.requireAnnouncement(id), null, null);
  }

  private async replaceImage(row: Announcement, imagePath: string | null, imageMime: string | null) {
    let updated: Announcement;
    try {
      // Replace only the image we read, so a competing upload cannot leave an orphaned object.
      updated = await this.prisma.announcement.update({
        where: { id: row.id, imagePath: row.imagePath }, data: { imagePath, imageMime },
      });
    } catch (error) {
      await this.deleteFile(imagePath);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new ConflictException('ประกาศมีการเปลี่ยนแปลง กรุณาโหลดใหม่');
      }
      throw error;
    }
    await this.deleteFile(row.imagePath);
    return adminView(updated);
  }

  private async deleteFile(path: string | null) {
    if (!path) return;
    try {
      await this.storage.delete(path);
    } catch (error) {
      this.logger.warn(`Announcement image cleanup failed: ${String(error)}`);
    }
  }

  private async requireAnnouncement(id: string) {
    const row = await this.prisma.announcement.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('ไม่พบประกาศ');
    return row;
  }
}
