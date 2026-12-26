import {
  BadRequestException, Body, CallHandler, Controller, Delete, ExecutionContext, Get, HttpCode, Logger, Param,
  Patch, PayloadTooLargeException, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ANNOUNCEMENT_IMAGE_MAX_BYTES, type AuthUser } from '@lawfirm/shared';
import type { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../common/guards/platform-admin.guard';
import { FileStorageService } from '../common/services/file-storage.service';
import { safeMimeType } from '../common/utils/safe-mime-type';
import { SkipSubscription } from '../saas/decorators/saas.decorators';
import { AnnouncementsService, IMAGE_ERROR } from './announcements.service';
import { AnnouncementDto } from './dto/announcement.dto';

// Map multipart errors to the same 400 response as the image signature check.
class AnnouncementImageInterceptor extends FileInterceptor('image', {
  limits: { fileSize: ANNOUNCEMENT_IMAGE_MAX_BYTES, files: 1 },
}) {
  async intercept(context: ExecutionContext, next: CallHandler) {
    try {
      return await super.intercept(context, next);
    } catch (error) {
      if (error instanceof PayloadTooLargeException || error instanceof BadRequestException) {
        throw new BadRequestException(IMAGE_ERROR);
      }
      throw error;
    }
  }
}

@Controller('announcements')
@SkipSubscription()
export class AnnouncementsController {
  private readonly logger = new Logger(AnnouncementsController.name);
  constructor(private announcements: AnnouncementsService, private storage: FileStorageService) {}

  @Get('next')
  @UseGuards(JwtAuthGuard)
  next(@CurrentUser() user: AuthUser, @Query('platform') platform: string, @Query('appVersion') appVersion?: string) {
    return this.announcements.next(user, platform, appVersion);
  }

  @Post(':id/seen')
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  markSeen(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.announcements.markSeen(user, id);
  }

  @Get(':id/image')
  async image(@Param('id') id: string, @Res() res: Response) {
    const file = await this.announcements.image(id);
    const stream = await this.storage.openDownloadStream(file.imagePath);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', safeMimeType(file.imageMime ?? 'application/octet-stream'));
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    stream.on('error', (error: Error) => {
      this.logger.warn(`Announcement image stream failed: ${error.message}`);
      res.destroy(error);
    });
    stream.pipe(res);
  }
}

@Controller('platform/announcements')
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@SkipSubscription()
export class PlatformAnnouncementsController {
  constructor(private announcements: AnnouncementsService) {}

  @Get()
  list() { return this.announcements.list(); }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() input: AnnouncementDto) {
    return this.announcements.create(user.id, input);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() input: AnnouncementDto) {
    return this.announcements.update(id, input);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string) { return this.announcements.remove(id); }

  @Post(':id/image')
  @UseInterceptors(AnnouncementImageInterceptor)
  uploadImage(@Param('id') id: string, @UploadedFile() image?: Express.Multer.File) {
    return this.announcements.uploadImage(id, image);
  }

  @Delete(':id/image')
  removeImage(@Param('id') id: string) { return this.announcements.removeImage(id); }
}
