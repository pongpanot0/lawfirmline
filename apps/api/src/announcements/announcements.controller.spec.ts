import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA, HTTP_CODE_METADATA, INTERCEPTORS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ANNOUNCEMENT_IMAGE_MAX_BYTES, FirmRole } from '@lawfirm/shared';
import { Readable, Writable } from 'stream';
import { ALLOW_EXTERNAL_KEY } from '../common/decorators/allow-external.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../common/guards/platform-admin.guard';
import { SKIP_SUBSCRIPTION_KEY } from '../saas/decorators/saas.decorators';
import { AnnouncementsController, PlatformAnnouncementsController } from './announcements.controller';
import { AnnouncementDto } from './dto/announcement.dto';

describe('announcement controllers', () => {
  const member = AnnouncementsController.prototype;
  const platform = PlatformAnnouncementsController.prototype;

  it('requires staff JWT on next and seen, leaving image public', () => {
    expect(Reflect.getMetadata(PATH_METADATA, AnnouncementsController)).toBe('announcements');
    expect(Reflect.getMetadata(SKIP_SUBSCRIPTION_KEY, AnnouncementsController)).toBe(true);
    expect(Reflect.getMetadata(ALLOW_EXTERNAL_KEY, AnnouncementsController)).toBeUndefined();
    expect(Reflect.getMetadata(GUARDS_METADATA, AnnouncementsController)).toBeUndefined();
    for (const route of [member.next, member.markSeen]) {
      expect(Reflect.getMetadata(GUARDS_METADATA, route)).toEqual([JwtAuthGuard]);
      expect(Reflect.getMetadata(ALLOW_EXTERNAL_KEY, route)).toBeUndefined();
    }
    expect(Reflect.getMetadata(PATH_METADATA, member.next)).toBe('next');
    expect(Reflect.getMetadata(PATH_METADATA, member.markSeen)).toBe(':id/seen');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, member.markSeen)).toBe(204);
    expect(Reflect.getMetadata(PATH_METADATA, member.image)).toBe(':id/image');
    expect(Reflect.getMetadata(GUARDS_METADATA, member.image)).toBeUndefined();
  });

  it('restricts admin routes to platform admins even when subscription checks are skipped', () => {
    expect(Reflect.getMetadata(PATH_METADATA, PlatformAnnouncementsController)).toBe('platform/announcements');
    expect(Reflect.getMetadata(GUARDS_METADATA, PlatformAnnouncementsController)).toEqual([JwtAuthGuard, PlatformAdminGuard]);
    expect(Reflect.getMetadata(SKIP_SUBSCRIPTION_KEY, PlatformAnnouncementsController)).toBe(true);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, platform.remove)).toBe(204);
    expect(Reflect.getMetadata(PATH_METADATA, platform.uploadImage)).toBe(':id/image');
    expect(Reflect.getMetadata(PATH_METADATA, platform.removeImage)).toBe(':id/image');
  });

  it('streams a public safe inline image and destroys a failed response', async () => {
    const stream = new Readable({ read() {} });
    const service = { image: jest.fn().mockResolvedValue({ imagePath: 'key', imageMime: 'text/html' }) };
    const storage = { openDownloadStream: jest.fn().mockResolvedValue(stream) };
    const response = Object.assign(new Writable({ write(_chunk, _encoding, done) { done(); } }), { setHeader: jest.fn() });
    const destroy = jest.spyOn(response, 'destroy').mockReturnValue(response);
    await new AnnouncementsController(service as any, storage as any).image('a', response as any);
    expect(storage.openDownloadStream).toHaveBeenCalledWith('key');
    expect(response.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(response.setHeader).toHaveBeenCalledWith('Content-Type', 'application/octet-stream');
    expect(response.setHeader).toHaveBeenCalledWith('Content-Disposition', 'inline');
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=86400');
    const error = new Error('read');
    stream.emit('error', error);
    expect(destroy).toHaveBeenCalledWith(error);
  });

  it('accepts one image up to the exact byte limit and returns 400 above it', async () => {
    const [Interceptor] = Reflect.getMetadata(INTERCEPTORS_METADATA, platform.uploadImage);
    function upload(size: number, count = 1) {
      const part = '--test\r\nContent-Disposition: form-data; name="image"; filename="image.png"\r\nContent-Type: image/png\r\n\r\n' + 'a'.repeat(size) + '\r\n';
      const body = Buffer.from(part.repeat(count) + '--test--\r\n');
      const req = Object.assign(Readable.from([body]), {
        headers: { 'content-type': 'multipart/form-data; boundary=test', 'content-length': String(body.length) },
      });
      const context = { switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({}) }) };
      return new Interceptor().intercept(context, { handle: () => 'ok' });
    }
    await expect(upload(ANNOUNCEMENT_IMAGE_MAX_BYTES)).resolves.toBe('ok');
    await expect(upload(ANNOUNCEMENT_IMAGE_MAX_BYTES + 1)).rejects.toMatchObject({
      status: 400, message: 'ใช้ได้เฉพาะ PNG, JPG หรือ WebP ไม่เกิน 2 MB',
    });
    await expect(upload(10, 2)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('announcement request body', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true });
  const body = {
    title: '', body: '', showWeb: true, showMobile: false, webPath: '//invalid', mobilePath: null,
    minMobileVersion: null, roles: [FirmRole.EXTERNAL], startsOn: 'invalid', endsOn: '', publish: true,
  };
  const transform = (data: unknown) => pipe.transform(data, { type: 'body', metatype: AnnouncementDto });

  it('leaves content errors to the shared validator', async () => {
    await expect(transform(body)).resolves.toEqual(body);
  });

  it.each([
    { showWeb: 'true' }, { publish: 1 }, { body: null }, { title: undefined }, { roles: 'OWNER' },
    { roles: [1] }, { startsOn: 1 }, { mobilePath: {} }, { createdById: 'other' },
  ])('rejects invalid types or extra fields %p', async (change) => {
    await expect(transform({ ...body, ...change })).rejects.toBeInstanceOf(BadRequestException);
  });
});
