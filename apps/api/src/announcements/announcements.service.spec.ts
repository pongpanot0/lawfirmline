import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  ANNOUNCEMENT_IMAGE_MAX_BYTES, AnnouncementInput, AuthUser, FirmRole, validateAnnouncement,
} from '@lawfirm/shared';
import { Prisma } from '../generated/prisma';
import { AnnouncementsService } from './announcements.service';

const missingRow = new Prisma.PrismaClientKnownRequestError('Missing row', { code: 'P2025', clientVersion: 'test' });
const now = new Date('2026-12-25T17:00:00.000Z');
const user = { id: 'staff', firmRole: FirmRole.LAWYER } as AuthUser;
const input: AnnouncementInput = {
  title: 'นำเข้าคดี', body: 'นำเข้าจาก Excel', showWeb: true, showMobile: true,
  webPath: '/cases/import', mobilePath: '/cases', minMobileVersion: '1.2.3',
  roles: [], startsOn: '2026-12-26', endsOn: '2026-12-26', publish: true,
};
const row = {
  id: 'a', title: input.title, body: input.body, showWeb: true, showMobile: true,
  webPath: input.webPath, mobilePath: input.mobilePath, minMobileVersion: '1.2.3', roles: [],
  startsOn: new Date(input.startsOn), endsOn: new Date(input.endsOn), publishedAt: new Date('2026-12-20'),
  createdById: 'admin', createdAt: new Date('2026-12-19'), updatedAt: now, imagePath: 'old', imageMime: 'image/png',
};
const png = Buffer.from('89504e470d0a1a0a', 'hex');
function file(buffer: Buffer) {
  return { buffer, size: buffer.length, mimetype: 'image/png', originalname: 'file.png' } as Express.Multer.File;
}

function setup() {
  const db = {
    user: { findUnique: jest.fn().mockResolvedValue({ createdAt: new Date(now.getTime() - 1) }) },
    announcement: {
      findMany: jest.fn().mockResolvedValue([row]), findUnique: jest.fn().mockResolvedValue(row),
      create: jest.fn().mockImplementation(async ({ data }) => ({ ...row, ...data, imagePath: null })),
      update: jest.fn().mockImplementation(async ({ data }) => ({ ...row, ...data })),
      delete: jest.fn().mockResolvedValue(row),
    },
    announcementSeen: { findFirst: jest.fn().mockResolvedValue(null), createMany: jest.fn() },
  };
  const storage = { put: jest.fn().mockResolvedValue('new'), delete: jest.fn() };
  const service = new AnnouncementsService(db as any, storage as any);
  return { service, db, storage };
}

beforeEach(() => { jest.useFakeTimers().setSystemTime(now); });
afterEach(() => { jest.useRealTimers(); });

