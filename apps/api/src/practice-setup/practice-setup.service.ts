import { FirmRole, hasFirmCapability, isEligibleReviewer, partySide, PlaybookSide } from '@lawfirm/shared';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ActivityType,
  AuthUser,
  CARGO_CLAIM_PLAYBOOK_KEY,
  CARGO_CLAIM_PLAYBOOK_NAME,
  CARGO_CLAIM_PLAYBOOK_STEPS,
  CARGO_DOCUMENT_REQUIREMENTS,
  CargoPlaybookTemplate,
  CaseStage,
  CASE_STAGE_LABELS_TH,
  DeadlineDayBasis,
  DEFAULT_PLAYBOOKS,
  DEFAULT_OFFICE_ROUTINES,
  TaskRoutineDefinition,
  taskRoutineSnapshot,
} from '@lawfirm/shared';
import { PrismaService } from '../prisma/prisma.module';
import { NotificationCategory, Prisma } from '../generated/prisma';
import { CaseAccessService } from '../common/services/case-access.service';
import { AutomationLogService } from '../common/services/automation-log.service';
import { CaseFeedService } from '../common/services/case-feed.service';
import { DeadlineRulesService } from '../deadlines/deadline-rules.service';
import { AssignmentNotifierService } from '../notifications/assignment-notifier.service';
import { stagesToApply, stepMatchesSide, stepTaskTitle, stepTaskTitles } from './stage-scope';
import { assertCanAddCases } from '../common/plan-limits';
export interface ImportRow { clientName: string; caseRef: string; caseTitle: string }
export interface CheckedRow extends ImportRow { row: number; existingClientId: string | null; errors: string[] }
export interface Ledger { cases: { id: string; updatedAt: string }[]; clients: { id: string; updatedAt: string }[] }
export type FirmRoleStr = 'OWNER' | 'SENIOR_LAWYER' | 'LAWYER' | 'ASSISTANT';
export interface PlaybookStep {
  routine?: TaskRoutineDefinition;
  title: string;
  instructions: string;
  primaryRole?: FirmRoleStr;
  secondaryRole?: FirmRoleStr;
  stage?: CaseStage;
  offsetDays?: number;
  dayBasis?: 'CALENDAR' | 'BUSINESS';
  side?: PlaybookSide;
  requiresAttachment?: boolean;
}
export interface StageTaskProposal { title: string; description: string; dueDate: string | null; assigneeId: string | null; releaseName: string; requiresAttachment: boolean; routineSource?: { releaseId: string; stepIndex: number } }
export interface StageTaskInput { title: string; description?: string; dueDate?: string | null; assigneeId?: string | null; requiresAttachment?: boolean; routineSource?: { releaseId: string; stepIndex: number } }
const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value));

/**
 * Who a playbook step's task goes to: prefer the primary role, then the
 * secondary role, each restricted first to firm members already on the case
 * team before any firm member with that role — only when nobody in the
 * office holds either role does it fall back to the case's lead lawyer.
 */
