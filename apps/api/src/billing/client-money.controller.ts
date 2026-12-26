import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthUser } from '@lawfirm/shared';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CaseAccessGuard } from '../common/guards/case-access.guard';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RequireCapability, RequirePlanFeature } from '../saas/decorators/saas.decorators';
import { FirmRoleGuard } from '../saas/guards/firm-role.guard';
import { ClientMoneyService } from './client-money.service';
import { CreateClientMoneyEntryDto, VoidClientMoneyEntryDto } from './dto/client-money.dto';

@Controller()
@UseGuards(JwtAuthGuard)
export class ClientMoneyController {
  constructor(private readonly clientMoney: ClientMoneyService) {}

  @Get('billing/client-money/summary')
  @UseGuards(FirmRoleGuard)
  @RequireCapability('manageInvoices')
  summary(@CurrentUser() user: AuthUser) {
    return this.clientMoney.summary(user);
  }

  @Get('cases/:caseId/client-money')
  @UseGuards(CaseAccessGuard)
  view(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string) {
    return this.clientMoney.view(user, caseId);
  }

  @Post('cases/:caseId/client-money')
  @RequirePlanFeature('reporting', { writesOnly: true })
  @UseGuards(CaseAccessGuard, FirmRoleGuard)
  @RequireCapability('manageInvoices')
  create(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string, @Body() dto: CreateClientMoneyEntryDto) {
    return this.clientMoney.create(user, caseId, dto);
  }

  @Post('cases/:caseId/client-money/:id/void')
  @RequirePlanFeature('reporting', { writesOnly: true })
  @UseGuards(CaseAccessGuard, FirmRoleGuard)
  @RequireCapability('manageInvoices')
  void(@CurrentUser() user: AuthUser, @Param('caseId') caseId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidClientMoneyEntryDto) {
    return this.clientMoney.void(user, caseId, id, dto.reason);
  }
}