describe('next announcement', () => {
  it('refuses unknown platforms', async () => {
    await expect(setup().service.next(user, 'desktop')).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([undefined, FirmRole.EXTERNAL])('returns null for role %p', async (firmRole) => {
    const { service } = setup();
    await expect(service.next({ ...user, firmRole } as AuthUser, 'web')).resolves.toEqual({ announcement: null });
  });

  it('uses inclusive Bangkok date columns and ascending tie breakers', async () => {
    const { service, db } = setup();
    await expect(service.next(user, 'web')).resolves.toEqual({
      announcement: { id: 'a', title: input.title, body: input.body, path: input.webPath, imageUrl: '/announcements/a/image?v=' + now.getTime() },
    });
    expect(db.announcement.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ startsOn: { lte: row.startsOn }, endsOn: { gte: row.endsOn } }),
      orderBy: [{ startsOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    }));
  });

  it('does not start before midnight in Bangkok', async () => {
    const { service, db } = setup();
    jest.setSystemTime(now.getTime() - 1);
    await service.next(user, 'web');
    expect(db.announcement.findMany.mock.calls[0][0].where.startsOn).toEqual({ lte: new Date('2026-12-25') });
  });

  it('keeps the entire end day, then excludes it at the next midnight', async () => {
    const { service, db } = setup();
    jest.setSystemTime(new Date('2026-12-26T16:59:59.999Z'));
    await service.next(user, 'web');
    expect(db.announcement.findMany.mock.calls[0][0].where.endsOn).toEqual({ gte: row.endsOn });
    jest.setSystemTime(new Date('2026-12-26T17:00:00Z'));
    await service.next(user, 'web');
    expect(db.announcement.findMany.mock.calls[1][0].where.endsOn).toEqual({ gte: new Date('2026-12-27') });
  });

  it('excludes drafts in the candidate query', async () => {
    const { service, db } = setup();
    await service.next(user, 'web');
    expect(db.announcement.findMany.mock.calls[0][0].where.publishedAt).toEqual({ not: null });
  });

  it('excludes anything previously seen by this user, across platforms', async () => {
    const { service, db } = setup();
    await service.next(user, 'ios', '1.2.3');
    expect(db.announcement.findMany.mock.calls[0][0].where.seenBy).toEqual({ none: { userId: user.id } });
  });

  it('stops after any impression in the half-open Bangkok day', async () => {
    const { service, db } = setup();
    db.announcementSeen.findFirst.mockResolvedValue({ announcementId: 'other' });
    await expect(service.next(user, 'android', '2')).resolves.toEqual({ announcement: null });
    expect(db.announcementSeen.findFirst.mock.calls[0][0].where).toEqual({
      userId: user.id, seenAt: { gte: now, lt: new Date('2026-12-26T17:00:00Z') },
    });
    expect(db.announcement.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['web', { showWeb: false }], ['web', { webPath: null }], ['ios', { showMobile: false }],
    ['android', { mobilePath: null }], ['web', { roles: [FirmRole.OWNER] }],
  ] as const)('skips %s when %p', async (platform, change) => {
    const { service, db } = setup();
    db.announcement.findMany.mockResolvedValue([{ ...row, ...change }]);
    await expect(service.next(user, platform, '2')).resolves.toEqual({ announcement: null });
  });

  it('excludes an account created exactly at Bangkok midnight on the start day', async () => {
    const { service, db } = setup();
    db.user.findUnique.mockResolvedValue({ createdAt: now });
    await expect(service.next(user, 'web')).resolves.toEqual({ announcement: null });
  });

  it.each(['ios', 'android'])('applies minimum version on %s and moves on to the next matching role', async (platform) => {
    const { service, db } = setup();
    for (const version of [undefined, 'dev', '1.2.2']) {
      await expect(service.next(user, platform, version)).resolves.toEqual({ announcement: null });
    }
    db.announcement.findMany.mockResolvedValue([row, { ...row, id: 'b', minMobileVersion: '1.2', imagePath: null, roles: [user.firmRole] }]);
    await expect(service.next(user, platform, '1.2')).resolves.toMatchObject({
      announcement: { id: 'b', path: input.mobilePath, imageUrl: null },
    });
  });
});

describe('seen', () => {
  it('lets concurrent devices insert once without changing the first timestamp', async () => {
    const { service, db } = setup();
    await Promise.all([service.markSeen(user, 'a'), service.markSeen(user, 'a')]);
    expect(db.announcementSeen.createMany).toHaveBeenCalledTimes(2);
    for (const [args] of db.announcementSeen.createMany.mock.calls) {
      expect(args).toEqual({ data: [{ announcementId: 'a', userId: user.id }], skipDuplicates: true });
    }
  });

  it('accepts delayed delivery after expiry regardless of platform or the daily limit', async () => {
    const { service, db } = setup();
    jest.setSystemTime(new Date('2026-12-26T17:00:00Z'));
    db.announcement.findUnique.mockResolvedValue({ ...row, showMobile: false, showWeb: false });
    db.announcementSeen.findFirst.mockResolvedValue({ announcementId: 'other' });
    await service.markSeen(user, 'a');
    expect(db.announcementSeen.createMany).toHaveBeenCalled();
  });

  it.each([
    ['missing', null], ['draft', { ...row, publishedAt: null }], ['future', { ...row, startsOn: new Date('2026-12-27') }],
    ['wrong role', { ...row, roles: [FirmRole.OWNER] }],
  ])('returns 404 for %s', async (_reason, record) => {
    const { service, db } = setup();
    db.announcement.findUnique.mockResolvedValue(record);
    await expect(service.markSeen(user, 'a')).rejects.toBeInstanceOf(NotFoundException);
    expect(db.announcementSeen.createMany).not.toHaveBeenCalled();
  });

  it.each([undefined, FirmRole.EXTERNAL])('returns 404 for role %p', async (firmRole) => {
    await expect(setup().service.markSeen({ ...user, firmRole } as AuthUser, 'a')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns 404 for a new account', async () => {
    const { service, db } = setup();
    db.user.findUnique.mockResolvedValue({ createdAt: now });
    await expect(service.markSeen(user, 'a')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('platform announcements', () => {
  it('lists the newest 200 with Bangkok status and hides internal fields', async () => {
    const { service, db } = setup();
    const [item] = await service.list();
    expect(db.announcement.findMany).toHaveBeenCalledWith({ take: 200, orderBy: { createdAt: 'desc' } });
    expect(item).toMatchObject({ status: 'LIVE', startsOn: input.startsOn, endsOn: input.endsOn, updatedAt: now.toISOString() });
    for (const field of ['createdById', 'imagePath', 'imageMime', 'publishedAt', 'publish']) expect(item).not.toHaveProperty(field);
  });

  it('returns the shared Thai field errors and the first message without writing', async () => {
    const { service, db } = setup();
    const invalid = { ...input, title: '', webPath: '//evil.example', roles: [FirmRole.EXTERNAL] };
    const errors = validateAnnouncement(invalid);
    const failure = { status: 400, response: { message: errors.title, errors } };
    await expect(service.create('admin', invalid)).rejects.toMatchObject(failure);
    await expect(service.update('a', invalid)).rejects.toMatchObject(failure);
    expect(db.announcement.create).not.toHaveBeenCalled();
    expect(db.announcement.update).not.toHaveBeenCalled();
  });

  it('normalizes a draft and records the operator', async () => {
    const { service, db } = setup();
    await expect(service.create('admin', {
      ...input, title: ' title ', body: ' body ', roles: [user.firmRole, user.firmRole], webPath: ' /web ',
      mobilePath: ' ', minMobileVersion: ' ', publish: false,
    })).resolves.toMatchObject({
      title: 'title', body: 'body', roles: [user.firmRole], webPath: '/web', mobilePath: null,
      minMobileVersion: null, imageUrl: null, status: 'DRAFT',
    });
    expect(db.announcement.create.mock.calls[0][0].data).toMatchObject({ createdById: 'admin', publishedAt: null });
  });

  it('publishes, preserves the original publication time on edit and unpublishes', async () => {
    const { service, db } = setup();
    db.announcement.findUnique.mockResolvedValueOnce({ ...row, publishedAt: null });
    await service.update('a', input);
    await service.update('a', input);
    await expect(service.update('a', { ...input, publish: false })).resolves.toMatchObject({ status: 'DRAFT' });
    expect(db.announcement.update.mock.calls.map(([args]) => args.data.publishedAt)).toEqual([now, row.publishedAt, null]);
  });

  it('deletes the row first and survives storage failure', async () => {
    const { service, db, storage } = setup();
    storage.delete.mockRejectedValue(new Error('storage'));
    await service.remove('a');
    expect(db.announcement.delete.mock.invocationCallOrder[0]).toBeLessThan(storage.delete.mock.invocationCallOrder[0]);
    expect(storage.delete).toHaveBeenCalledWith('old');
  });

  it('returns 404 if deletion races with another admin and never deletes an unconfirmed image', async () => {
    const { service, db, storage } = setup();
    db.announcement.delete.mockRejectedValue(missingRow);
    await expect(service.remove('a')).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('returns 404 for unknown ids', async () => {
    const { service, db } = setup();
    db.announcement.findUnique.mockResolvedValue(null);
    db.announcement.delete.mockRejectedValue(missingRow);
    await expect(service.remove('missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.update('missing', input)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.uploadImage('missing', file(png))).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('announcement images', () => {
  it.each([
    [png, 'image/png', 'png'], [Buffer.from('ffd8ff', 'hex'), 'image/jpeg', 'jpg'],
    [Buffer.from('RIFF1234WEBP'), 'image/webp', 'webp'],
  ] as const)('uses signature %p and cleans the old object after replacement', async (buffer, mime, ext) => {
    const { service, db, storage } = setup();
    storage.delete.mockRejectedValue(new Error('storage'));
    await expect(service.uploadImage('a', file(buffer))).resolves.toMatchObject({ imageUrl: expect.any(String) });
    expect(storage.put).toHaveBeenCalledWith(expect.stringMatching(new RegExp('^announcements/a/[a-f0-9-]{36}[.]' + ext + '$')), buffer, mime);
    expect(db.announcement.update.mock.calls[0][0].data).toEqual({ imagePath: 'new', imageMime: mime });
    expect(db.announcement.update.mock.invocationCallOrder[0]).toBeLessThan(storage.delete.mock.invocationCallOrder[0]);
    expect(storage.delete).toHaveBeenCalledWith('old');
  });

  it.each(['<svg/>', '<html>', 'RIFF1234WAVE', 'PNG'])('rejects %s disguised as PNG', async (content) => {
    const { service, storage } = setup();
    await expect(service.uploadImage('a', file(Buffer.from(content)))).rejects.toMatchObject({
      status: 400, message: 'ใช้ได้เฉพาะ PNG, JPG หรือ WebP ไม่เกิน 2 MB',
    });
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('refuses missing and oversized files', async () => {
    const { service } = setup();
    await expect(service.uploadImage('a')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.uploadImage('a', { ...file(png), size: ANNOUNCEMENT_IMAGE_MAX_BYTES + 1 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('cleans only the new file on a failed write and preserves the original failure', async () => {
    const { service, db, storage } = setup();
    db.announcement.update.mockRejectedValue(new Error('database'));
    storage.delete.mockRejectedValue(new Error('storage'));
    await expect(service.uploadImage('a', file(png))).rejects.toThrow('database');
    expect(storage.delete.mock.calls).toEqual([['new']]);
  });

  it('preserves a competing image replacement and cleans up the losing upload', async () => {
    const { service, db, storage } = setup();
    db.announcement.update.mockRejectedValue(missingRow);
    await expect(service.uploadImage('a', file(png))).rejects.toBeInstanceOf(ConflictException);
    expect(db.announcement.update.mock.calls[0][0].where).toEqual({ id: 'a', imagePath: 'old' });
    expect(storage.delete.mock.calls).toEqual([['new']]);
  });

  it('keeps the current image if clearing the DB columns fails', async () => {
    const { service, db, storage } = setup();
    db.announcement.update.mockRejectedValue(new Error('database'));
    await expect(service.removeImage('a')).rejects.toThrow('database');
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('clears both columns before deleting the file', async () => {
    const { service, db, storage } = setup();
    await expect(service.removeImage('a')).resolves.toMatchObject({ imageUrl: null });
    expect(db.announcement.update.mock.calls[0][0].data).toEqual({ imagePath: null, imageMime: null });
    expect(db.announcement.update.mock.invocationCallOrder[0]).toBeLessThan(storage.delete.mock.invocationCallOrder[0]);
    expect(storage.delete).toHaveBeenCalledWith('old');
  });

  it('serves draft images and returns 404 when absent', async () => {
    const { service, db } = setup();
    db.announcement.findUnique.mockResolvedValueOnce({ ...row, publishedAt: null }).mockResolvedValueOnce({ ...row, imagePath: null });
    await expect(service.image('a')).resolves.toMatchObject({ imagePath: 'old' });
    await expect(service.image('a')).rejects.toBeInstanceOf(NotFoundException);
  });
});
