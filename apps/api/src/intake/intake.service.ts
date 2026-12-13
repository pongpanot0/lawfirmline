import { CasesService } from '../cases/cases.service';
import { intakeJourney } from './intake-journey';
import { assertFirmRefs } from '../common/firm-refs';
import { BadRequestException, Injectable, Logger, NotFoundException, Optional, Inject, forwardRef } from '@nestjs/common';
import { decodeUploadFilename } from '../common/utils/decode-upload-filename';
import { ConfigService } from '@nestjs/config';
import { chatModel, openAiChatBody } from '../common/openai-model';
import {
  ActivityType,
  AuthUser,
  CaseStage,
  CaseOutcome,
  CLIENT_DECISIONS,
  DocRequestStatus,
  effectiveIntakeDecision,
  IntakeStage,
  redactForAi,
  AI_UPLOAD_MAX_BYTES,
  canAssignFirmRole,
  FirmRole,
} from '@lawfirm/shared';
import * as path from 'path';
import { Case as LegalCase, Prisma, NotificationCategory, AssignmentType, ReferralChannel } from '../generated/prisma';
import { INTAKE_STAGE_ORDER, preLitigationDocuments } from '@lawfirm/shared';
import { PrismaService } from '../prisma/prisma.module';
import { TasksService } from '../tasks/tasks.service';
import { IntakePrecedentAnalysisService } from './intake-precedent-analysis.service';
import { DocumentsService } from '../documents/documents.service';
import { FileStorageService } from '../common/services/file-storage.service';
import { CaseAccessService } from '../common/services/case-access.service';
import { AssignmentNotifierService } from '../notifications/assignment-notifier.service';
import { ConflictCheckService, ConflictGate } from '../conflict-check/conflict-check.service';
import { CaseFeedService } from '../common/services/case-feed.service';
import {
  CreateIntakeDto,
  UpdateIntakeDto,
  AssessIntakeDto,
  DecideIntakeDto,
  NoticeDto,
  ConvertToCaseDto,
  IntakeQueryDto,
  IntakeStatus,
  IntakeDecision,
  CreateFollowUpDto,
  NoResponseDto,
  UpdateIntakeStageDto,
  CreateDocumentRequestDto,
  BulkCreateDocumentRequestsDto,
  UpdateDocumentRequestDto,
  PreLitigationType,
  PreLitigationStatus,
  CustomerShareDto,
  AdditionalClientDto,
} from './dto/intake.dto';
import { ConvertPortalSubmissionDto } from './dto/portal-submission.dto';
import { CargoClaimsService } from '../cargo-claims/cargo-claims.service';
import { syncLimitationReminder } from '../common/limitation-reminder';
import { addOpponents, ensureOurClientParticipant } from '../cases/party-sync';
import { bangkokDayKey } from '../common/utils/bangkok-time';
import { formatIntakeNotificationReference } from '../notifications/reference-label';
import { assertCanAddCases } from '../common/plan-limits';
import { buildDocx } from '../templates/docx-builder';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const MAX_ATTACHMENT_SIZE_BYTES = AI_UPLOAD_MAX_BYTES;

/** ค่าที่หน้าจอ checklist ใช้แทน "ได้รับแล้วแต่ไม่ผูกไฟล์" และ "ไม่เกี่ยวข้อง" */
const CHECKLIST_MANUAL = '__manual__';
const CHECKLIST_SKIPPED = '__skipped__';

@Injectable()
export class IntakeService {
  private readonly logger = new Logger(IntakeService.name);

  constructor(
    private prisma: PrismaService,
    private tasksService: TasksService,
    private config: ConfigService,
    private precedentAnalysisService: IntakePrecedentAnalysisService,
    private documentsService: DocumentsService,
    private fileStorage: FileStorageService,
    private caseAccess: CaseAccessService,
    private assignmentNotifier: AssignmentNotifierService,
    private conflictCheck: ConflictCheckService,
    private caseFeed: CaseFeedService,
    @Inject(forwardRef(() => CasesService)) private casesService: CasesService,
    @Optional() private cargoClaims?: CargoClaimsService,
  ) {}

  /** ลูกค้า = ผู้ว่าจ้าง/ผู้จ่าย; ถ้าไม่มีใครถูกตั้งเป็นหลัก ให้รายแรกเป็นหลัก */
  private customerRows(customers: CustomerShareDto[]) {
    const hasPrimary = customers.some((c) => c.isPrimary);
    return customers.map((c, index) => ({
      customerId: c.customerId,
      contactId: c.contactId ?? null,
      sharePercent: c.sharePercent ?? null,
      isPrimary: c.isPrimary ?? (!hasPrimary && index === 0),
      note: c.note ?? null,
    }));
  }

  /** ลูกความเพิ่มเติม (เกินคนที่ 1) — ลูกความหลักยังคงเป็น clientId */
  private additionalClientRows(clients: AdditionalClientDto[]) {
    return clients.map((c) => ({ clientId: c.clientId, note: c.note ?? null }));
  }

