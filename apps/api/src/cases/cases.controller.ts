import { CustomFieldValuesService } from '../custom-fields/custom-field-values.service';
import { SetCustomFieldValuesDto } from '../custom-fields/dto/custom-field-values.dto';
import { AdvanceJourneyDto } from './dto/advance-journey.dto';
import {
  Controller,
  Inject,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CaseNumberLookupService } from './case-number-lookup.service';
import { CasesService } from './cases.service';
import { CreateCaseDto, UpdateCaseDto, CaseQueryDto, UpdateCaseAssignmentsDto } from './dto/case.dto';
import { CreateCaseCommentDto } from './dto/case-comment.dto';
import { CloseCaseDto } from './dto/close-case.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CaseAccessGuard } from '../common/guards/case-access.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser, Role } from '@lawfirm/shared';
import { FirmRoleGuard } from '../saas/guards/firm-role.guard';
import { RequireCapability } from '../saas/decorators/saas.decorators';
import { IntakePrecedentAnalysisService } from '../intake/intake-precedent-analysis.service';
import { CaseCommentsService } from './case-comments.service';

@Controller('cases')
@UseGuards(JwtAuthGuard, RolesGuard)
export class CasesController {
  @Inject(CaseNumberLookupService)
  private readonly numberLookup!: CaseNumberLookupService;

  constructor(
    private casesService: CasesService,
    private precedentAnalysisService: IntakePrecedentAnalysisService,
    private caseCommentsService: CaseCommentsService,
    private customFieldValues: CustomFieldValuesService,
  ) {}

  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query() query: CaseQueryDto) {
    return this.casesService.findAll(user, query);
  }

  @Get('next-own-ref')
  previewNextOwnRef(@CurrentUser() user: AuthUser) {
    return this.casesService.previewNextOwnRef(user);
  }

  @Get('progress')
  progress(@CurrentUser() user: AuthUser) {
    return this.casesService.progress(user);
  }

  @Get('lookup-number')
  lookupNumber(@CurrentUser() user: AuthUser, @Query('number') number?: string) {
    return this.numberLookup.lookup(user, number);
  }

  @Get(':id')
  @UseGuards(CaseAccessGuard)
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.casesService.findOne(user, id);
  }

  @Get(':id/journey')
  journey(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.casesService.journey(user, id);
  }

  @Post(':id/journey/advance')
  advanceJourney(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: AdvanceJourneyDto) {
    return this.casesService.advanceJourney(user, id, dto);
  }

  @Get(':id/precedent-analysis')
  @UseGuards(CaseAccessGuard)
  listPrecedentAnalyses(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.precedentAnalysisService.listForCase(user, id);
  }

  @Post()
  @Roles(Role.ADMIN, Role.LAWYER)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCaseDto) {
    return this.casesService.create(user, dto);
  }

  @Patch(':id/custom-fields')
  setCustomFields(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SetCustomFieldValuesDto) {
    return this.customFieldValues.setValues(user, 'CASE', id, dto.values);
  }

  @Patch(':id')
  @UseGuards(CaseAccessGuard)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateCaseDto,
  ) {
    return this.casesService.update(user, id, dto);
  }

  @Delete(':id/assignments/me')
  @UseGuards(CaseAccessGuard)
  leaveTeam(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.casesService.leaveTeam(user, id);
  }

  /** Owners, or the case's own lead lawyer, choose who works the case with them. */
  @Put(':id/assignments')
  @UseGuards(CaseAccessGuard)
  updateAssignments(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateCaseAssignmentsDto,
  ) {
    return this.casesService.updateAssignments(user, id, dto);
  }

  @Get(':id/outstanding')
  @UseGuards(CaseAccessGuard)
  outstanding(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.casesService.outstanding(user, id);
  }

  @Post(':id/close')
  @UseGuards(CaseAccessGuard)
  @Roles(Role.ADMIN, Role.LAWYER)
  close(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CloseCaseDto,
  ) {
    return this.casesService.close(user, id, dto);
  }

  @Post(':id/reopen')
  @UseGuards(CaseAccessGuard)
  @Roles(Role.ADMIN, Role.LAWYER)
  reopen(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.casesService.reopen(user, id);
  }

  @Post(':id/archive')
  @UseGuards(CaseAccessGuard)
  @Roles(Role.ADMIN, Role.LAWYER)
  archive(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.casesService.archive(user, id);
  }

  @Delete(':id')
  @UseGuards(CaseAccessGuard, FirmRoleGuard)
  @RequireCapability('deleteCase')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.casesService.remove(user, id);
  }

  @Get(':id/comments')
  @UseGuards(CaseAccessGuard)
  listComments(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.caseCommentsService.listComments(user, id);
  }

  @Post(':id/comments')
  @UseGuards(CaseAccessGuard)
  @Roles(Role.ADMIN, Role.LAWYER)
  createComment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateCaseCommentDto,
  ) {
    return this.caseCommentsService.createComment(user, id, dto.body, dto.mentionedUserIds);
  }

  @Delete(':id/comments/:commentId')
  @UseGuards(CaseAccessGuard)
  @Roles(Role.ADMIN, Role.LAWYER)
  deleteComment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('commentId') commentId: string,
  ) {
    return this.caseCommentsService.deleteComment(user, id, commentId);
  }
}
