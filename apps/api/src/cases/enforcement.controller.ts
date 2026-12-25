import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthUser } from '@lawfirm/shared';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CaseAccessGuard } from '../common/guards/case-access.guard';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import {
  CreateEnforcementAssetDto, CreateEnforcementRecoveryDto, UpdateEnforcementAssetDto, UpdateEnforcementDto,
  VoidEnforcementRecoveryDto,
} from './dto/enforcement.dto';
import { EnforcementService } from './enforcement.service';

@Controller('cases/:caseId/enforcement')
@UseGuards(JwtAuthGuard, CaseAccessGuard)
export class EnforcementController {
  constructor(private readonly enforcement: EnforcementService) {}

  @Get()
  view(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string) {
    return this.enforcement.view(user, caseId);
  }

  @Patch()
  update(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string, @Body() dto: UpdateEnforcementDto) {
    return this.enforcement.update(user, caseId, dto);
  }

  @Post('assets')
  createAsset(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string, @Body() dto: CreateEnforcementAssetDto) {
    return this.enforcement.createAsset(user, caseId, dto);
  }

  @Patch('assets/:id')
  updateAsset(
    @CurrentUser() user: AuthUser, @Param('caseId') caseId: string,
    @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEnforcementAssetDto,
  ) {
    return this.enforcement.updateAsset(user, caseId, id, dto);
  }

  @Delete('assets/:id')
  deleteAsset(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.enforcement.deleteAsset(user, caseId, id);
  }

  @Post('recoveries')
  createRecovery(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string, @Body() dto: CreateEnforcementRecoveryDto) {
    return this.enforcement.createRecovery(user, caseId, dto);
  }

  @Post('recoveries/:id/void')
  voidRecovery(
    @CurrentUser() user: AuthUser, @Param('caseId') caseId: string,
    @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidEnforcementRecoveryDto,
  ) {
    return this.enforcement.voidRecovery(user, caseId, id, dto.reason);
  }
}