  private intakeInclude = {
    receivedBy: {
      select: { id: true, firstName: true, lastName: true, email: true },
    },
    assessor: {
      select: { id: true, firstName: true, lastName: true, email: true },
    },
    client: { select: { id: true, name: true } },
    customers: {
      orderBy: [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }],
      select: {
        id: true,
        customerId: true,
        contactId: true,
        sharePercent: true,
        isPrimary: true,
        note: true,
        customer: { select: { id: true, name: true } },
        contact: { select: { id: true, name: true, phone: true, email: true } },
      },
    },
    additionalClients: {
      orderBy: { createdAt: 'asc' as const },
      select: {
        id: true,
        clientId: true,
        note: true,
        client: { select: { id: true, name: true } },
      },
    },
    case: { select: { id: true, ownRef: true, title: true, status: true, stage: true } },
    relatedCase: { select: { id: true, ownRef: true, title: true, status: true } },
    attachments: {
      orderBy: { createdAt: 'desc' as const },
      select: { id: true, filename: true, mimeType: true, createdAt: true },
    },
    fieldProposals: {
      orderBy: { createdAt: 'desc' as const },
    },
    emailThreads: {
      select: { id: true, subject: true, fromName: true, fromAddress: true, lastMessageAt: true },
    },
    documentRequests: { orderBy: [{ required: 'desc' as const }, { requestedAt: 'asc' as const }] },
    followUps: {
      take: 10,
      orderBy: { createdAt: 'desc' as const },
      include: { createdBy: { select: { firstName: true, lastName: true } } },
    },
    conflictChecks: {
      take: 5,
      orderBy: { checkedAt: 'desc' as const },
      include: { checkedBy: { select: { firstName: true, lastName: true } } },
    },
  };

  async findAll(user: AuthUser, query: IntakeQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const accessWhere = await this.caseAccess.getIntakeFilterForUser(user);
    const where: Record<string, unknown> = { ...accessWhere };
    if (query.status) {
      where.status = query.status;
    }
    if (query.stage) {
      where.stage = query.stage;
    }
    if (query.followUpOwnerId) {
      where.followUpOwnerId = query.followUpOwnerId;
    }
    if (query.followUpOverdue) {
      // เรื่องที่ยังเปิดอยู่และ (นัดติดตามเลยกำหนด หรือไม่เคยนัดเลย)
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        { status: { notIn: [IntakeStatus.CONVERTED, IntakeStatus.REJECTED] } },
        { OR: [{ nextFollowUpAt: { lte: new Date() } }, { nextFollowUpAt: null }] },
      ];
    }
    if (query.stalledDays) {
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        { status: { notIn: [IntakeStatus.CONVERTED, IntakeStatus.REJECTED] } },
        { stageChangedAt: { lte: daysAgo(query.stalledDays) } },
      ];
    }
    if (query.search) {
      const term = query.search.trim();
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        {
          OR: [
            { title: { contains: term, mode: 'insensitive' } },
            { clientName: { contains: term, mode: 'insensitive' } },
            { referralName: { contains: term, mode: 'insensitive' } },
            { contactName: { contains: term, mode: 'insensitive' } },
            { opposingParty: { contains: term, mode: 'insensitive' } },
          ],
        },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.intake.findMany({
        where,
        include: this.intakeInclude,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.intake.count({ where }),
    ]);

    return { items: items.map(withAging), total, page, limit };
  }

  async findOne(user: AuthUser, id: string) {
    const accessWhere = await this.caseAccess.getIntakeFilterForUser(user);
    const intake = await this.prisma.intake.findFirst({
      where: { id, ...accessWhere },
      include: this.intakeInclude,
    });
    if (!intake) throw new NotFoundException('Intake not found');
    return intake;
  }

  async journey(user: AuthUser, id: string) {
    const intake = await this.findOne(user, id);
    const [conflict, requests] = await Promise.all([
      intake.case ? this.prisma.conflictCheck.findFirst({ where: { firmId: user.firmId, OR: [{ intakeId: id }, { caseId: intake.case.id }] }, orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }] }) : this.conflictCheck.latestForIntake(id),
      this.prisma.intakeDocumentRequest.findMany({ where: this.intakeMatterWhere(id, intake.case?.id), select: { required: true, status: true } }),
    ]);
    return intakeJourney({ ...intake, hasCase: !!(intake as { case?: unknown }).case }, conflict, requests);
  }

  private unlinkedWhere(user: AuthUser) {
    return { firmId: user.firmId, status: { notIn: ['REJECTED', 'CONSULTED'] as ('REJECTED' | 'CONSULTED')[] }, relatedCaseId: null, case: { is: null } };
  }

  async countUnlinked(user: AuthUser) {
    const count = await this.prisma.intake.count({ where: this.unlinkedWhere(user) });
    return { count };
  }

  async convertUnlinked(user: AuthUser) {
    const where = this.unlinkedWhere(user);
    const intakes = await this.prisma.intake.findMany({
      where,
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    let converted = 0;
    let failed = 0;

    for (const intake of intakes) {
      try {
        await this.convertToCase(user, intake.id, {});
        converted++;
      } catch (error) {
        failed++;
        this.logger.error(
          `Could not convert legacy intake ${intake.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const remaining = await this.prisma.intake.count({ where });
    return { converted, failed, remaining };
  }

  /**
   * บันทึกการติดตามหนึ่งครั้ง แล้วเลื่อนนัดครั้งถัดไป
   *
   * lead ที่เงียบหายเพราะไม่มีใครถือ ไม่ใช่เพราะไม่มีใครอยากติดตาม —
   * ทุกครั้งที่ติดตามจึงต้องตอบให้ได้ว่า "ครั้งถัดไปเมื่อไร ใครถือ"
   */
  async addFollowUp(user: AuthUser, id: string, dto: CreateFollowUpDto) {
    await assertFirmRefs(this.prisma, user.firmId, { userIds: [dto.nextOwnerId] });
    await this.findOne(user, id);
    const now = new Date();
    const nextDueAt = dto.nextDueAt ? new Date(dto.nextDueAt) : null;

    const [followUp] = await this.prisma.$transaction([
      this.prisma.intakeFollowUp.create({
        data: {
          intakeId: id,
          note: dto.note,
          contacted: dto.contacted ?? true,
          nextDueAt,
          createdById: user.id,
        },
        include: { createdBy: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.intake.update({
        where: { id },
        data: {
          lastFollowUpAt: now,
          nextFollowUpAt: nextDueAt,
          followUpOwnerId: dto.nextOwnerId ?? undefined,
        },
      }),
    ]);

    return followUp;
  }

  /**
   * ย้ายขั้นตอนของงานรับเรื่อง
   *
   * ไม่บังคับให้เดินตามลำดับ — งานจริงถอยกลับได้ (ปรึกษาแล้วต้องขอเอกสารเพิ่ม)
   * แต่ทุกครั้งที่ย้าย ต้องรู้ว่าย้ายเมื่อไร เพื่อให้ aging ตอบได้ว่าค้างกี่วัน
   */
  async updateStage(user: AuthUser, id: string, dto: UpdateIntakeStageDto) {
    const intake = await this.findOne(user, id);
    if (intake.stage === dto.stage) return intake;

    const updated = await this.prisma.intake.update({
      where: { id },
      data: { stage: dto.stage as never, stageChangedAt: new Date() },
      include: this.intakeInclude,
    });

    if (dto.note?.trim()) {
      await this.prisma.intakeFollowUp.create({
        data: {
          intakeId: id,
          note: `[${intake.stage} → ${dto.stage}] ${dto.note.trim()}`,
          contacted: false,
          createdById: user.id,
        },
      });
    }

    return updated;
  }

  private intakeMatterWhere(intakeId: string, caseId?: string) {
    return caseId ? { OR: [{ intakeId }, { caseId }] } : { intakeId };
  }

  /** เอกสารที่ยังขาดและจำเป็น — ตัวกั้นก่อนออกหนังสือ/เปิดคดี */
  async missingDocuments(user: AuthUser, id: string) {
    const intake = await this.findOne(user, id);
    await this.seedDocumentRequests(user, id, intake.preLitigationType, intake.case?.id);
    const requests = await this.prisma.intakeDocumentRequest.findMany({
      where: this.intakeMatterWhere(id, intake.case?.id),
      orderBy: [{ required: 'desc' }, { requestedAt: 'asc' }],
    });
    const missing = requests.filter(
      (r) =>
        r.required &&
        r.status !== DocRequestStatus.RECEIVED &&
        r.status !== DocRequestStatus.NOT_APPLICABLE,
    );
    return { requests, missing, missingCount: missing.length };
  }

  /**
   * เติม checklist ครั้งแรกจาก template ตามประเภทงานก่อนฟ้อง
   *
   * ของเดิมหน้าเว็บ hardcode รายการนี้ไว้แล้วเก็บผลยืนยันไว้ที่ client —
   * ย้ายมาเป็นแถวจริงทำให้ทั้งการยืนยัน, `required`, กำหนดส่ง และด่านก่อน
   * ออกหนังสือ อ่านจากที่เดียวกัน. เรียกซ้ำได้: มีแถวแล้วไม่ทำอะไร
   */
  private async seedDocumentRequests(
    user: AuthUser,
    intakeId: string,
    preLitigationType: string | null | undefined,
    caseId?: string,
  ) {
    const existing = await this.prisma.intakeDocumentRequest.count({ where: this.intakeMatterWhere(intakeId, caseId) });
    if (existing > 0) return;

    await this.prisma.intakeDocumentRequest.createMany({
      data: preLitigationDocuments(preLitigationType).map((item) => ({
        ...(caseId ? { caseId } : { intakeId }),
        name: item.label,
        required: true,
        createdById: user.id,
      })),
      skipDuplicates: true,
    });
  }

  async addDocumentRequests(
    user: AuthUser,
    id: string,
    dto: BulkCreateDocumentRequestsDto | CreateDocumentRequestDto,
  ) {
    const intake = await this.findOne(user, id);
    const items = 'items' in dto ? dto.items : [dto];
    if (!items.length) throw new BadRequestException('ต้องระบุเอกสารอย่างน้อยหนึ่งรายการ');

    await this.prisma.intakeDocumentRequest.createMany({
      data: items.map((item) => ({
        ...(intake.case ? { caseId: intake.case.id } : { intakeId: id }),
        name: item.name.trim(),
        required: item.required ?? true,
        note: item.note,
        dueDate: item.dueDate ? new Date(item.dueDate) : null,
        createdById: user.id,
      })),
    });

    // ขอเอกสารแล้วก็คือกำลังรอเอกสาร — ไม่ต้องให้คนมาย้ายขั้นตอนเองอีกที
    if (
      this.stageIsBefore(await this.currentStage(id), IntakeStage.WAITING_DOCUMENTS)
    ) {
      await this.prisma.intake.update({
        where: { id },
        data: { stage: IntakeStage.WAITING_DOCUMENTS as never, stageChangedAt: new Date() },
      });
    }

    return this.missingDocuments(user, id);
  }

  async updateDocumentRequest(
    user: AuthUser,
    id: string,
    requestId: string,
    dto: UpdateDocumentRequestDto,
  ) {
    const intake = await this.findOne(user, id);
    const existing = await this.prisma.intakeDocumentRequest.findFirst({
      where: { id: requestId, ...this.intakeMatterWhere(id, intake.case?.id) },
    });
    if (!existing) throw new NotFoundException('ไม่พบรายการเอกสารนี้');

    const receiving = dto.status === DocRequestStatus.RECEIVED;
    await this.prisma.intakeDocumentRequest.update({
      where: { id: requestId },
      data: {
        status: dto.status as never,
        note: dto.note,
        required: dto.required,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        documentId: dto.documentId,
        receivedAt: receiving ? (existing.receivedAt ?? new Date()) : dto.status ? null : undefined,
      },
    });
    return this.missingDocuments(user, id);
  }

  async removeDocumentRequest(user: AuthUser, id: string, requestId: string) {
    const intake = await this.findOne(user, id);
    const deleted = await this.prisma.intakeDocumentRequest.deleteMany({
      where: { id: requestId, ...this.intakeMatterWhere(id, intake.case?.id) },
    });
    if (!deleted.count) throw new NotFoundException('ไม่พบรายการเอกสารนี้');
    return this.missingDocuments(user, id);
  }

  /**
   * มุมมองแบบ checklist ของหน้ารับเรื่อง (label → ไฟล์ที่ยืนยัน)
   *
   * `__manual__` = ยืนยันว่าได้รับแล้วแต่ไม่ได้ผูกไฟล์, `__skipped__` = ไม่เกี่ยวข้อง
   * ทั้งสองค่าเป็นภาษาของหน้าจอเดิม ส่วนข้อมูลจริงเก็บเป็นสถานะใน
   * `IntakeDocumentRequest` เพียงที่เดียว
   */
  async getChecklist(user: AuthUser, id: string) {
    const { requests } = await this.missingDocuments(user, id);
    return requests
      .filter((r) => r.status === DocRequestStatus.RECEIVED || r.status === DocRequestStatus.NOT_APPLICABLE)
      .map((r) => ({
        label: r.name,
        documentId:
          r.status === DocRequestStatus.NOT_APPLICABLE
            ? CHECKLIST_SKIPPED
            : (r.documentId ?? CHECKLIST_MANUAL),
        confirmedAt: r.receivedAt,
      }));
  }

  async setChecklistItem(user: AuthUser, id: string, label: string, documentId: string | null, requestId?: string) {
    const intake = await this.findOne(user, id);
    await this.seedDocumentRequests(user, id, intake.preLitigationType, intake.case?.id);

    const name = label.trim();
    const existing = await this.prisma.intakeDocumentRequest.findFirst({
      where: { ...this.intakeMatterWhere(id, intake.case?.id), ...(requestId ? { id: requestId } : { name }) },
    });
    if (requestId && (!existing || existing.name.trim().toLocaleLowerCase() !== name.toLocaleLowerCase())) {
      throw new BadRequestException('รายการเอกสารที่เลือกไม่ตรงกับเรื่องรับเข้า');
    }

    const data =
      documentId === null
        ? { status: DocRequestStatus.REQUESTED, documentId: null, receivedAt: null }
        : documentId === CHECKLIST_SKIPPED
          ? { status: DocRequestStatus.NOT_APPLICABLE, documentId: null, receivedAt: null }
          : {
              status: DocRequestStatus.RECEIVED,
              documentId: documentId === CHECKLIST_MANUAL ? null : documentId,
              receivedAt: new Date(),
            };

    const row = existing
      ? await this.prisma.intakeDocumentRequest.update({
          where: { id: existing.id },
          data: data as never,
        })
      : await this.prisma.intakeDocumentRequest.create({
          data: { ...(intake.case ? { caseId: intake.case.id } : { intakeId: id }), name, createdById: user.id, ...data } as never,
        });

    return {
      label: row.name,
      documentId:
        row.status === DocRequestStatus.NOT_APPLICABLE
          ? CHECKLIST_SKIPPED
          : row.status === DocRequestStatus.RECEIVED
            ? (row.documentId ?? CHECKLIST_MANUAL)
            : null,
      confirmedAt: row.receivedAt,
    };
  }

  private async currentStage(id: string): Promise<IntakeStage> {
    const row = await this.prisma.intake.findUnique({ where: { id }, select: { stage: true } });
    return (row?.stage ?? IntakeStage.NEW_INQUIRY) as IntakeStage;
  }

  private stageIsBefore(current: IntakeStage, target: IntakeStage) {
    return INTAKE_STAGE_ORDER.indexOf(current) < INTAKE_STAGE_ORDER.indexOf(target);
  }

  listFollowUps(user: AuthUser, id: string) {
    return this.findOne(user, id).then(() =>
      this.prisma.intakeFollowUp.findMany({
        where: { intakeId: id },
        include: { createdBy: { select: { firstName: true, lastName: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  /** ติดต่อไปแล้วไม่ตอบ — ปิดวงจรของ lead ไว้ก่อน แต่ยังค้นเจอและเปิดต่อได้ */
  async markNoResponse(user: AuthUser, id: string, dto: NoResponseDto) {
    const intake = await this.findOne(user, id);
    if (intake.status === IntakeStatus.CONVERTED) {
      throw new BadRequestException('เรื่องนี้แปลงเป็นคดีแล้ว');
    }
    return this.prisma.intake.update({
      where: { id },
      data: {
        status: IntakeStatus.NO_RESPONSE as never,
        statusChangedAt: new Date(),
        decisionNotes: dto.note ?? intake.decisionNotes,
      },
      include: this.intakeInclude,
    });
  }

  /** Every id an intake links must be this firm's; they all carry into the case it becomes. */
  private assertIntakeRefs(user: AuthUser, dto: Pick<CreateIntakeDto, 'clientId' | 'caseTypeId' | 'followUpOwnerId' | 'customers' | 'clients'>) {
    return assertFirmRefs(this.prisma, user.firmId, {
      clientIds: [dto.clientId, ...(dto.customers ?? []).map((c) => c.customerId), ...(dto.clients ?? []).map((c) => c.clientId)],
      contactIds: (dto.customers ?? []).map((c) => c.contactId),
      caseTypeIds: [dto.caseTypeId],
      userIds: [dto.followUpOwnerId],
    });
  }

  async create(user: AuthUser, dto: CreateIntakeDto) {
    await this.assertIntakeRefs(user, dto);
    if (dto.relatedCaseId) {
      const relatedCase = await this.prisma.case.findFirst({
        where: { id: dto.relatedCaseId, firmId: user.firmId },
      });
      if (!relatedCase) {
        throw new BadRequestException('ไม่พบคดีที่เลือกไว้ในสำนักงานนี้');
      }
    }
    await this.assertCanAssign(
      user,
      (dto.assignedUserIds ?? []).filter((uid) => uid !== user.id),
    );
    if (dto.leadLawyerId && dto.leadLawyerId !== user.id) {
      const lead = await this.prisma.firmMember.findFirst({
        where: { role: { not: FirmRole.EXTERNAL }, firmId: user.firmId, userId: dto.leadLawyerId },
      });
      if (!lead) throw new BadRequestException('ไม่พบทนายหลักที่เลือกในสำนักงานนี้');
    }
    // Spec L6: a new intake opens its case straight away, so it is gated before anything is saved.
    let gate: ConflictGate | undefined;
    if (!dto.relatedCaseId) {
      const clientIds = [dto.clientId, ...(dto.clients ?? []).map((c) => c.clientId)].filter((cid): cid is string => !!cid);
      const registered = clientIds.length
        ? (await this.prisma.client.findMany({ where: { id: { in: clientIds }, firmId: user.firmId }, select: { name: true } })).map((c) => c.name)
        : [];
      const ours = [...new Set([dto.clientName, ...registered].filter((name): name is string => !!name?.trim()))];
      gate = await this.conflictCheck.gateNewCase(user, {
        parties: [
          ...ours.map((name) => ({ name, side: 'OURS' as const })),
          ...(dto.opposingParty ? [{ name: dto.opposingParty, side: 'OPPONENT' as const }] : []),
        ],
        overrideReason: dto.conflictOverrideReason,
      });
    }
    const created = await this.prisma.intake.create({
      data: {
        firmId: user.firmId,
        receivedById: user.id,
        receivedDate: new Date(dto.receivedDate),
        title: dto.title,
        referralType: dto.referralType as string | undefined as any,
        referralChannel: dto.referralChannel as string | undefined as any,
        referralName: dto.referralName,
        clientId: dto.clientId,
        clientName: dto.clientName,
        matterType: dto.matterType,
        caseTypeId: dto.caseTypeId,
        partyRole: dto.partyRole as any,
        preferredPlaybookId: dto.preferredPlaybookId,
        opposingParty: dto.opposingParty,
        customerRef: dto.customerRef,
        insurerName: dto.insurerName,
        policyNumber: dto.policyNumber,
        claimNumber: dto.claimNumber,
        incidentDate: dto.incidentDate ? new Date(dto.incidentDate) : undefined,
        description: dto.description,
        estimatedDamage: dto.estimatedDamage,
        assignedUserIds: dto.assignedUserIds ?? [],
        deadlineDate: dto.deadlineDate ? new Date(dto.deadlineDate) : undefined,
        relatedCaseId: dto.relatedCaseId,
        isOngoingElsewhere: dto.isOngoingElsewhere ?? false,
        externalCaseNumber: dto.externalCaseNumber,
        currentStageNote: dto.currentStageNote,
        nextFollowUpAt: dto.nextFollowUpAt ? new Date(dto.nextFollowUpAt) : undefined,
        followUpOwnerId: dto.followUpOwnerId,
        preLitigationType: dto.preLitigationType as any,
        preLitigationStatus: dto.preLitigationStatus as any,
        preLitigationNotes: dto.preLitigationNotes,
        settlementOfferAmount: dto.settlementOfferAmount,
        customers: dto.customers?.length
          ? { create: this.customerRows(dto.customers) }
          : undefined,
        additionalClients: dto.clients?.length
          ? { create: this.additionalClientRows(dto.clients) }
          : undefined,
      },
      include: this.intakeInclude,
    });

    if (dto.preferredPlaybookId) {
      await this.seedPlaybookTasks(user, created.id, dto.preferredPlaybookId);
    }

    if ((dto.preLitigationType === PreLitigationType.TRANSPORT || dto.cargoClaim) && this.cargoClaims) {
      await this.cargoClaims.ensureForIntake(user, created.id, dto.cargoClaim);
    }

    // รับเรื่องใหม่เริ่มเป็นคดีในเฟสก่อนฟ้องทันที; intake เก็บข้อมูลต้นทางไว้กับคดี
    if (created.relatedCaseId) {
      await this.attachToExistingCase(user, created, {} as ConvertToCaseDto);
    } else {
      await this.openPreLitCase(
        user,
        created,
        { leadLawyerId: dto.leadLawyerId } as ConvertToCaseDto,
        { gate },
      );
    }

    const intake = await this.findOne(user, created.id);
    if (dto.assignedUserIds?.length) {
      const reference = formatIntakeNotificationReference(intake.case?.ownRef);
      await this.assignmentNotifier.notifyAssigned({
        category: NotificationCategory.CASE,
        firmId: user.firmId,
        userIds: dto.assignedUserIds,
        actorUserId: user.id,
        summaryText: `📁 คุณได้รับมอบหมายคดีใหม่\nคดี: ${intake.title}${reference ? `\n${reference}` : ''}`,
        entityPath: intake.case?.id ? `/cases/${intake.case.id}` : `/intake/${intake.id}`,
      });
    }

    return intake;
  }

  /**
   * เลือก playbook ตั้งแต่รับเรื่อง = ได้ to-do ของเรื่องนั้นทันที ไม่ต้องรอเป็นคดี
   * เปิดคดีแล้วงานพวกนี้ย้ายไปเป็นงานคดี และถูกนับเป็น AppliedPlaybook ของคดีเลย
   */
  private async seedPlaybookTasks(user: AuthUser, intakeId: string, releaseId: string) {
    const release = await this.prisma.playbookRelease.findFirst({
      where: { id: releaseId, firmId: user.firmId },
    });
    if (!release) return;
    // seed ครั้งเดียว — เปลี่ยน playbook/กดซ้ำไม่สร้างงานซ้อน
    const existing = await this.prisma.task.count({
      where: { intakeId, labels: { hasSome: [`playbook:${releaseId}`] } },
    });
    if (existing > 0) return;
    const steps = (release.steps as unknown as Array<{ title: string; instructions?: string; stage?: string }>) ?? [];
    for (const step of steps) {
      if (!step?.title?.trim()) continue;
      await this.prisma.task.create({
        data: {
          firmId: user.firmId,
          intakeId,
          title: step.title.trim(),
          description: step.instructions,
          // ponytail: มอบให้คนรับเรื่องไปก่อน — role-based assignment ทำตอนเป็นคดี
          assigneeId: user.id,
          createdById: user.id,
          labels: [`playbook:${releaseId}`, ...(step.stage ? [`stage:${step.stage}`] : [])],
        },
      });
    }
  }

  /**
   * Editing a field the intake pipeline proposed and the lawyer already
   * confirmed resets that confirmation so the UI can surface the new value
   * as needing review again — confirmation stays advisory, not a hard gate.
   */
  private async resetConfirmationForEditedFields(id: string, dto: UpdateIntakeDto) {
    const editedFields: string[] = [];
    if (dto.estimatedDamage !== undefined) editedFields.push('estimatedDamage');
    if (dto.requestedResponseDate !== undefined) editedFields.push('requestedResponseDate');
    if (editedFields.length === 0) return;

    await this.prisma.intakeFieldProposal.updateMany({
      where: { intakeId: id, field: { in: editedFields }, status: 'CONFIRMED' as any },
      data: { status: 'REQUIRES_CONFIRMATION' as any, confirmedById: null, confirmedAt: null },
    });
  }

  /**
   * Assignment follows the firm hierarchy: you may hand work only to members
   * whose role is strictly below yours (owner > senior > lawyer > assistant).
   * Keeping yourself or already-assigned members on the list is always fine.
   */
  private async assertCanAssign(user: AuthUser, newIds: string[]) {
    if (newIds.length === 0) return;
    const members = await this.prisma.firmMember.findMany({
      where: { role: { not: FirmRole.EXTERNAL }, firmId: user.firmId, userId: { in: newIds } },
      select: { userId: true, role: true },
    });
    const byId = new Map(members.map((m) => [m.userId, m.role]));
    for (const targetId of newIds) {
      const targetRole = byId.get(targetId);
      if (!targetRole) throw new BadRequestException('ผู้รับมอบหมายไม่ได้อยู่ในสำนักงานนี้');
      if (!canAssignFirmRole(user.firmRole, targetRole as FirmRole)) {
        throw new BadRequestException('มอบหมายได้เฉพาะสมาชิกที่มีบทบาทต่ำกว่าของคุณเท่านั้น');
      }
    }
  }

  async update(user: AuthUser, id: string, dto: UpdateIntakeDto) {
    await this.assertIntakeRefs(user, dto);
    const existing = await this.findOne(user, id);
    let newlyAssigned: string[] = [];
    if (dto.assignedUserIds) {
      const already = new Set([...(existing.assignedUserIds ?? []), user.id]);
      newlyAssigned = dto.assignedUserIds.filter((uid) => !already.has(uid));
      await this.assertCanAssign(user, newlyAssigned);
    }
    if (dto.relatedCaseId) {
      const relatedCase = await this.prisma.case.findFirst({
        where: { id: dto.relatedCaseId, firmId: user.firmId },
      });
      if (!relatedCase) {
        throw new BadRequestException('ไม่พบคดีที่เลือกไว้ในสำนักงานนี้');
      }
    }
    await this.resetConfirmationForEditedFields(id, dto);
    const updated = await this.prisma.intake.update({
      where: { id },
      data: {
        receivedDate: dto.receivedDate ? new Date(dto.receivedDate) : undefined,
        assignedUserIds: dto.assignedUserIds,
        title: dto.title,
        referralType: dto.referralType as any,
        referralChannel: dto.referralChannel as any,
        referralName: dto.referralName,
        clientId: dto.clientId,
        clientName: dto.clientName,
        contactName: dto.contactName,
        matterType: dto.matterType,
        caseTypeId: dto.caseTypeId,
        partyRole: dto.partyRole as any,
        preferredPlaybookId: dto.preferredPlaybookId,
        opposingParty: dto.opposingParty,
        customerRef: dto.customerRef,
        insurerName: dto.insurerName,
        policyNumber: dto.policyNumber,
        claimNumber: dto.claimNumber,
        incidentDate: dto.incidentDate ? new Date(dto.incidentDate) : undefined,
        description: dto.description,
        estimatedDamage: dto.estimatedDamage,
        requestedResponseDate: dto.requestedResponseDate ? new Date(dto.requestedResponseDate) : undefined,
        assessmentNotes: dto.assessmentNotes,
        caseStrength: dto.caseStrength,
        decision: dto.decision as any,
        decisionNotes: dto.decisionNotes,
        clientDecision: dto.clientDecision,
        noticeRecipient: dto.noticeRecipient,
        noticeDeadline: dto.noticeDeadline ? new Date(dto.noticeDeadline) : undefined,
        noticeResult: dto.noticeResult,
        relatedCaseId: dto.relatedCaseId,
        isOngoingElsewhere: dto.isOngoingElsewhere,
        externalCaseNumber: dto.externalCaseNumber,
        currentStageNote: dto.currentStageNote,
        preLitigationType: dto.preLitigationType as any,
        preLitigationStatus: dto.preLitigationStatus as any,
        preLitigationNotes: dto.preLitigationNotes,
        settlementOfferAmount: dto.settlementOfferAmount,
        customers: dto.customers
          ? {
              deleteMany: {},
              create: this.customerRows(dto.customers),
            }
          : undefined,
        additionalClients: dto.clients
          ? {
              deleteMany: {},
              create: this.additionalClientRows(dto.clients),
            }
          : undefined,
      },
      include: this.intakeInclude,
    });

    if ((dto.preLitigationType === PreLitigationType.TRANSPORT || dto.cargoClaim) && this.cargoClaims) {
      if (dto.cargoClaim) {
        await this.cargoClaims.updateForIntake(user, id, dto.cargoClaim);
      } else {
        await this.cargoClaims.ensureForIntake(user, id);
      }
      if (updated.case?.id) await this.cargoClaims.attachCase(user, id, updated.case.id);
    }

    if (newlyAssigned.length) {
      const reference = formatIntakeNotificationReference(updated.case?.ownRef);
      await this.assignmentNotifier.notifyAssigned({
        category: NotificationCategory.CASE,
        firmId: user.firmId,
        userIds: newlyAssigned,
        actorUserId: user.id,
        summaryText: `📥 คุณได้รับมอบหมายเรื่องรับใหม่\nเรื่อง: ${updated.title}${reference ? `\n${reference}` : ''}`,
        entityPath: `/intake/${updated.id}`,
      });
    }

    // ทีมของ intake กับคดีที่เปิดคู่กันคือทีมเดียวกัน — sync CaseAssignment ให้ตรงเสมอ
    if (dto.assignedUserIds && updated.case?.id) {
      const pairedCase = await this.prisma.case.findUnique({
        where: { id: updated.case.id },
        select: { id: true, leadLawyerId: true },
      });
      if (pairedCase) {
        const assigneeIds = dto.assignedUserIds.filter((uid) => uid !== pairedCase.leadLawyerId);
        await this.prisma.caseAssignment.deleteMany({
          where: { caseId: pairedCase.id, userId: { notIn: [...assigneeIds, pairedCase.leadLawyerId] } },
        });
        if (assigneeIds.length > 0) {
          await this.prisma.caseAssignment.createMany({
            data: assigneeIds.map((userId) => ({
              caseId: pairedCase.id,
              userId,
              assignmentType: AssignmentType.BUDDY,
            })),
            skipDuplicates: true,
          });
        }
      }
    }

    if (dto.preferredPlaybookId) {
      await this.seedPlaybookTasks(user, updated.id, dto.preferredPlaybookId);
    }

    return updated;
  }

  /**
   * Record assessment notes / case strength and move the intake into ASSESSING.
   * Field proposals stay advisory — unconfirmed system suggestions do not block
   * the lawyer from proceeding.
   */
  async assess(user: AuthUser, id: string, dto: AssessIntakeDto) {
    const assessorIds = [...new Set(dto.assessorIds?.length ? dto.assessorIds : [dto.assessorId ?? user.id])];
    await assertFirmRefs(this.prisma, user.firmId, { userIds: assessorIds });
    const intake = await this.findOne(user, id);
    return this.prisma.intake.update({
      where: { id },
      data: {
        // First picked leads the assessment; everyone picked joins the intake team.
        assessorId: assessorIds[0],
        assignedUserIds: [...new Set([...(intake.assignedUserIds ?? []), ...assessorIds])],
        assessedAt: new Date(),
        status: 'ASSESSING' as any,
        statusChangedAt: new Date(),
        stage: IntakeStage.SCREENING as never,
        stageChangedAt: new Date(),
        assessmentNotes: dto.assessmentNotes,
        caseStrength: dto.caseStrength,
      },
      include: this.intakeInclude,
    });
  }

  async decide(user: AuthUser, id: string, dto: DecideIntakeDto) {
    const clientDecides = dto.decision === IntakeDecision.NOT_WORTH_FILING;
    if (clientDecides && dto.clientDecision !== undefined && !CLIENT_DECISIONS.some((value) => value === dto.clientDecision)) {
      throw new BadRequestException('clientDecision ต้องเป็น PENDING, FILE หรือ DROP');
    }
    await assertFirmRefs(this.prisma, user.firmId, { userIds: [dto.leadLawyerId], caseTypeIds: [dto.caseTypeId] });
    const intake = await this.findOne(user, id);
    const clientDecision = clientDecides ? dto.clientDecision ?? 'PENDING' : dto.clientDecision;
    const decision = effectiveIntakeDecision(dto.decision, clientDecision);
    const decisionData = {
      decidedAt: new Date(),
      decision: dto.decision,
      decisionNotes: dto.decisionNotes,
      clientDecision,
    };

    if (clientDecides && decision === IntakeDecision.PENDING) {
      return this.prisma.intake.update({
        where: { id },
        data: decisionData,
        include: this.intakeInclude,
      });
    }

    const acceptedDecisions: IntakeDecision[] = [
      IntakeDecision.FILE_SUIT,
      IntakeDecision.NEGOTIATE_FIRST,
      IntakeDecision.SEND_NOTICE,
      IntakeDecision.COMPLAIN_TO_AUTHORITY,
    ];

    // รับดำเนินการ = เปิดคดีทันที ในเฟสก่อนฟ้อง — งานโนติส/เจรจา/เอกสาร
    // คือคดีแล้ว ไม่ใช่ lead ที่รอแปลง. conflict gate จึงย้ายมาเฝ้าที่จุดนี้.
    if (acceptedDecisions.includes(decision)) {
      if (!intake.case && intake.relatedCaseId) {
        await this.attachToExistingCase(user, intake, dto);
      } else {
        await this.openPreLitCase(user, intake, dto);
      }
      // Saved only once the case is open: a 409 from the conflict gate leaves the intake undecided.
      await this.prisma.intake.update({
        where: { id },
        data: {
          ...decisionData,
          ...(clientDecides && !intake.noticeIssuedAt &&
            (!intake.preLitigationStatus || intake.preLitigationStatus === PreLitigationStatus.NOT_STARTED)
            ? { preLitigationStatus: PreLitigationStatus.NOTICE_TO_SEND }
            : {}),
        },
      });
      // openPreLitCase/attachToExistingCase ตั้ง status=CONVERTED + stage=CLOSED แล้ว
      return this.findOne(user, id);
    }

    if (intake.case && !['CLOSED', 'ARCHIVED'].includes(intake.case.status) && [IntakeDecision.DO_NOT_FILE, IntakeDecision.CONSULTATION_ONLY].includes(decision)) {
      if (intake.case.stage !== CaseStage.PRE_LITIGATION) {
        throw new BadRequestException('คดีเลยขั้นก่อนฟ้องแล้ว ปิดคดีจากหน้าคดี');
      }
      await this.casesService.close(user, intake.case.id, {
        outcome: CaseOutcome.WITHDRAWN,
        closingSummary: `ไม่รับดำเนินการ: ${dto.decisionNotes ?? ''}`,
      });
    }

    const status = decision === IntakeDecision.CONSULTATION_ONLY ? 'CONSULTED' : 'REJECTED';

    return this.prisma.intake.update({
      where: { id },
      data: {
        ...decisionData,
        status: status as any,
        statusChangedAt: new Date(),
        stage: (status === 'CONSULTED' ? IntakeStage.CONSULTED : IntakeStage.CLOSED) as never,
        stageChangedAt: new Date(),
      },
      include: this.intakeInclude,
    });
  }

  async issueNotice(user: AuthUser, id: string, dto: NoticeDto) {
    const existing = await this.findOne(user, id);

    if (dto.noticeContent && !dto.noticeContentReviewed) {
      throw new BadRequestException(
        'กรุณายืนยันว่าตรวจสอบเนื้อหาหนังสือแล้วก่อนบันทึก',
      );
    }

    // ออกหนังสือโดยเอกสารยังไม่ครบคือสาเหตุที่ต้องออกหนังสือฉบับที่สอง
    // ข้ามได้ถ้าเรื่องเร่ง แต่ต้องกดรับทราบว่ายังขาดอะไร
    if (!existing.noticeIssuedAt) {
      const { missing } = await this.missingDocuments(user, id);
      if (missing.length && !dto.acknowledgeMissingDocuments) {
        throw new BadRequestException({
          message: `ยังขาดเอกสารที่ขอไว้ ${missing.length} รายการ — ตรวจแล้วยืนยันอีกครั้งเพื่อออกหนังสือ`,
          missing: missing.map((m) => ({ id: m.id, name: m.name, status: m.status })),
        });
      }
    }

    const updated = await this.prisma.intake.update({
      where: { id },
      data: {
        noticeIssuedAt: new Date(),
        noticeRecipient: dto.noticeRecipient,
        noticeDeadline: dto.noticeDeadline ? new Date(dto.noticeDeadline) : undefined,
        noticeResult: dto.noticeResult,
        noticeContent: dto.noticeContent,
        noticeDraft: Prisma.DbNull,
        stage: IntakeStage.PRE_LITIGATION_NOTICE as never,
        stageChangedAt: new Date(),
        preLitigationStatus:
          existing.preLitigationStatus === PreLitigationStatus.NOT_STARTED ||
          existing.preLitigationStatus === PreLitigationStatus.NOTICE_TO_SEND
            ? PreLitigationStatus.NOTICE_SENT
            : undefined,
      },
      include: this.intakeInclude,
    });

    // Only the first time notice is issued for this intake, add a personal
    // follow-up reminder — avoids duplicate tasks if the notice is edited later.
    if (!existing.noticeIssuedAt && dto.noticeDeadline) {
      await this.tasksService.create(user, null, {
        title: `ติดตามผล Notice: ${updated.title || updated.clientName || updated.client?.name || ''}`.trim(),
        assigneeId: user.id,
        dueDate: dto.noticeDeadline,
      });
    }

    const noticeDocumentId = await this.saveNoticeFile(user, existing, dto);
    return { ...updated, noticeDocumentId };
  }

  /**
   * ออกหนังสือแล้วต้องได้ไฟล์ Word ไว้แก้/พิมพ์ส่ง — มีคดีแล้วเก็บในเอกสารคดี,
   * ยังไม่มีคดีเก็บเป็นไฟล์แนบของเรื่อง (ย้ายเข้าคดีเองตอนเปิดคดี).
   * ไม่มีเนื้อหาจาก AI/ที่พิมพ์มา → ได้โครงหนังสือให้ทนายเติม
   */
  private async saveNoticeFile(
    user: AuthUser,
    intake: Awaited<ReturnType<IntakeService['findOne']>>,
    dto: NoticeDto,
  ): Promise<string> {
    const thaiDate = (d: Date) =>
      d.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'long', year: 'numeric' });
    const sender = intake.clientName || intake.client?.name || '';
    const body =
      dto.noticeContent?.trim() ||
      [
        `วันที่ ${thaiDate(new Date())}`,
        '',
        'เรื่อง ทวงถาม',
        `เรียน ${dto.noticeRecipient}`,
        '',
        '[ข้อเท็จจริงและข้อเรียกร้อง]',
        '',
        dto.noticeDeadline ? `จึงขอให้ท่านดำเนินการภายในวันที่ ${thaiDate(new Date(dto.noticeDeadline))}` : null,
        '',
        'ขอแสดงความนับถือ',
        sender ? `(ในนามของ ${sender})` : null,
      ]
        .filter((line) => line !== null)
        .join('\n');

    const buffer = await buildDocx('หนังสือทวงถาม', body);
    const safeRecipient = dto.noticeRecipient.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 60);
    const filename = `หนังสือทวงถาม-${safeRecipient}-${bangkokDayKey(new Date())}.docx`;

    if (intake.case) {
      const document = await this.documentsService.createFromBuffer(user, intake.case.id, {
        filename,
        buffer,
        mimeType: DOCX_MIME,
        category: 'CORRESPONDENCE' as never,
        documentDate: new Date().toISOString(),
      });
      return document.id;
    }

    const key = path.posix.join('intake', intake.id, `${Date.now()}-notice.docx`);
    const storagePath = await this.fileStorage.put(key, buffer, DOCX_MIME, { firmId: user.firmId });
    const attachment = await this.prisma.intakeAttachment.create({
      data: { intakeId: intake.id, filename, storagePath, mimeType: DOCX_MIME, uploadedById: user.id },
    });
    return attachment.id;
  }

  async draftNotice(user: AuthUser, id: string, analysisId?: string) {
    const intake = await this.findOne(user, id);

    let facts: string;
    if (analysisId) {
      const analysis = await this.precedentAnalysisService.getOne(user, id, analysisId);
      // A FAILED/PENDING analysis has an empty noticeFacts — drafting from it would
      // produce garbage.
      if (analysis.status !== 'COMPLETE') {
        throw new BadRequestException(
          'ยังวิเคราะห์ไม่สำเร็จ จึงใช้ร่างหนังสือนี้ไม่ได้ — วิเคราะห์ใหม่ก่อน',
        );
      }
      facts = analysis.noticeFacts;
    } else {
      facts = [
        `ชื่อลูกความ (ผู้ส่งหนังสือ): ${intake.clientName || intake.client?.name || '(ไม่ระบุ)'}`,
        `คู่กรณี (ผู้รับหนังสือ): ${intake.opposingParty || '(ไม่ระบุ)'}`,
        `ประเภทเรื่อง: ${intake.matterType || '(ไม่ระบุ)'}`,
        intake.description ? `รายละเอียดเหตุการณ์: ${intake.description}` : null,
        intake.estimatedDamage ? `มูลค่าความเสียหายโดยประมาณ: ${intake.estimatedDamage} บาท` : null,
        intake.deadlineDate
          ? `กำหนดให้ตอบกลับ/ดำเนินการภายใน: ${intake.deadlineDate.toISOString().slice(0, 10)}`
          : null,
      ]
        .filter(Boolean)
        .join('\n');
    }

    const content = await this.generateNoticeDraft(facts);

    await this.prisma.auditLog.create({
      data: {
        firmId: user.firmId,
        userId: user.id,
        action: 'intake.notice.draft',
        metadata: { intakeId: id, analysisId: analysisId ?? null },
      },
    });

    return { content };
  }

  private async generateNoticeDraft(rawFacts: string): Promise<string> {
    // The fallback branch above builds these facts straight from the intake, so
    // an ID or phone typed into the description would otherwise travel with the
    // prompt. The lawyer fills the real details into the letter afterwards.
    const facts = redactForAi(rawFacts).text;
    const apiKey = this.config.get<string>('OPENAI_API_KEY');
    if (!apiKey) {
      return `[ร่างตัวอย่าง — ตั้งค่า OPENAI_API_KEY เพื่อให้ AI ร่างจริง]\n\nหนังสือบอกกล่าว\n\n${facts}\n\n(โปรดตรวจสอบและแก้ไขก่อนส่ง)`;
    }

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(openAiChatBody(this.config, {
        model: chatModel(this.config),
        messages: [
          {
            role: 'system',
            content:
              'คุณเป็นทนายความไทย ช่วยร่างหนังสือบอกกล่าว/ทวงถามที่เป็นทางการจากข้อเท็จจริงที่ให้มา ใช้ภาษากฎหมายไทยที่สุภาพและเป็นทางการ ระบุข้อเรียกร้องและกำหนดเวลาให้ชัดเจน ห้ามแต่งข้อเท็จจริงเพิ่มเติมนอกเหนือจากที่ให้มา นี่เป็นเพียงร่างสำหรับให้ทนายความตรวจสอบและแก้ไขก่อนส่งจริง',
          },
          { role: 'user', content: facts },
        ],
        temperature: 0.3,
      })),
    });

    if (!res.ok) {
      this.logger.error(`OpenAI error: ${res.status}`);
      throw new Error('AI notice drafting failed');
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '';
  }


  async convertToCase(user: AuthUser, id: string, dto: ConvertToCaseDto) {
    await assertFirmRefs(this.prisma, user.firmId, { userIds: [dto.leadLawyerId], caseTypeIds: [dto.caseTypeId] });
    const intake = await this.findOne(user, id);

    // A retry repairs the existing case without duplicating its initial event/task.
    if (intake.case) {
      return this.openPreLitCase(user, intake, dto);
    }
    if (intake.status === 'CONVERTED' && intake.relatedCaseId) {
      return this.prisma.case.findUnique({ where: { id: intake.relatedCaseId } });
    }

    if (intake.relatedCaseId) {
      return this.attachToExistingCase(user, intake, dto);
    }

    return this.openPreLitCase(user, intake, dto);
  }

  /**
   * เปิดคดีจากข้อมูลรับเรื่อง — ใช้ร่วมกันทั้งทาง decide และ convert เดิม.
   * คดีเริ่มที่เฟสก่อนฟ้อง (PRE_LITIGATION); intake เก็บข้อมูลต้นทางที่ผูกกับคดี.
   */
  async openPreLitCase(
    user: AuthUser,
    intake: Awaited<ReturnType<IntakeService['findOne']>>,
    dto: ConvertToCaseDto,
    /** Already gated by the caller (intake create) — reuse it instead of searching again. */
    options: { gate?: ConflictGate; recordOnly?: boolean } = {},
  ) {
    if (intake.case) {
      const legalCase = await this.prisma.case.findUniqueOrThrow({ where: { id: intake.case.id } });
      const recorded = await this.prisma.conflictCheck.findFirst({ where: { caseId: legalCase.id, firmId: user.firmId }, select: { id: true } });
      const gate = recorded ? undefined : options.gate ?? await this.intakeCaseGate(user, intake, dto, true);
      return this.completePreLitCase(user, intake, legalCase, gate);
    }
    const gate = options.gate ?? await this.intakeCaseGate(user, intake, dto, options.recordOnly);
    // Generate ownRef like cases.service.ts
    const firm = await this.prisma.firm.findUnique({
      where: { id: user.firmId },
      select: { ownRefPrefix: true },
    });
    const prefix = (firm?.ownRefPrefix || 'TSBREF').toUpperCase();
    const year = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
    }).format(new Date());
    const yearKey = `${prefix}${year}`;

    const existing = await this.prisma.case.findMany({
      where: { firmId: user.firmId, ownRef: { startsWith: yearKey } },
      select: { ownRef: true },
    });

    const pattern = new RegExp(
      `^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${year}(\\d+)$`,
    );
    let maxSeq = 0;
    for (const row of existing) {
      const match = row.ownRef.match(pattern);
      if (!match) continue;
      const seq = parseInt(match[1], 10);
      if (!Number.isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
    const ownRef = `${prefix}${year}${String(maxSeq + 1).padStart(4, '0')}`;

    const folderId = `LF-${new Date().getFullYear()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    const title =
      dto.title ||
      intake.title ||
      (intake.clientName && intake.matterType
        ? `${intake.clientName} - ${intake.matterType}`
        : intake.clientName || 'คดีจาก Intake');

    await assertCanAddCases(this.prisma, user.firmId);
    let newCase: LegalCase;
    try {
      newCase = await this.prisma.case.create({
        data: {
          firmId: user.firmId,
          ownRef,
          folderId,
          title,
          description: this.buildCaseDescription(intake),
          customerRef: intake.customerRef ?? undefined,
          partyRole: intake.partyRole ?? undefined,
          clientId: intake.clientId ?? undefined,
          clientName: intake.clientName ?? undefined,
          // ลูกค้า (ผู้ว่าจ้าง/ผู้จ่าย) ตามมาจาก intake; ถ้าไม่ได้ระบุไว้ ให้ลูกความเป็นลูกค้าเอง
          customers: intake.customers?.length
            ? {
                create: intake.customers.map((c) => ({
                  customerId: c.customerId,
                  contactId: c.contactId,
                  sharePercent: c.sharePercent,
                  isPrimary: c.isPrimary,
                  note: c.note,
                })),
              }
            : intake.clientId
              ? { create: [{ customerId: intake.clientId, sharePercent: 100, isPrimary: true }] }
              : undefined,
          additionalClients: intake.additionalClients?.length
            ? {
                create: intake.additionalClients.map((c) => ({
                  clientId: c.clientId,
                  note: c.note,
                })),
              }
            : undefined,
          referralSource: intake.referralName ?? undefined,
          status: 'OPEN' as any,
          // คดีที่ผ่าน intake มาแล้วไม่ต้อง review ซ้ำ — เริ่มที่งานก่อนฟ้องเลย
          stage: CaseStage.PRE_LITIGATION,
          openedAtStage: CaseStage.PRE_LITIGATION,
          tasks: { create: {
            title: 'ประเมินและตัดสินใจแนวทาง (ฟ้อง / เจรจา / ส่งโนติส)',
            assigneeId: dto.leadLawyerId ?? user.id, createdById: user.id, firmId: user.firmId,
            dueDate: new Date(Date.now() + 7 * 86400000), labels: ['stage:PRE_LITIGATION'],
          } },
          stageChangedAt: new Date(),
          leadLawyerId: dto.leadLawyerId ?? user.id,
          intakeId: intake.id,
          limitationDeadline: intake.deadlineDate ?? undefined,
          caseTypeId: dto.caseTypeId ?? intake.caseTypeId ?? undefined,
          // Only what the lawyer confirmed. The intake's estimated damage is a
          // different figure and never becomes the amount claimed by itself.
          claimedAmount: dto.claimedAmount ?? undefined,
          // Facts the intake already captured travel with the case (spec L5).
          customFields: {
            ...(intake.incidentDate ? { incidentDate: intake.incidentDate.toISOString().slice(0, 10) } : {}),
            ...(intake.estimatedDamage != null ? { estimatedDamage: intake.estimatedDamage } : {}),
          },
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const winner = await this.prisma.case.findUnique({ where: { intakeId: intake.id } });
        if (winner) {
          const recorded = await this.prisma.conflictCheck.findFirst({ where: { caseId: winner.id, firmId: user.firmId }, select: { id: true } });
          return this.completePreLitCase(user, intake, winner, recorded ? undefined : gate);
        }
      }
      throw error;
    }

    await this.caseFeed.log({
      caseId: newCase.id,
      userId: user.id,
      type: ActivityType.NOTE,
      title: 'เปิดคดี',
      at: newCase.openedAt,
    });
    if (intake.opposingParty?.trim()) {
      await addOpponents(this.prisma, newCase.id, intake.partyRole, [{ name: intake.opposingParty }]);
    }
    await ensureOurClientParticipant(this.prisma, newCase.id);
    await this.completePreLitCase(user, intake, newCase, gate);
    const limitationEventId = newCase.limitationDeadline
      ? await syncLimitationReminder(this.prisma, newCase.id)
      : null;

    if (this.cargoClaims && intake.preLitigationType === PreLitigationType.TRANSPORT) {
      await this.cargoClaims.attachCase(user, intake.id, newCase.id);
    }

    // playbook ที่เลือกตั้งแต่รับเรื่อง นับเป็น AppliedPlaybook ของคดีเลย
    // (งานถูก seed ไปแล้วตอนรับเรื่อง — กัน apply ซ้ำสร้างงานซ้อน)
    if (intake.preferredPlaybookId) {
      const playbookTasks = await this.prisma.task.findMany({
        where: { caseId: newCase.id, labels: { hasSome: [`playbook:${intake.preferredPlaybookId}`] } },
        select: { id: true },
      });
      if (playbookTasks.length > 0) {
        await this.prisma.appliedPlaybook
          .create({
            data: {
              caseId: newCase.id,
              releaseId: intake.preferredPlaybookId,
              startDate: new Date(),
              taskIds: playbookTasks.map((t) => t.id),
              appliedById: user.id,
            },
          })
          .catch(() => undefined); // release ถูกลบไปแล้วก็ไม่ต้องล้มการเปิดคดี
      }
    }

    // งานประกันที่กรอกบริษัทมาตั้งแต่รับเรื่อง เปิดเคลมให้เลย ไม่ต้องไปกรอกซ้ำที่คดี
    if (intake.insurerName) {
      await this.prisma.insuranceClaim.create({
        data: {
          caseId: newCase.id,
          insurerName: intake.insurerName,
          policyNumber: intake.policyNumber,
          claimNumber: intake.claimNumber,
          incidentDate: intake.incidentDate ?? new Date(),
          createdById: user.id,
        },
      });
    }

    if (gate.overrideReason) {
      await this.caseFeed.log({
        caseId: newCase.id,
        userId: user.id,
        type: ActivityType.NOTE,
        title: 'เปิดคดีโดยข้ามผลตรวจ conflict',
        description: gate.overrideReason,
      });
    }

    // The ครบอายุความ event already covers the intake deadline when it falls on the same day.
    if (
      intake.deadlineDate &&
      !this.limitationEventCovers(limitationEventId, newCase.limitationDeadline, intake.deadlineDate)
    ) {
      await this.prisma.calendarEvent.create({
        data: {
          caseId: newCase.id,
          title: `ครบกำหนด: ${newCase.title}`,
          startAt: intake.deadlineDate,
          type: 'DEADLINE' as any,
        },
      });
    }

    return newCase;
  }

  private intakeCaseGate(
    user: AuthUser,
    intake: Awaited<ReturnType<IntakeService['findOne']>>,
    dto: ConvertToCaseDto,
    recordOnly = false,
  ) {
    const ours = [
      intake.clientName,
      intake.client?.name,
      ...(intake.additionalClients ?? []).map((c) => c.client?.name),
    ].filter((name): name is string => !!name?.trim());
    return this.conflictCheck.gateNewCase(user, {
      parties: [
        ...[...new Set(ours)].map((name) => ({ name, side: 'OURS' as const })),
        ...(intake.opposingParty ? [{ name: intake.opposingParty, side: 'OPPONENT' as const }] : []),
      ],
      overrideReason: dto.conflictOverrideReason,
      excludeIntakeId: intake.id,
      ...(recordOnly ? { recordOnly: true } : {}),
    });
  }

  /** Safe to repeat after case creation commits but a later initialization step fails. */
  private async completePreLitCase(
    user: AuthUser,
    intake: Awaited<ReturnType<IntakeService['findOne']>>,
    newCase: LegalCase,
    gate?: ConflictGate,
  ) {
    if (gate) await this.conflictCheck.recordForCase(user, gate, { caseId: newCase.id, intakeId: intake.id });
    // Carry the intake's whole precedent-analysis history forward onto the case
    // so it stays visible after conversion.
    await this.prisma.intakePrecedentAnalysis.updateMany({
      where: { intakeId: intake.id },
      data: { caseId: newCase.id },
    });

    await this.carryIntakeOntoCase(intake.id, newCase.id);

    // งาน/checklist ที่ตั้งไว้ตั้งแต่รับเรื่อง ตามไปเป็นงานคดี
    await this.prisma.task.updateMany({
      where: { intakeId: intake.id },
      data: { caseId: newCase.id, intakeId: null },
    });

    if (intake.status !== 'CONVERTED') await this.prisma.intake.update({
      where: { id: intake.id },
      data: {
        status: 'CONVERTED' as any,
        statusChangedAt: new Date(),
        // งานรับเรื่องถูกรวมเข้าคดีแล้ว เก็บ Intake ไว้เป็นข้อมูลต้นทาง
        stage: IntakeStage.CLOSED as never,
        stageChangedAt: new Date(),
      },
    });

    // Whoever took the matter in stays on the team when someone else leads it.
    const assigneeIds = [...new Set([...(intake.assignedUserIds ?? []), ...(intake.receivedById ? [intake.receivedById] : [])])].filter(
      (userId) => userId !== newCase.leadLawyerId,
    );
    if (assigneeIds.length > 0) {
      await this.prisma.caseAssignment.createMany({
        data: assigneeIds.map((userId) => ({
          caseId: newCase.id,
          userId,
          assignmentType: AssignmentType.BUDDY,
        })),
        skipDuplicates: true,
      });
    }

    return newCase;
  }

  private limitationEventCovers(
    eventId: string | null,
    caseDeadline: Date | null | undefined,
    intakeDeadline: Date,
  ): boolean {
    return !!eventId && !!caseDeadline && bangkokDayKey(caseDeadline) === bangkokDayKey(intakeDeadline);
  }

  private buildCaseDescription(intake: {
    description?: string | null;
    isOngoingElsewhere?: boolean;
    externalCaseNumber?: string | null;
    currentStageNote?: string | null;
  }): string | undefined {
    const parts = [intake.description ?? undefined];
    if (intake.isOngoingElsewhere) {
      parts.push(
        [
          'คดีนี้ดำเนินอยู่แล้วที่อื่นก่อนเข้าสำนักงาน:',
          intake.externalCaseNumber ? `หมายเลขคดีดำ: ${intake.externalCaseNumber}` : null,
          intake.currentStageNote ? `สถานะปัจจุบัน: ${intake.currentStageNote}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
      );
    }
    const combined = parts.filter(Boolean).join('\n\n');
    return combined || undefined;
  }

  private async attachToExistingCase(
    user: AuthUser,
    intake: {
      id: string;
      firmId: string;
      relatedCaseId: string | null;
      assignedUserIds: string[];
      deadlineDate: Date | null;
      title: string | null;
      matterType: string | null;
    },
    dto: ConvertToCaseDto,
  ) {
    const relatedCase = await this.prisma.case.findFirst({
      where: { id: intake.relatedCaseId!, firmId: user.firmId },
    });
    if (!relatedCase) {
      throw new BadRequestException('ไม่พบคดีที่เลือกไว้ในสำนักงานนี้');
    }

    const updatedCase = await this.prisma.case.update({
      where: { id: relatedCase.id },
      data: {
        limitationDeadline: relatedCase.limitationDeadline ?? intake.deadlineDate ?? undefined,
      },
    });
    const limitationEventId = await syncLimitationReminder(this.prisma, relatedCase.id);

    await this.prisma.intakePrecedentAnalysis.updateMany({
      where: { intakeId: intake.id },
      data: { caseId: relatedCase.id },
    });

    await this.carryIntakeOntoCase(intake.id, relatedCase.id);

    await this.prisma.task.updateMany({
      where: { intakeId: intake.id },
      data: { caseId: relatedCase.id, intakeId: null },
    });

    await this.prisma.intake.update({
      where: { id: intake.id },
      data: {
        status: 'CONVERTED' as any,
        statusChangedAt: new Date(),
        stage: IntakeStage.CLOSED as never,
        stageChangedAt: new Date(),
      },
    });

    const assigneeIds = (intake.assignedUserIds ?? []).filter(
      (userId) => userId !== relatedCase.leadLawyerId,
    );
    if (assigneeIds.length > 0) {
      await this.prisma.caseAssignment.createMany({
        data: assigneeIds.map((userId) => ({
          caseId: relatedCase.id,
          userId,
          assignmentType: AssignmentType.BUDDY,
        })),
        skipDuplicates: true,
      });
    }

    if (
      intake.deadlineDate &&
      !this.limitationEventCovers(limitationEventId, updatedCase.limitationDeadline, intake.deadlineDate)
    ) {
      await this.prisma.calendarEvent.create({
        data: {
          caseId: relatedCase.id,
          title: `ครบกำหนด: ${updatedCase.title}`,
          startAt: intake.deadlineDate,
          type: 'DEADLINE' as any,
        },
      });
    }

    await this.tasksService.create(user, relatedCase.id, {
      title: `เรื่องใหม่จาก Intake: ${intake.title ?? intake.matterType ?? 'ไม่ระบุ'}`,
      assigneeId: relatedCase.leadLawyerId,
      dueDate: intake.deadlineDate?.toISOString(),
    });

    return updatedCase;
  }

  /**
   * Move the intake's files onto the case.
   *
   * Files the lawyer uploaded for the AI to read live in the older
   * `IntakeAttachment` store, which has no link to a case — so they used to
   * disappear from view the moment the intake became one. They are adopted as
   * documents first, then every document is re-pointed at the case.
   */
  /** Files and e-mails gathered while taking the matter in follow it onto the case. */
  private async carryIntakeOntoCase(intakeId: string, caseId: string) {
    await this.documentsService.adoptIntakeAttachments(intakeId, caseId);
    await this.prisma.document.updateMany({
      where: { intakeId },
      data: { caseId, intakeId: null },
    });
    await this.prisma.intakeDocumentRequest.updateMany({
      where: { intakeId },
      data: { caseId, intakeId: null },
    });
    await this.prisma.emailThread.updateMany({
      where: { intakeId, caseId: null },
      data: { caseId, status: 'LINKED', caseUnlinkedAt: null },
    });
  }

  async listPortalSubmissions(user: AuthUser) {
    return this.prisma.portalIntakeSubmission.findMany({
      where: { client: { firmId: user.firmId }, intakeId: null, caseId: null, withdrawnByClient: false },
      include: {
        clientContact: { select: { name: true, email: true } },
        client: { select: { name: true } },
      },
      orderBy: { submittedAt: 'asc' },
    });
  }

  async convertPortalSubmission(
    user: AuthUser,
    submissionId: string,
    dto: ConvertPortalSubmissionDto,
  ) {
    const intake = await this.prisma.$transaction(async (tx) => {
      // Serialize conversion attempts for this submission, including retries.
      await tx.$queryRaw`SELECT "id" FROM "PortalIntakeSubmission" WHERE "id" = ${submissionId} FOR UPDATE`;
      const submission = await tx.portalIntakeSubmission.findFirst({
        where: { id: submissionId, client: { firmId: user.firmId } },
      });
      if (!submission) {
        throw new NotFoundException('ไม่พบเรื่องที่ลูกความส่งผ่านพอร์ทัลลูกความ');
      }
      if (submission.withdrawnByClient) {
        throw new BadRequestException('เรื่องนี้ถูกถอนโดยลูกความแล้ว');
      }
      if (submission.caseId && !submission.intakeId) {
        throw new BadRequestException('คำขอนี้เปิดเป็นคดีแล้ว');
      }
      if (submission.intakeId) {
        const existing = await tx.intake.findFirst({
          where: { id: submission.intakeId, firmId: user.firmId },
        });
        if (!existing) throw new NotFoundException('ไม่พบเรื่องรับที่เชื่อมไว้');
        return existing;
      }

      const intake = await tx.intake.create({
        data: {
          firmId: user.firmId,
          receivedById: user.id,
          receivedDate: new Date(),
          title: submission.title,
          description: submission.detail,
          referralChannel: ReferralChannel.PORTAL,
          clientId: submission.clientId,
          requestedResponseDate: submission.clientRequestedDate,
          deadlineDate: dto.officePlannedDate ? new Date(dto.officePlannedDate) : undefined,
          portalSubmissionId: submission.id,
        },
      });

      await tx.portalIntakeSubmission.update({
        where: { id: submission.id },
        data: { intakeId: intake.id },
      });
      return intake;
    });
    const legalCase = await this.openPreLitCase(user, await this.findOne(user, intake.id), {}, { recordOnly: true });
    await this.prisma.portalIntakeSubmission.update({ where: { id: submissionId }, data: { caseId: legalCase.id } });
    return { ...await this.prisma.intake.findUniqueOrThrow({ where: { id: intake.id } }), caseId: legalCase.id };
  }

  async uploadAttachment(user: AuthUser, intakeId: string, file: Express.Multer.File) {
    await this.findOne(user, intakeId);

    if (!file) {
      throw new BadRequestException('กรุณาแนบไฟล์');
    }
    if (file.mimetype !== 'application/pdf') {
      throw new BadRequestException('รองรับเฉพาะไฟล์ PDF เท่านั้น');
    }
    // Unreachable via the HTTP route today — Multer's own `limits.fileSize` (see
    // the controller's FileInterceptor config) rejects an oversized upload first.
    // Kept as defense-in-depth for any future direct/non-HTTP caller of this method.
    if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
      throw new BadRequestException('ไฟล์มีขนาดใหญ่เกิน 30MB');
    }

    const fileId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const key = path.posix.join('intake', intakeId, `${fileId}.pdf`);
    const storagePath = await this.fileStorage.put(key, file.buffer, file.mimetype, { firmId: user.firmId });

    return this.prisma.intakeAttachment.create({
      data: {
        intakeId,
        filename: decodeUploadFilename(file.originalname),
        storagePath,
        mimeType: file.mimetype,
        uploadedById: user.id,
      },
    });
  }

  async deleteAttachment(user: AuthUser, intakeId: string, attachmentId: string) {
    await this.findOne(user, intakeId);
    const attachment = await this.prisma.intakeAttachment.findFirst({
      where: { id: attachmentId, intakeId },
      include: { intake: { select: { firmId: true } } },
    });
    if (!attachment || attachment.intake.firmId !== user.firmId) {
      throw new NotFoundException('Attachment not found');
    }

    // The file may already be gone (manual cleanup, a prior partial failure,
    // a DB restored without its files). Never let that block removing the DB
    // row, or the attachment becomes permanently un-deletable.
    try {
      await this.fileStorage.delete(attachment.storagePath);
    } catch (err) {
      this.logger.warn(
        `Failed to remove attachment file ${attachment.storagePath}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    await this.prisma.intakeAttachment.delete({ where: { id: attachmentId } });
    return { deleted: true };
  }

}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * MS_PER_DAY);
}

function wholeDaysSince(from: Date | null | undefined, now = Date.now()): number | null {
  if (!from) return null;
  return Math.max(0, Math.floor((now - new Date(from).getTime()) / MS_PER_DAY));
}

/**
 * เติมอายุของเรื่องให้ทุกแถวในรายการ — เพราะคำถามของหน้า intake ไม่ใช่
 * "อยู่สถานะอะไร" แต่เป็น "ค้างมากี่วันแล้ว และเลยนัดติดตามไหม"
 */
export function withAging<
  T extends {
    createdAt: Date;
    statusChangedAt?: Date | null;
    stageChangedAt?: Date | null;
    nextFollowUpAt?: Date | null;
  },
>(intake: T) {
  const now = Date.now();
  return {
    ...intake,
    ageDays: wholeDaysSince(intake.createdAt, now) ?? 0,
    daysInStatus: wholeDaysSince(intake.statusChangedAt ?? intake.createdAt, now) ?? 0,
    daysInStage: wholeDaysSince(intake.stageChangedAt ?? intake.createdAt, now) ?? 0,
    followUpOverdueDays: intake.nextFollowUpAt
      ? Math.max(0, Math.floor((now - new Date(intake.nextFollowUpAt).getTime()) / MS_PER_DAY))
      : null,
  };
}