export function resolveAssignee(params: {
  primaryRole?: string;
  secondaryRole?: string;
  firmMembers: { userId: string; role: string }[];
  teamIds: Set<string>;
  ownerId: string;
}): string {
  const pick = (role?: string) => {
    if (!role) return undefined;
    const withRole = params.firmMembers.filter((m) => m.role === role);
    return withRole.find((m) => params.teamIds.has(m.userId))?.userId ?? withRole[0]?.userId;
  };
  return pick(params.primaryRole) ?? pick(params.secondaryRole) ?? params.ownerId;
}
@Injectable()
export class PracticeSetupService {
  constructor(
    private prisma: PrismaService,
    private access: CaseAccessService,
    private automationLog: AutomationLogService,
    private deadlineRules: DeadlineRulesService,
    private assignmentNotifier: AssignmentNotifierService,
    private caseFeed: CaseFeedService,
  ) {}
  private owner(user: AuthUser) { if (!hasFirmCapability(user.firmRole, 'manageFirmContent')) throw new ForbiddenException('ไม่มีสิทธิ์จัดการเนื้อหาสำนักงาน / Insufficient permissions'); }
  async progress(user: AuthUser) {
    this.owner(user);
    const [members, clients, cases, invites, batches] = await Promise.all([
      this.prisma.firmMember.count({ where: { firmId: user.firmId } }), this.prisma.client.count({ where: { firmId: user.firmId } }), this.prisma.case.count({ where: { firmId: user.firmId } }),
      this.prisma.invitation.count({ where: { firmId: user.firmId, acceptedAt: null, expiresAt: { gt: new Date() } } }),
      this.prisma.dataImportBatch.findMany({ where: { firmId: user.firmId, kind: 'SETUP' }, select: { id: true, status: true, createdAt: true, committedAt: true, undoneAt: true }, orderBy: { createdAt: 'desc' }, take: 30 }),
    ]);
    return { members, clients, cases, invites, batches };
  }
  private async checkRows(user: AuthUser, rows: ImportRow[], db: Prisma.TransactionClient = this.prisma): Promise<CheckedRow[]> {
    const clients = await db.client.findMany({ where: { firmId: user.firmId }, select: { id: true, name: true } });
    const cases = await db.case.findMany({ where: { firmId: user.firmId, ownRef: { in: rows.map(r => r.caseRef.trim()) } }, select: { ownRef: true } });
    const seen = new Set<string>();
    return rows.map((raw, index) => {
      const row = { clientName: raw.clientName.trim(), caseRef: raw.caseRef.trim(), caseTitle: raw.caseTitle.trim() };
      const errors: string[] = [];
      if (!row.clientName) errors.push('ไม่มีชื่อลูกความ / Missing client name');
      if (!!row.caseRef !== !!row.caseTitle) errors.push('คดีต้องมีทั้งเลขอ้างอิงและชื่อ / Case needs a reference and title');
      if (row.caseRef && (seen.has(row.caseRef) || cases.some(c => c.ownRef === row.caseRef))) errors.push('เลขคดีซ้ำ / Duplicate case reference');
      if (row.caseRef) seen.add(row.caseRef);
      const matching = clients.filter(c => c.name.normalize('NFKC').toLowerCase() === row.clientName.normalize('NFKC').toLowerCase());
      if (matching.length > 1) errors.push('พบลูกความชื่อเดียวกันหลายราย กรุณาแก้ชื่อในระบบก่อน / Ambiguous existing client name');
      return { ...row, row: index + 1, errors, existingClientId: matching.length === 1 ? matching[0].id : null };
    });
  }
  async previewImport(user: AuthUser, rows: ImportRow[]) {
    this.owner(user); const checked = await this.checkRows(user, rows);
    const batch = await this.prisma.dataImportBatch.create({ data: { firmId: user.firmId, createdById: user.id, rows: json(checked) } });
    return { id: batch.id, rows: checked, canCommit: checked.every(r => !r.errors.length) };
  }
  async commitImport(user: AuthUser, id: string) {
    this.owner(user);
    return this.prisma.$transaction(async db => {
      await db.$queryRaw`SELECT "id" FROM "Firm" WHERE "id" = ${user.firmId} FOR UPDATE`;
      const batch = await db.dataImportBatch.findFirst({ where: { id, firmId: user.firmId, kind: 'SETUP' } });
      if (!batch) throw new NotFoundException('Batch unavailable');
      if (batch.status === 'COMMITTED') return { id, status: batch.status, ledger: batch.ledger };
      if (batch.status !== 'PREVIEW') throw new ConflictException('Batch is no longer a preview');
      const original = batch.rows as unknown as CheckedRow[];
      const rows = await this.checkRows(user, original, db);
      if (rows.some((r, i) => r.errors.length || r.existingClientId !== original[i].existingClientId)) throw new ConflictException('ข้อมูลเปลี่ยนหรือมีแถวผิด กรุณาตรวจตัวอย่างใหม่ / Data changed; preview again');
      await assertCanAddCases(db, user.firmId, rows.filter((r) => r.caseRef).length);
      const ledger: Ledger = { cases: [], clients: [] }; const newClients = new Map<string, string>();
      for (const r of rows) {
        const nameKey = r.clientName.normalize('NFKC').toLowerCase();
        let clientId = r.existingClientId ?? newClients.get(nameKey);
        if (!clientId) { const client = await db.client.create({ data: { firmId: user.firmId, name: r.clientName } }); clientId = client.id; newClients.set(nameKey, client.id); ledger.clients.push({ id: client.id, updatedAt: client.updatedAt.toISOString() }); }
        // Intentionally exempt from the conflict gate (spec L6): this bulk-imports matters the firm already holds.
        if (r.caseRef) { const c = await db.case.create({ data: { firmId: user.firmId, clientId, clientName: r.clientName, ownRef: r.caseRef, folderId: r.caseRef, title: r.caseTitle, leadLawyerId: user.id, stageTasksHandledFor: CaseStage.PRE_LITIGATION } }); ledger.cases.push({ id: c.id, updatedAt: c.updatedAt.toISOString() }); }
      }
      await db.dataImportBatch.update({ where: { id }, data: { status: 'COMMITTED', committedAt: new Date(), ledger: json(ledger) } });
      await db.auditLog.create({ data: { firmId: user.firmId, userId: user.id, action: 'DATA_IMPORT_COMMITTED', metadata: { batchId: id, caseCount: ledger.cases.length, clientCount: ledger.clients.length } } });
      return { id, status: 'COMMITTED', ledger };
    }, { timeout: 30000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
  async undoImport(user: AuthUser, id: string) {
    this.owner(user);
    return this.prisma.$transaction(async db => {
      await db.$queryRaw`SELECT "id" FROM "Firm" WHERE "id" = ${user.firmId} FOR UPDATE`;
      const batch = await db.dataImportBatch.findFirst({ where: { id, firmId: user.firmId, kind: 'SETUP' } });
      if (!batch) throw new NotFoundException('Batch unavailable');
      if (batch.status === 'UNDONE') return { undone: true };
      if (batch.status !== 'COMMITTED' || !batch.ledger) throw new BadRequestException('Only a committed batch can be undone');
      const ledger = batch.ledger as unknown as Ledger;
      for (const item of ledger.cases) {
        await db.$queryRaw`SELECT "id" FROM "Case" WHERE "id" = ${item.id} FOR UPDATE`;
        const c = await db.case.findFirst({ where: { id: item.id, firmId: user.firmId }, include: { _count: true } });
        if (!c || c.updatedAt.toISOString() !== item.updatedAt || Object.values(c._count).some(n => n > 0)) throw new ConflictException('คดีที่นำเข้าถูกแก้หรือมีงานต่อแล้ว ยกเลิกการนำเข้าชุดนี้ไม่ได้ / Imported case changed or has dependent records');
      }
      await db.case.deleteMany({ where: { firmId: user.firmId, id: { in: ledger.cases.map(c => c.id) } } });
      for (const item of ledger.clients) {
        await db.$queryRaw`SELECT "id" FROM "Client" WHERE "id" = ${item.id} FOR UPDATE`;
        const c = await db.client.findFirst({ where: { id: item.id, firmId: user.firmId }, include: { _count: true } });
        if (!c || c.updatedAt.toISOString() !== item.updatedAt || Object.values(c._count).some(n => n > 0)) throw new ConflictException('ลูกความที่นำเข้าถูกแก้หรือใช้งานแล้ว ยกเลิกการนำเข้าชุดนี้ไม่ได้ / Imported client changed or is in use');
      }
      await db.client.deleteMany({ where: { firmId: user.firmId, id: { in: ledger.clients.map(c => c.id) } } });
      await db.dataImportBatch.update({ where: { id }, data: { status: 'UNDONE', undoneAt: new Date() } });
      await db.auditLog.create({ data: { firmId: user.firmId, userId: user.id, action: 'DATA_IMPORT_UNDONE', metadata: { batchId: id } } });
      return { undone: true };
    }, { timeout: 30000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
  /**
   * Seeds the built-in playbook for each default case type the firm has not
   * covered yet. It links to the firm's case type by current or legacy name;
   * a firm with neither still gets the playbook, unlinked, to link by hand. A
   * case type that already has any playbook linked is left alone, and a default
   * once seeded is never re-seeded (its templateKey stays on v1 even after the
   * firm republishes it under its own edits).
   */
  async ensureDefaultPlaybooks(user: AuthUser) {
    const [releases, caseTypes] = await Promise.all([
      this.prisma.playbookRelease.findMany({ where: { firmId: user.firmId }, select: { templateKey: true, caseTypeId: true } }),
      this.prisma.caseType.findMany({ where: { firmId: user.firmId, name: { in: DEFAULT_PLAYBOOKS.flatMap((p) => p.caseTypeNames) } }, select: { id: true, name: true } }),
    ]);
    const data = [...DEFAULT_PLAYBOOKS, ...DEFAULT_OFFICE_ROUTINES].flatMap((p) => {
      if (releases.some((r) => r.templateKey === p.key)) return [];
      const caseType = p.caseTypeNames.map((name) => caseTypes.find((c) => c.name === name)).find(Boolean);
      if (caseType && releases.some((r) => r.caseTypeId === caseType.id)) return [];
      return [{ firmId: user.firmId, name: p.name, workType: p.name, caseTypeId: caseType?.id ?? null, templateKey: p.key, steps: json(p.steps), version: 1, publishedById: user.id }];
    });
    if (data.length) await this.prisma.playbookRelease.createMany({ data, skipDuplicates: true });
  }
  /** Also seeds the Cargo Claim playbook, which otherwise only appears once cargo claim is first turned on for a case. */
  async listPlaybooks(user: AuthUser) { await this.ensureDefaultPlaybooks(user); await this.ensureCargoPlaybook(user); return this.prisma.playbookRelease.findMany({ where: { firmId: user.firmId }, orderBy: [{ name: 'asc' }, { version: 'desc' }], take: 200 }); }
  async publish(user: AuthUser, dto: { name: string; caseTypeId?: string; templateKey?: string; cargoTemplate?: CargoPlaybookTemplate; steps: PlaybookStep[] }) {
    this.owner(user);
    if (!dto.name.trim() || !dto.steps.length || dto.steps.some((s) => !s.title.trim())) throw new BadRequestException('ใส่ชื่อชุดงานและชื่อทุกขั้นตอน / Name and step titles are required');
    for (const [index, step] of dto.steps.entries()) {
      if (!step.routine) continue;
      if (!step.instructions?.trim()) throw new BadRequestException('งานประจำต้องมีวิธีทำให้คนใหม่ทำตามได้');
      try { taskRoutineSnapshot({ id: '', name: dto.name, version: 1 }, index, step.routine); }
      catch (e) { throw new BadRequestException((e as Error).message); }
    }
    if (dto.templateKey === CARGO_CLAIM_PLAYBOOK_KEY) {
      const requirements = dto.cargoTemplate?.requirements ?? [];
      if (!requirements.length || requirements.some((item) => !item.code.trim() || !item.label.trim()) || new Set(requirements.map((item) => item.code)).size !== requirements.length) {
        throw new BadRequestException('ชุดงานคดี Cargo: รายการเอกสารต้องมีชื่อ และรหัสต้องไม่ซ้ำกัน');
      }
    } else if (dto.cargoTemplate) {
      throw new BadRequestException('Cargo template requires the Cargo Claim template key');
    }
    if (dto.caseTypeId && !(await this.prisma.caseType.count({ where: { id: dto.caseTypeId, firmId: user.firmId } }))) throw new BadRequestException('ไม่พบประเภทคดีนี้ในสำนักงาน / Case type not found in this firm');
    return this.prisma.$transaction(async db => {
      await db.$queryRaw`SELECT "id" FROM "Firm" WHERE "id" = ${user.firmId} FOR UPDATE`;
      const previous = await db.playbookRelease.findFirst({
        where: dto.templateKey
          ? { firmId: user.firmId, templateKey: dto.templateKey }
          : { firmId: user.firmId, name: dto.name.trim() },
        orderBy: { version: 'desc' },
      });
      // workType is a legacy required column, kept as a mirror of the
      // playbook's own name (its "work type") — caseTypeId is a separate,
      // optional link used only to auto-suggest this playbook on a case.
      const release = await db.playbookRelease.create({ data: { firmId: user.firmId, name: dto.name.trim(), workType: dto.name.trim(), caseTypeId: dto.caseTypeId ?? null, templateKey: dto.templateKey ?? null, cargoTemplate: dto.cargoTemplate ? json(dto.cargoTemplate) : undefined, steps: json(dto.steps), version: (previous?.version ?? 0) + 1, publishedById: user.id } });
      await db.auditLog.create({ data: { firmId: user.firmId, userId: user.id, action: 'PLAYBOOK_PUBLISHED', metadata: { releaseId: release.id, version: release.version } } }); return release;
    });
  }
  async ensureCargoPlaybook(user: AuthUser) {
    return this.prisma.$transaction(async db => {
      await db.$queryRaw`SELECT "id" FROM "Firm" WHERE "id" = ${user.firmId} FOR UPDATE`;
      const existing = await db.playbookRelease.findFirst({
        where: { firmId: user.firmId, templateKey: CARGO_CLAIM_PLAYBOOK_KEY },
        orderBy: { version: 'desc' },
      });
      if (existing) return existing;
      const template: CargoPlaybookTemplate = {
        requirements: CARGO_DOCUMENT_REQUIREMENTS.map((item) => ({ ...item })),
      };
      const release = await db.playbookRelease.create({
        data: {
          firmId: user.firmId,
          name: CARGO_CLAIM_PLAYBOOK_NAME,
          workType: CARGO_CLAIM_PLAYBOOK_NAME,
          templateKey: CARGO_CLAIM_PLAYBOOK_KEY,
          cargoTemplate: json(template),
          steps: json(CARGO_CLAIM_PLAYBOOK_STEPS),
          version: 1,
          publishedById: user.id,
        },
      });
      await db.auditLog.create({
        data: { firmId: user.firmId, userId: user.id, action: 'CARGO_PLAYBOOK_CREATED', metadata: { releaseId: release.id, version: 1 } },
      });
      return release;
    });
  }
  async previewPlaybook(user: AuthUser, caseId: string, releaseId: string, db: Prisma.TransactionClient = this.prisma) {
    const [c, release] = await Promise.all([db.case.findFirst({ where: { id: caseId, ...this.access.getCaseFilterForUser(user) } }), db.playbookRelease.findFirst({ where: { id: releaseId, firmId: user.firmId } })]);
    if (!c || !release) throw new NotFoundException('Case or playbook unavailable');
    if (c.status === 'CLOSED') throw new BadRequestException('Case is closed');
    const existing = await db.appliedPlaybook.findUnique({ where: { caseId_releaseId: { caseId, releaseId } } });
    const steps = release.steps as unknown as PlaybookStep[];
    return { release, existing, ownerId: c.leadLawyerId, steps };
  }
  async applyPlaybook(user: AuthUser, caseId: string, releaseId: string) {
    return this.prisma.$transaction(async db => {
      await db.$queryRaw`SELECT "id" FROM "Case" WHERE "id" = ${caseId} FOR UPDATE`;
      const preview = await this.previewPlaybook(user, caseId, releaseId, db);
      if (preview.existing) return { applied: preview.existing, perAssignee: new Map<string, number>(), ownRef: '' };
      const [team, firmMembers, theCase] = await Promise.all([
        db.caseAssignment.findMany({ where: { caseId }, select: { userId: true } }),
        db.firmMember.findMany({ where: { firmId: user.firmId }, select: { userId: true, role: true } }),
        db.case.findFirst({ where: { id: caseId } }),
      ]);
      const teamIds = new Set([preview.ownerId, ...team.map(t => t.userId)]);
      const side = partySide(theCase?.partyRole);
      const inScope = new Set<string>(stagesToApply(theCase?.stage));
      const scopedSteps = preview.steps.filter((s) => (!s.stage || inScope.has(s.stage)) && stepMatchesSide(s, side));
      const applyDay = new Date();
      const holidays = await this.deadlineRules.loadHolidays(applyDay, Math.max(0, ...scopedSteps.map((s) => s.offsetDays ?? 0)), db);
      const dueDateOf = (step: PlaybookStep) => step.offsetDays == null ? null
        : new Date(`${this.deadlineRules.computeDueDate(applyDay, step.offsetDays, (step.dayBasis ?? 'CALENDAR') as DeadlineDayBasis, holidays)}T00:00:00.000Z`);
      const perAssignee = new Map<string, number>();
      const count = (assigneeId: string) => { if (assigneeId !== user.id) perAssignee.set(assigneeId, (perAssignee.get(assigneeId) ?? 0) + 1); };
      const routineFields = (step: PlaybookStep, assigneeId: string) => {
        if (!step.routine) return {};
        const leadRole = firmMembers.find(m => m.userId === preview.ownerId)?.role;
        const reviewerId = (preview.ownerId && isEligibleReviewer({ role: leadRole, userId: preview.ownerId, caseLeadId: preview.ownerId, assigneeId }) ? preview.ownerId : undefined)
          ?? firmMembers.find(m => m.userId !== assigneeId && ['OWNER', 'SENIOR_LAWYER'].includes(m.role))?.userId;
        if (!reviewerId) throw new BadRequestException('งานประจำต้องมีผู้ตรวจอีกคนที่เป็นเจ้าของสำนักงานหรือทนายอาวุโส');
        return { routine: json(taskRoutineSnapshot(preview.release, preview.steps.indexOf(step), step.routine)), requiresReview: true, reviewerId };
      };
      const taskIds: string[] = [];

      // Group steps by stage
      const stageGroups = new Map<CaseStage | undefined, PlaybookStep[]>();
      for (const step of scopedSteps) {
        if (!stageGroups.has(step.stage)) stageGroups.set(step.stage, []);
        stageGroups.get(step.stage)!.push(step);
      }

      // Process each stage group
      for (const [stage, steps] of stageGroups) {
        if (stage) {
          // Reuse only a stage group (titled with the stage name). A real task that merely carries the stage
          // label — e.g. the case's starter task — must not swallow the set's steps as its subtasks.
          let parent = await db.task.findFirst({
            where: { caseId, parentId: null, title: CASE_STAGE_LABELS_TH[stage], labels: { has: `stage:${stage}` }, status: { not: 'DONE' } },
          });

          if (!parent) {
            parent = await db.task.create({
              data: {
                firmId: user.firmId,
                caseId,
                title: CASE_STAGE_LABELS_TH[stage],
                assigneeId: preview.ownerId,
                createdById: user.id,
                labels: [`stage:${stage}`, `playbook:${releaseId}`],
              },
            });
            taskIds.push(parent.id);
          }

          // Create subtasks
          for (const step of steps) {
            const assigneeId = resolveAssignee({ primaryRole: step.primaryRole, secondaryRole: step.secondaryRole, firmMembers, teamIds, ownerId: preview.ownerId });
            const subtask = await db.task.create({
              data: {
                firmId: user.firmId,
                caseId,
                title: stepTaskTitle(step, side),
                description: step.instructions,
                dueDate: dueDateOf(step),
                requiresAttachment: step.requiresAttachment ?? false,
                ...routineFields(step, assigneeId),
                assignedAt: new Date(),
                assigneeId,
                createdById: user.id,
                parentId: parent.id,
                labels: [`stage:${stage}`, `playbook:${releaseId}`],
              },
            });
            taskIds.push(subtask.id);
            count(assigneeId);
          }
        } else {
          // No stage: create flat tasks
          for (const step of steps) {
            const assigneeId = resolveAssignee({ primaryRole: step.primaryRole, secondaryRole: step.secondaryRole, firmMembers, teamIds, ownerId: preview.ownerId });
            const task = await db.task.create({
              data: {
                firmId: user.firmId,
                caseId,
                title: stepTaskTitle(step, side),
                description: step.instructions,
                dueDate: dueDateOf(step),
                requiresAttachment: step.requiresAttachment ?? false,
                ...routineFields(step, assigneeId),
                assignedAt: new Date(),
                assigneeId,
                createdById: user.id,
                labels: [`playbook:${releaseId}`],
              },
            });
            taskIds.push(task.id);
            count(assigneeId);
          }
        }
      }

      const applied = await db.appliedPlaybook.create({ data: { caseId, releaseId, startDate: new Date(), taskIds, appliedById: user.id } });
      await db.auditLog.create({ data: { firmId: user.firmId, userId: user.id, action: 'PLAYBOOK_APPLIED', metadata: { caseId, releaseId, taskIds } } });
      return { applied, perAssignee, ownRef: theCase?.ownRef ?? '' };
    }).then(async ({ applied, perAssignee, ownRef }) => {
      await this.automationLog.record({ firmId: user.firmId, automation: 'playbook-apply', trigger: { caseId, releaseId, by: user.id }, result: { taskIds: applied.taskIds } });
      for (const [assigneeId, n] of perAssignee) {
        try {
          await this.assignmentNotifier.notifyAssigned({
            firmId: user.firmId,
            userIds: [assigneeId],
            actorUserId: user.id,
            category: NotificationCategory.TASK,
            summaryText: `ได้รับ ${n} งานใหม่จาก SOP คดี ${ownRef}`,
            entityPath: `/cases/${caseId}`,
          });
        } catch {
          // Notices never fail the apply that triggered them.
        }
      }
      return applied;
    });
  }

  /**
   * Steps due for a stage, drawn from every release already applied to the case
   * plus the latest version of each release matching the case's case type —
   * deduped by title so an applied release and its own case-type release don't
   * double up the same step.
   */
  async proposeStageTasks(user: AuthUser, caseId: string, stage: CaseStage, today: Date = new Date()): Promise<StageTaskProposal[]> {
    const c = await this.prisma.case.findFirst({ where: { id: caseId, ...this.access.getCaseFilterForUser(user) } });
    if (!c) throw new NotFoundException('Case not found');
    await this.ensureDefaultPlaybooks(user);
    const side = partySide(c.partyRole);

    const [applied, byCaseType] = await Promise.all([
      this.prisma.appliedPlaybook.findMany({ where: { caseId }, include: { release: true } }),
      this.prisma.playbookRelease.findMany({ where: { firmId: user.firmId, caseTypeId: c.caseTypeId } }),
    ]);
    const latestByName = new Map<string, (typeof byCaseType)[number]>();
    for (const r of byCaseType) {
      const existing = latestByName.get(r.name);
      if (!existing || r.version > existing.version) latestByName.set(r.name, r);
    }
    const releases = [...applied.map((a) => a.release), ...latestByName.values()];

    const stepsByTitle = new Map<string, { step: PlaybookStep; releaseName: string; routineSource?: { releaseId: string; stepIndex: number } }>();
    for (const release of releases) {
      for (const step of release.steps as unknown as PlaybookStep[]) {
        const title = stepTaskTitle(step, side);
        if (step.stage !== stage || !stepMatchesSide(step, side) || stepsByTitle.has(title)) continue;
        stepsByTitle.set(title, { step, releaseName: release.name, ...(step.routine ? { routineSource: { releaseId: release.id, stepIndex: (release.steps as unknown as PlaybookStep[]).indexOf(step) } } : {}) });
      }
    }
    // อย่าเสนองานที่มีอยู่แล้วในคดี ไม่ว่าจะสร้างจากขั้นนี้ (stage:<STAGE>) หรือจากการใช้ playbook (playbook:<releaseId>)
    // Tasks made before the bracket merge carry the older title form; both count as already there.
    const alias = new Map<string, string>();
    for (const [title, { step }] of stepsByTitle) for (const known of stepTaskTitles(step, side)) alias.set(known, title);
    const existing = await this.prisma.task.findMany({ where: { caseId, title: { in: [...alias.keys()] } }, select: { title: true } });
    for (const t of existing) stepsByTitle.delete(alias.get(t.title) ?? t.title);
    if (!stepsByTitle.size) return [];

    const [team, firmMembers] = await Promise.all([
      this.prisma.caseAssignment.findMany({ where: { caseId }, select: { userId: true } }),
      this.prisma.firmMember.findMany({ where: { firmId: user.firmId }, select: { userId: true, role: true } }),
    ]);
    const teamIds = new Set([c.leadLawyerId, ...team.map((t) => t.userId)]);

    return Promise.all(
      [...stepsByTitle.values()].map(async ({ step, releaseName, routineSource }) => ({
        title: stepTaskTitle(step, side),
        description: step.instructions,
        requiresAttachment: step.requiresAttachment ?? false,
        dueDate:
          step.offsetDays == null
            ? null
            : this.deadlineRules.computeDueDate(
                today,
                step.offsetDays,
                (step.dayBasis ?? 'CALENDAR') as DeadlineDayBasis,
                await this.deadlineRules.loadHolidays(today, step.offsetDays, this.prisma),
              ),
        assigneeId: resolveAssignee({ primaryRole: step.primaryRole, secondaryRole: step.secondaryRole, firmMembers, teamIds, ownerId: c.leadLawyerId }),
        releaseName,
        ...(routineSource ? { routineSource } : {}),
      })),
    );
  }

  /** Creates the confirmed subset of a stage's proposed tasks and notifies their assignees. */
  async createStageTasks(user: AuthUser, caseId: string, stage: CaseStage, tasks: StageTaskInput[]): Promise<{ created: number; taskIds: string[]; parentId: string }> {
    const c = await this.prisma.case.findFirst({ where: { id: caseId, ...this.access.getCaseFilterForUser(user) } });
    if (!c) throw new NotFoundException('Case not found');

    const assigneeIds = [...new Set(tasks.map((t) => t.assigneeId).filter((id): id is string => !!id))];
    if (assigneeIds.length) {
      const members = await this.prisma.firmMember.findMany({ where: { role: { not: FirmRole.EXTERNAL }, firmId: user.firmId, userId: { in: assigneeIds } }, select: { userId: true } });
      const memberIds = new Set(members.map((m) => m.userId));
      if (assigneeIds.some((id) => !memberIds.has(id))) throw new BadRequestException('ผู้รับผิดชอบต้องเป็นสมาชิกสำนักงาน / Assignee must be a firm member of this case');
    }

    // Resolve only explicit SOP references; a similar task title never turns ordinary work into a routine.
    const routineMembers = tasks.some(t => t.routineSource) ? await this.prisma.firmMember.findMany({ where: { firmId: user.firmId }, select: { userId: true, role: true } }) : [];
    const requirements = await Promise.all(tasks.map(async task => {
      if (!task.routineSource) return {};
      const release = await this.prisma.playbookRelease.findFirst({ where: { id: task.routineSource.releaseId, firmId: user.firmId } });
      const step = (release?.steps as unknown as PlaybookStep[])?.[task.routineSource.stepIndex];
      if (!release || !step?.routine || step.stage !== stage || !task.assigneeId) throw new BadRequestException('เลือกงานประจำจากชุดงานของขั้นนี้ และระบุผู้ทำงาน');
      const leadRole = routineMembers.find(m => m.userId === c.leadLawyerId)?.role;
      const reviewerId = (c.leadLawyerId && isEligibleReviewer({ role: leadRole, userId: c.leadLawyerId, caseLeadId: c.leadLawyerId, assigneeId: task.assigneeId }) ? c.leadLawyerId : undefined)
        ?? routineMembers.find(m => m.userId !== task.assigneeId && ['OWNER', 'SENIOR_LAWYER'].includes(m.role))?.userId;
      if (!reviewerId) throw new BadRequestException('งานประจำต้องมีผู้ตรวจอีกคน');
      return { routine: json(taskRoutineSnapshot(release, task.routineSource.stepIndex, step.routine)), description: step.instructions, requiresReview: true, reviewerId, assignedAt: new Date() };
    }));

    // Reuse only the stage group itself, never a real task that carries the stage label.
    let parent = await this.prisma.task.findFirst({
      where: {
        caseId,
        parentId: null,
        title: CASE_STAGE_LABELS_TH[stage],
        labels: { has: `stage:${stage}` },
        status: { not: 'DONE' },
      },
    });

    if (!parent) {
      parent = await this.prisma.task.create({
        data: {
          firmId: user.firmId,
          caseId,
          title: CASE_STAGE_LABELS_TH[stage],
          assigneeId: c.leadLawyerId,
          createdById: user.id,
          labels: [`stage:${stage}`],
        },
      });
    }

    // Create subtasks
    const created = await Promise.all(
      tasks.map((t, index) =>
        this.prisma.task.create({
          data: {
            firmId: user.firmId,
            caseId,
            title: t.title.trim(),
            description: t.description ?? null,
            ...requirements[index],
            requiresAttachment: t.requiresAttachment ?? false,
            dueDate: t.dueDate ? new Date(t.dueDate) : null,
            assigneeId: t.assigneeId ?? null,
            createdById: user.id,
            parentId: parent.id,
            labels: [`stage:${stage}`],
          },
        }),
      ),
    );
    await this.prisma.case.update({ where: { id: caseId }, data: { stageTasksHandledFor: stage } });

    const taskIds = created.map((t) => t.id);

    // Notify: all subtask assignees + lead lawyer (if new parent), excluding actor
    const notifySet = new Set<string>();
    created.forEach((t) => {
      if (t.assigneeId && t.assigneeId !== user.id) notifySet.add(t.assigneeId);
    });
    if (parent.createdById === user.id && parent.assigneeId && parent.assigneeId !== user.id) notifySet.add(parent.assigneeId);

    if (notifySet.size) {
      try {
        await this.assignmentNotifier.notifyAssigned({
          category: NotificationCategory.TASK,
          firmId: user.firmId,
          userIds: [...notifySet],
          actorUserId: user.id,
          summaryText: `งานใหม่จากขั้น ${stage}: ${taskIds.length} งาน`,
          entityPath: `/cases/${caseId}?tab=tasks`,
        });
      } catch {
        // LINE sends never fail the mutation that triggered them.
      }
    }

    await this.caseFeed.log({ caseId, userId: user.id, type: ActivityType.TASK, title: `สร้าง ${taskIds.length} งานจากขั้นคดี` });

    return { created: taskIds.length, taskIds, parentId: parent.id };
  }

  /** ผู้ใช้เลือกไม่สร้างงานแนะนำของขั้นนี้ — ซ่อนแถบงานแนะนำจนกว่าคดีจะเปลี่ยนขั้น */
  async dismissStageTasks(user: AuthUser, caseId: string, stage: CaseStage): Promise<{ dismissed: true }> {
    const c = await this.prisma.case.findFirst({ where: { id: caseId, ...this.access.getCaseFilterForUser(user) } });
    if (!c) throw new NotFoundException('Case not found');
    await this.prisma.case.update({ where: { id: caseId }, data: { stageTasksHandledFor: stage } });
    return { dismissed: true };
  }
}
