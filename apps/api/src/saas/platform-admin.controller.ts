import { Body, Controller, Delete, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '@lawfirm/shared';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PlatformAdminGuard } from '../common/guards/platform-admin.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { SkipSubscription } from './decorators/saas.decorators';
import { PlatformAdminService } from './platform-admin.service';
import { DeletePlatformFirmDto, DeletePlatformUserDto, UpdatePlatformFirmDto } from './dto/platform-admin.dto';

@Controller('platform')
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
@SkipSubscription()
export class PlatformAdminController {
  constructor(private platform: PlatformAdminService) {}

  @Get('overview')
  overview() {
    return this.platform.overview();
  }

  @Get('firms')
  listFirms(@Query('q') q?: string) {
    return this.platform.listFirms(q);
  }

  @Get('firms/:id')
  firmDetail(@Param('id') id: string) {
    return this.platform.firmDetail(id);
  }

  @Get('firms/:id/members')
  listMembers(@Param('id') id: string) {
    return this.platform.listMembers(id);
  }

  @Patch('firms/:id')
  updateFirm(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdatePlatformFirmDto) {
    return this.platform.updateFirm(user, id, dto);
  }

  @Get('firms/:id/deletion-preview')
  firmDeletionPreview(@Param('id') id: string) {
    return this.platform.firmDeletionPreview(id);
  }

  @Delete('firms/:id')
  deleteFirm(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DeletePlatformFirmDto) {
    return this.platform.deleteFirm(user, id, dto);
  }

  @Get('users/:id/deletion-preview')
  userDeletionPreview(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.platform.userDeletionPreview(user, id);
  }

  @Delete('users/:id')
  deleteUser(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DeletePlatformUserDto) {
    return this.platform.deleteUser(user, id, dto);
  }
}
