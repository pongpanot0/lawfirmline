import { assertFirmRefs } from '../common/firm-refs';
import { resolveTemplate } from '../document-templates/document-templates.service';
import { lineActions } from '../notifications/line-actions';
import { Injectable, ForbiddenException, NotFoundException, BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { AuthUser, ExpenseClaimStatus, ExpenseStatus, hasFirmCapability, computeInvoiceTotals } from '@lawfirm/shared';
import { InvoiceStatus, NotificationCategory, Prisma, TaxClass } from '../generated/prisma';
import { PrismaService } from '../prisma/prisma.module';
import { PettyCashService } from './petty-cash.service';
import { CashAdvanceService } from './cash-advance.service';
import { CaseAccessService } from '../common/services/case-access.service';
import { FileStorageService } from '../common/services/file-storage.service';
import { AssignmentNotifierService } from '../notifications/assignment-notifier.service';
import { randomUUID } from 'crypto';
import { settledAmount } from './settlement';
import { PAID_FROM_CLIENT_MONEY, unbilledExpenseWhere, unbilledTimeWhere } from './unbilled';
import {
  CreateTimeEntryDto,
  UpdateTimeEntryDto,
  CreateExpenseDto,
  CreateStandaloneExpenseDto,
  CreateInvoiceDto,
  UpdateExpenseStatusDto,
  UpdateExpenseClaimStatusDto,
} from './dto/billing.dto';

const RECEIPT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private prisma: PrismaService,
    private pettyCash: PettyCashService,
    private cashAdvance: CashAdvanceService,
    private caseAccess: CaseAccessService,
    private config: ConfigService,
    private fileStorage: FileStorageService,
    private assignmentNotifier: AssignmentNotifierService,
  ) {}

  private decodeOriginalFilename(originalname: string): string {
    return Buffer.from(originalname, 'latin1').toString('utf8');
  }

  private getFileBuffer(file: Express.Multer.File): Buffer {
    if (file.buffer) return file.buffer;
    if (file.path) return fs.readFileSync(file.path);
    throw new BadRequestException('Uploaded file is empty');
  }

  private assertReceiptFile(file: Express.Multer.File) {
    if (!RECEIPT_MIME_TYPES.has(file.mimetype)) {
      throw new BadRequestException('Receipt must be a JPEG, PNG, WebP, GIF, or PDF file');
    }
  }

  private async attachReceipt(expenseId: string, file: Express.Multer.File, firmId: string) {
    this.assertReceiptFile(file);
    const filename = this.decodeOriginalFilename(file.originalname);
    const ext = path.extname(filename);
    const key = path.posix.join('expenses', expenseId, `receipt${ext || ''}`);
    const storagePath = await this.fileStorage.put(key, this.getFileBuffer(file), file.mimetype, { firmId, enforce: false });
    await this.prisma.expense.update({
      where: { id: expenseId },
      data: {
        receiptFilename: filename,
        receiptStoragePath: storagePath,
        receiptMimeType: file.mimetype,
      },
    });
  }

  private expenseInclude = {
    user: { select: { id: true, firstName: true, lastName: true, role: true } },
    paidBy: { select: { id: true, firstName: true, lastName: true } },
    case: { select: { id: true, ownRef: true, title: true, courtName: true } },
    paidFromAdvance: { select: { id: true, issuedById: true } },
    writtenOffBy: { select: { id: true, firstName: true, lastName: true } },
  };

  private claimInclude = {
    submittedBy: { select: { id: true, firstName: true, lastName: true } },
    reviewedBy: { select: { id: true, firstName: true, lastName: true } },
    paidBy: { select: { id: true, firstName: true, lastName: true } },
    expenses: {
      include: this.expenseInclude,
      orderBy: { date: 'desc' as const },
    },
  };

  private summarizeClaim<T extends {
    id: string;
    status: string;
    submittedAt: Date;
    reviewedAt: Date | null;
    paidAt: Date | null;
    submittedBy: { id: string; firstName: string; lastName: string };
    expenses: Array<{
      id: string;
      amount: number;
      receiptFilename: string | null;
      case: { id: string; ownRef: string; title: string } | null;
    }>;
  }>(claim: T) {
    const caseMap = new Map<string, { id: string; ownRef: string; title: string }>();
    for (const expense of claim.expenses) {
      if (expense.case) caseMap.set(expense.case.id, expense.case);
    }
    return {
      id: claim.id,
      status: claim.status,
      submittedAt: claim.submittedAt,
      reviewedAt: claim.reviewedAt,
      paidAt: claim.paidAt,
      submittedBy: claim.submittedBy,
      totalAmount: claim.expenses.reduce((sum, e) => sum + e.amount, 0),
      itemCount: claim.expenses.length,
      receiptCount: claim.expenses.filter((e) => e.receiptFilename).length,
      cases: [...caseMap.values()],
      expenses: claim.expenses,
    };
  }

  private getFirmExpenseFilter(firmId: string) {
    return {
      OR: [
        { case: { firmId } },
        { caseId: null, user: { firmMembers: { some: { firmId } } } },
      ],
    };
  }

  /**
   * Drafts stay private to the author until they submit to the owner.
   * Owners see every submitted firm claim; lawyers see only their own rows.
   */
  private getExpenseVisibilityFilter(user: AuthUser) {
    const firmFilter = this.getFirmExpenseFilter(user.firmId);
    if (!hasFirmCapability(user.firmRole, 'approveExpenses')) {
      return { AND: [firmFilter, { userId: user.id }] };
    }
    return {
      AND: [
        firmFilter,
        {
          OR: [{ status: { not: ExpenseStatus.DRAFT } }, { userId: user.id }],
        },
      ],
    };
  }

  async getExpenseSummary(caseId: string) {
    const [approved, legalCase, timeEntries, invoices] = await Promise.all([
      this.prisma.expense.aggregate({
        where: { caseId, status: { in: ['APPROVED', 'PAID'] } },
        _sum: { amount: true },
      }),
      this.prisma.case.findUnique({
        where: { id: caseId },
        select: { estimatedFee: true },
      }),
      this.prisma.timeEntry.findMany({
        where: { caseId, billable: true, writtenOffAt: null },
        select: { hours: true, rate: true },
      }),
      this.prisma.invoice.aggregate({
        where: { caseId },
        _sum: { totalAmount: true },
      }),
    ]);

    const expenses = approved._sum.amount ?? 0;
    const timeRevenue = timeEntries.reduce((sum, e) => sum + e.hours * e.rate, 0);
    const invoiceRevenue = invoices._sum.totalAmount ?? 0;
    const { revenue } = this.resolveCaseRevenue(
      legalCase?.estimatedFee,
      timeRevenue,
      invoiceRevenue,
    );

    return {
      totalSpent: expenses,
      revenue,
      profit: revenue - expenses,
    };
  }

  private resolveCaseRevenue(
    estimatedFee: number | null | undefined,
    timeRevenue: number,
    invoiceRevenue: number,
  ): { revenue: number; revenueSource: 'estimated' | 'time' | 'invoice' | 'none' } {
    if (estimatedFee != null && estimatedFee > 0) {
      return { revenue: estimatedFee, revenueSource: 'estimated' };
    }
    if (timeRevenue > 0) {
      return { revenue: timeRevenue, revenueSource: 'time' };
    }
    if (invoiceRevenue > 0) {
      return { revenue: invoiceRevenue, revenueSource: 'invoice' };
    }
    return { revenue: 0, revenueSource: 'none' };
  }

  async getCaseProfits(user: AuthUser) {
    const caseFilter = this.caseAccess.getCaseFilterForFinancials(user);
    const cases = await this.prisma.case.findMany({
      where: caseFilter,
      select: {
        id: true,
        ownRef: true,
        title: true,
        status: true,
        estimatedFee: true,
        clientName: true,
        client: { select: { name: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (cases.length === 0) return [];

    const caseIds = cases.map((c) => c.id);

    const [expenseGroups, timeEntries, invoiceGroups] = await Promise.all([
      this.prisma.expense.groupBy({
        by: ['caseId'],
        where: {
          caseId: { in: caseIds },
          status: { in: ['APPROVED', 'PAID'] },
        },
        _sum: { amount: true },
      }),
      this.prisma.timeEntry.findMany({
        where: { caseId: { in: caseIds }, billable: true, writtenOffAt: null },
        select: { caseId: true, hours: true, rate: true },
      }),
      this.prisma.invoice.groupBy({
        by: ['caseId'],
        where: { caseId: { in: caseIds } },
        _sum: { totalAmount: true },
      }),
    ]);

    const expenseMap = new Map(
      expenseGroups.map((row) => [row.caseId, row._sum.amount ?? 0]),
    );
    const timeMap = new Map<string, number>();
    for (const entry of timeEntries) {
      timeMap.set(
        entry.caseId,
        (timeMap.get(entry.caseId) ?? 0) + entry.hours * entry.rate,
      );
    }
    const invoiceMap = new Map(
      invoiceGroups.map((row) => [row.caseId, row._sum.totalAmount ?? 0]),
    );

    return cases.map((legalCase) => {
      const timeRevenue = timeMap.get(legalCase.id) ?? 0;
      const invoiceRevenue = invoiceMap.get(legalCase.id) ?? 0;
      const expenses = expenseMap.get(legalCase.id) ?? 0;
      const { revenue, revenueSource } = this.resolveCaseRevenue(
        legalCase.estimatedFee,
        timeRevenue,
        invoiceRevenue,
      );

      return {
        caseId: legalCase.id,
        ownRef: legalCase.ownRef,
        title: legalCase.title,
        status: legalCase.status,
        clientName: legalCase.client?.name ?? legalCase.clientName ?? null,
        revenue,
        revenueSource,
        expenses,
        profit: revenue - expenses,
      };
    }).sort((a, b) => b.profit - a.profit);
  }

  async getPettyCashBalance(firmId: string) {
    return this.pettyCash.getBalance(firmId);
  }

  async getTimeEntries(caseId: string) {
    return this.prisma.timeEntry.findMany({
      where: { caseId },
      include: {
        user: { select: { id: true, firstName: true, lastName: true } },
        writtenOffBy: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { date: 'desc' },
    });
  }

  /** อัตราค่าเวลาเริ่มต้นของสมาชิก ใช้เติม rate เมื่อไม่ได้ระบุ — ไม่ได้ตั้ง = 0 */
  async resolveDefaultRate(firmId: string, userId: string): Promise<number> {
    const member = await this.prisma.firmMember.findUnique({
      where: { firmId_userId: { firmId, userId } },
      select: { defaultHourlyRate: true },
    });
    return member?.defaultHourlyRate ?? 0;
  }

  async createTimeEntry(user: AuthUser, caseId: string, dto: CreateTimeEntryDto, options: { viaAi?: boolean; audit?: (entityId: string) => Prisma.AuditLogUncheckedCreateInput } = {}) {
    const rate = dto.rate ?? (await this.resolveDefaultRate(user.firmId, user.id));
    const create = (db: Prisma.TransactionClient) => db.timeEntry.create({
      data: {
        caseId,
        userId: user.id,
        hours: dto.hours,
        viaAi: options.viaAi ?? false,
        rate,
        description: dto.description,
        date: dto.date ? new Date(dto.date) : new Date(),
        billable: dto.billable ?? true,
      },
      include: {
        user: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    return options.audit ? this.prisma.$transaction(async (tx) => {
      const created = await create(tx);
      await tx.auditLog.create({ data: options.audit!(created.id) });
      return created;
    }) : create(this.prisma);
  }

  /** เจ้าของรายการหรือผู้มี manageInvoices แก้/ลบได้ เฉพาะที่ยังไม่เข้าใบแจ้งหนี้และไม่ถูกตัดทิ้ง */
  private async loadEditableTimeEntry(user: AuthUser, caseId: string, entryId: string) {
    const entry = await this.prisma.timeEntry.findFirst({
      where: { id: entryId, caseId, case: { firmId: user.firmId } },
      select: { id: true, userId: true, invoiceId: true, writtenOffAt: true, hours: true, rate: true },
    });
    if (!entry) throw new NotFoundException('Time entry not found');
    if (entry.userId !== user.id && !hasFirmCapability(user.firmRole, 'manageInvoices')) {
      throw new ForbiddenException('แก้ไขได้เฉพาะเวลาของตัวเอง');
    }
    if (entry.invoiceId) throw new ConflictException('รายการนี้ออกใบแจ้งหนี้ไปแล้ว แก้ไขไม่ได้');
    if (entry.writtenOffAt) throw new ConflictException('รายการนี้ถูกตัดทิ้งไปแล้ว แก้ไขไม่ได้');
    return entry;
  }

  async updateTimeEntry(user: AuthUser, caseId: string, entryId: string, dto: UpdateTimeEntryDto) {
    await this.loadEditableTimeEntry(user, caseId, entryId);
    const result = await this.prisma.timeEntry.updateMany({
      where: { id: entryId, invoiceId: null, writtenOffAt: null },
      data: {
        hours: dto.hours,
        rate: dto.rate,
        description: dto.description,
        date: dto.date ? new Date(dto.date) : undefined,
      },
    });
    if (result.count !== 1) throw new ConflictException('รายการเปลี่ยนไปแล้ว กรุณาโหลดล่าสุด');
    return { id: entryId };
  }

  async deleteTimeEntry(user: AuthUser, caseId: string, entryId: string) {
    const entry = await this.loadEditableTimeEntry(user, caseId, entryId);
    const result = await this.prisma.timeEntry.deleteMany({
      where: { id: entryId, invoiceId: null, writtenOffAt: null },
    });
    if (result.count !== 1) throw new ConflictException('รายการเปลี่ยนไปแล้ว กรุณาโหลดล่าสุด');
    await this.audit(user, 'TIME_ENTRY_DELETED', {
      timeEntryId: entryId, caseId, ownerId: entry.userId, hours: entry.hours, rate: entry.rate,
    });
    return { id: entryId };
  }

  async getExpenses(user: AuthUser, caseId: string) {
    return this.prisma.expense.findMany({
      where: {
        caseId,
        OR: [{ status: { not: ExpenseStatus.DRAFT } }, { userId: user.id }],
      },
      include: this.expenseInclude,
      orderBy: { date: 'desc' },
    });
  }

  async createExpense(
    user: AuthUser,
    caseId: string,
    dto: CreateExpenseDto,
    receipt?: Express.Multer.File,
  ) {
    await this.assertSourceEventOnCase(dto.sourceEventId, caseId);
    const expense = await this.prisma.expense.create({
      data: {
        caseId,
        userId: user.id,
        amount: dto.amount,
        description: dto.description,
        category: dto.category,
        officialReceiptNo: dto.officialReceiptNo,
        expensePurpose: dto.expensePurpose,
        date: dto.date ? new Date(dto.date) : new Date(),
        sourceEventId: dto.sourceEventId ?? null,
        // Recording a cost does not submit it for approval, regardless of role.
        status: dto.status ?? ExpenseStatus.DRAFT,
      },
      include: this.expenseInclude,
    });
    if (receipt) {
      await this.attachReceipt(expense.id, receipt, user.firmId);
      return this.prisma.expense.findUniqueOrThrow({
        where: { id: expense.id },
        include: this.expenseInclude,
      });
    }
    return expense;
  }

  /**
   * A cost the author's AI wrote down. Always a DRAFT (no money committed): the author adds the
   * receipt and sends it for approval in the app. The caller has already checked the case is theirs.
   */
  async createAiExpenseDraft(
    user: AuthUser,
    input: { caseId: string | null; amount: number; description: string; category?: string; date?: string },
    audit: (entityId: string) => Prisma.AuditLogUncheckedCreateInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const expense = await tx.expense.create({
        data: {
          caseId: input.caseId, userId: user.id, amount: input.amount, description: input.description,
          category: input.category, date: input.date ? new Date(input.date) : new Date(),
          status: ExpenseStatus.DRAFT, viaAi: true,
        },
        include: this.expenseInclude,
      });
      await tx.auditLog.create({ data: audit(expense.id) });
      return expense;
    });
  }

  /** A cost may only name a hearing on the case it is being charged to. */
  private async assertSourceEventOnCase(
    sourceEventId: string | undefined,
    caseId: string | null | undefined,
  ) {
    if (!sourceEventId) return;
    if (!caseId) {
      throw new BadRequestException('ค่าใช้จ่ายที่อ้างถึงนัดต้องระบุคดีด้วย');
    }
    const event = await this.prisma.calendarEvent.findFirst({
      where: { id: sourceEventId, caseId },
      select: { id: true },
    });
    if (!event) throw new NotFoundException('ไม่พบนัดที่อ้างถึงในคดีนี้');
  }

  async createStandaloneExpense(
    user: AuthUser,
    dto: CreateStandaloneExpenseDto,
    receipt?: Express.Multer.File,
  ) {
    if (dto.caseId) {
      const legalCase = await this.prisma.case.findFirst({
        where: { id: dto.caseId, firmId: user.firmId },
      });
      if (!legalCase) throw new NotFoundException('Case not found');
    }
    await this.assertSourceEventOnCase(dto.sourceEventId, dto.caseId);

    const baseData = {
      caseId: dto.caseId ?? null,
      userId: user.id,
      amount: dto.amount,
      description: dto.description,
      category: dto.category,
      officialReceiptNo: dto.officialReceiptNo,
      expensePurpose: dto.expensePurpose,
      date: dto.date ? new Date(dto.date) : new Date(),
      sourceEventId: dto.sourceEventId ?? null,
    };

    const expense = dto.paidFromAdvanceId
      ? await this.prisma.$transaction(async (tx) => {
          await this.cashAdvance.consume(tx, user.firmId, user.id, dto.paidFromAdvanceId!, dto.amount);
          return tx.expense.create({
            data: {
              ...baseData,
              paidFromAdvanceId: dto.paidFromAdvanceId,
              // Already covered by cash the owner handed over — nothing left to reimburse.
              status: ExpenseStatus.PAID,
              paidAt: new Date(),
            },
            include: this.expenseInclude,
          });
        })
      : await this.prisma.expense.create({
          data: {
            ...baseData,
            // Standalone claims from /expenses start as drafts so the lawyer can
            // tick, print, and only then send them to the owner.
            status: dto.status ?? ExpenseStatus.DRAFT,
          },
          include: this.expenseInclude,
        });
    if (receipt) {
      await this.attachReceipt(expense.id, receipt, user.firmId);
      return this.prisma.expense.findUniqueOrThrow({
        where: { id: expense.id },
        include: this.expenseInclude,
      });
    }
    return expense;
  }

  async updateExpenseReceiptNo(user: AuthUser, expenseId: string, officialReceiptNo: string | null) {
    const where = { id: expenseId, AND: [
      this.getFirmExpenseFilter(user.firmId),
      { OR: [{ paidFromAdvanceId: null }, { paidFromAdvance: { firmId: user.firmId } }] },
    ] };
    const expense = await this.prisma.expense.findFirst({ where, select: { userId: true } });
    if (!expense) throw new NotFoundException('ไม่พบค่าใช้จ่ายนี้');
    if (expense.userId !== user.id && !hasFirmCapability(user.firmRole, 'approveExpenses')) {
      throw new ForbiddenException('คุณไม่มีสิทธิ์แก้ไขเลขที่ใบเสร็จนี้');
    }
    return this.prisma.expense.update({ where, data: { officialReceiptNo } });
  }

  async getReceiptFile(user: AuthUser, expenseId: string) {
    const expense = await this.prisma.expense.findFirst({
      where: { id: expenseId, ...this.getFirmExpenseFilter(user.firmId) },
      select: {
        userId: true,
        receiptFilename: true,
        receiptStoragePath: true,
        receiptMimeType: true,
      },
    });
    if (!expense?.receiptStoragePath || !expense.receiptFilename) {
      throw new NotFoundException('Receipt not found');
    }
    if (!hasFirmCapability(user.firmRole, 'approveExpenses') && expense.userId !== user.id) {
      throw new ForbiddenException('Cannot access this receipt');
    }
    return {
      path: expense.receiptStoragePath,
      filename: expense.receiptFilename,
      mimeType: expense.receiptMimeType ?? 'application/octet-stream',
    };
  }

  async getAllExpenses(
    user: AuthUser,
    filters?: { status?: ExpenseStatus; userId?: string },
  ) {
    const statusFilter = filters?.status ? { status: filters.status } : {};
    const requesterFilter =
      hasFirmCapability(user.firmRole, 'approveExpenses') && filters?.userId
        ? { userId: filters.userId }
        : {};

    return this.prisma.expense.findMany({
      where: {
        AND: [this.getExpenseVisibilityFilter(user), statusFilter, requesterFilter],
      },
      include: this.expenseInclude,
      orderBy: { createdAt: 'desc' },
    });
  }

  async getFinanceSummary(user: AuthUser) {
    const { firmId } = user;
    const seesFirmExpenses = hasFirmCapability(user.firmRole, 'approveExpenses');
    const canSeePettyCash = hasFirmCapability(user.firmRole, 'viewPettyCash');
    const caseFilter = this.caseAccess.getCaseFilterForFinancials(user);
    const expenseFilter = this.getExpenseVisibilityFilter(user);

    const [expenses, timeEntries, pettyCash, caseProfits] = await Promise.all([
      this.prisma.expense.findMany({
        where: expenseFilter,
        select: { amount: true, status: true, userId: true },
      }),
      this.prisma.timeEntry.findMany({
        where: { case: caseFilter, billable: true, writtenOffAt: null },
        select: { hours: true, rate: true },
      }),
      canSeePettyCash ? this.pettyCash.getBalance(firmId) : Promise.resolve({ balance: 0 }),
      this.getCaseProfits(user),
    ]);

    const timeRevenue = timeEntries.reduce((sum, entry) => sum + entry.hours * entry.rate, 0);
    const totalCaseRevenue = caseProfits.reduce((sum, row) => sum + row.revenue, 0);
    const revenue = totalCaseRevenue > 0 ? totalCaseRevenue : timeRevenue;
    // Firm-wide money figures ignore drafts — those are private until claimed.
    const submitted = expenses.filter((e) => e.status !== ExpenseStatus.DRAFT);
    const totalExpenses = submitted.reduce((sum, e) => sum + e.amount, 0);
    const approvedExpenses = expenses
      .filter((e) => e.status === 'APPROVED' || e.status === 'PAID')
      .reduce((sum, e) => sum + e.amount, 0);
    const outstanding = expenses
      .filter((e) => e.status === 'PENDING')
      .reduce((sum, e) => sum + e.amount, 0);
    const draftExpenses = expenses.filter(
      (e) => e.status === ExpenseStatus.DRAFT && e.userId === user.id,
    );
    const draftTotal = draftExpenses.reduce((sum, e) => sum + e.amount, 0);

    const netProfit = caseProfits.reduce((sum, row) => sum + row.profit, 0);

    return {
      firmId,
      firmName: user.firmName,
      scope: seesFirmExpenses ? 'firm' : 'user',
      revenue,
      totalExpenses,
      approvedExpenses,
      outstanding,
      draftTotal,
      netProfit,
      caseProfits,
      pettyCashBalance: pettyCash.balance,
      pendingCount: expenses.filter((e) => e.status === 'PENDING').length,
      draftCount: draftExpenses.length,
      expenseCount: submitted.length,
    };
  }

  async getFirmInvoices(user: AuthUser) {
    const caseFilter = this.caseAccess.getCaseFilterForFinancials(user);
    const invoices = await this.prisma.invoice.findMany({
      where: {
        firmId: user.firmId,
        // ใบที่ผูกกับคดีต้องผ่านสิทธิ์ของคดีนั้น ส่วนใบที่ไม่มีคดีเป็นของสำนักงาน
        OR: [{ case: caseFilter }, { caseId: null }],
      },
      include: {
        payments: true,
        case: {
          select: {
            ownRef: true,
            title: true,
            clientName: true,
            client: { select: { name: true, type: true } },
          },
        },
        intake: { select: { title: true, clientName: true } },
        billToCustomer: { select: { id: true, name: true, type: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return invoices.map((invoice) => ({
      id: invoice.id,
      caseId: invoice.caseId,
      intakeId: invoice.intakeId,
      createdAt: invoice.createdAt,
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.status,
      totalAmount: invoice.totalAmount,
      vatAmount: invoice.vatAmount,
      paidAmount: settledAmount(invoice.payments),
      outstanding: this.round2(invoice.totalAmount - settledAmount(invoice.payments)),
      dueAt: invoice.dueAt,
      issuedAt: invoice.issuedAt,
      clientType: invoice.billToCustomer?.type ?? invoice.case?.client?.type ?? null,
      ownRef: invoice.case?.ownRef ?? null,
      // ใบที่ไม่มีคดีอ้างชื่อเรื่องที่รับเข้ามาแทน ไม่มีทั้งคู่ก็เป็นใบที่ออกเปล่า
      subject: invoice.case?.title ?? invoice.intake?.title ?? 'ใบแจ้งหนี้ที่ออกเปล่า',
      // ลิสต์ใบแจ้งหนี้ต้องโชว์คนที่ถูกวางบิล (ลูกค้า) ไม่ใช่ลูกความของคดี
      customerName:
        invoice.billToCustomer?.name ??
        invoice.case?.client?.name ??
        invoice.case?.clientName ??
        invoice.intake?.clientName ??
        '—',
      clientName:
        invoice.case?.client?.name ??
        invoice.case?.clientName ??
        invoice.intake?.clientName ??
        '—',
    }));
  }

  /**
   * สลับว่าค่าใช้จ่ายรายการนี้ผลักไปเก็บกับลูกค้าหรือสำนักงานออกเอง
   * รายการที่ออกบิลไปแล้วแก้ไม่ได้ ต้องไปแก้ที่ใบแจ้งหนี้แทน
   */
  async setExpenseBillable(user: AuthUser, expenseId: string, billable: boolean) {
    const expense = await this.prisma.expense.findFirst({
      where: { id: expenseId, ...this.getFirmExpenseFilter(user.firmId) },
    });
    if (!expense) throw new NotFoundException('Expense not found');
    if (expense.invoiceId) {
      throw new BadRequestException('รายการนี้ออกใบแจ้งหนี้ไปแล้ว แก้ที่ใบแจ้งหนี้แทน');
    }
    if (expense.clientMoneyEntryId) throw new BadRequestException(PAID_FROM_CLIENT_MONEY);
    return this.prisma.expense.update({
      where: { id: expenseId },
      data: { billable },
      select: { id: true, billable: true },
    });
  }

  async updateExpenseStatus(
    user: AuthUser,
    expenseId: string,
    dto: UpdateExpenseStatusDto,
  ) {
    // Submitting a draft is the author's own move, not the owner's: a draft is
    // the author's note to themselves until they claim it.
    const submitting = dto.status === ExpenseStatus.PENDING;
    if (!submitting && !hasFirmCapability(user.firmRole, 'approveExpenses')) {
      throw new ForbiddenException('Only owner can update expense status');
    }

    const expense = await this.prisma.expense.findFirst({
      where: { id: expenseId, ...this.getFirmExpenseFilter(user.firmId) },
    });
    if (!expense) throw new NotFoundException('Expense not found');

    if (submitting) {
      if (expense.status !== ExpenseStatus.DRAFT) {
        throw new BadRequestException('เบิกได้เฉพาะรายการที่ยังเป็นร่าง');
      }
      if (expense.userId !== user.id && !hasFirmCapability(user.firmRole, 'approveExpenses')) {
        throw new ForbiddenException('ส่งเบิกได้เฉพาะรายการของตัวเอง');
      }
    }

    if (dto.status === ExpenseStatus.REJECTED && expense.clientMoneyEntryId) {
      throw new BadRequestException(PAID_FROM_CLIENT_MONEY);
    }

    // Claim-round expenses must be approved/paid/rejected as a batch.
    if (
      expense.claimId &&
      !submitting &&
      (dto.status === ExpenseStatus.APPROVED ||
        dto.status === ExpenseStatus.PAID ||
        dto.status === ExpenseStatus.REJECTED)
    ) {
      throw new BadRequestException('อนุมัติทีละรายการไม่ได้ ให้อนุมัติที่ใบเบิกทั้งใบ');
    }

    // A draft was never claimed, so approving it directly would skip the petty
    // cash deduction that approval is supposed to make. It has to be submitted
    // first.
    if (
      expense.status === ExpenseStatus.DRAFT &&
      (dto.status === ExpenseStatus.APPROVED || dto.status === ExpenseStatus.PAID)
    ) {
      throw new BadRequestException('ต้องส่งขออนุมัติก่อนจึงจะอนุมัติหรือจ่ายได้');
    }

    if (submitting) {
      const claim = await this.createClaimFromExpenses(user, [expense.id]);
      return claim.expenses.find((row) => row.id === expense.id) ?? claim.expenses[0];
    }

    const data: {
      status: ExpenseStatus;
      paidAt?: Date;
      paidById?: string;
    } = { status: dto.status };

    if (dto.status === ExpenseStatus.PAID) {
      data.paidAt = new Date();
      data.paidById = user.id;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.expense.updateMany({
        where: { id: expenseId, status: expense.status, claimId: null,
          ...(dto.status === ExpenseStatus.REJECTED ? { clientMoneyEntryId: null } : {}) },
        data,
      });
      if (!changed.count) throw new ConflictException('สถานะค่าใช้จ่ายเปลี่ยนแล้ว กรุณาโหลดล่าสุด');
      if (dto.status === ExpenseStatus.APPROVED && expense.status === ExpenseStatus.PENDING) {
        try { await this.pettyCash.deduct(user.firmId, expense.amount, tx); }
        catch { throw new BadRequestException('Insufficient petty cash fund'); }
      }
      return tx.expense.update({ where: { id: expenseId }, data: {}, include: this.expenseInclude });
    });

    const amountLabel = `฿${expense.amount.toLocaleString('th-TH')}`;
    const requesterCopy: Partial<Record<ExpenseStatus, string>> = {
      [ExpenseStatus.APPROVED]: `✅ รายการเบิก ${amountLabel} ของคุณได้รับอนุมัติแล้ว`,
      [ExpenseStatus.PAID]: `💰 รายการเบิก ${amountLabel} ของคุณจ่ายแล้ว`,
      [ExpenseStatus.REJECTED]: `❌ รายการเบิก ${amountLabel} ของคุณถูกปฏิเสธ`,
    };
    const copy = requesterCopy[dto.status];
    if (copy) {
      await this.assignmentNotifier.notifyAssigned({
        category: NotificationCategory.BILLING,
        firmId: user.firmId,
        userIds: [expense.userId],
        actorUserId: user.id,
        summaryText: copy,
        entityPath: '/expenses',
      });
    }

    return updated;
  }

  async submitExpensesForApproval(user: AuthUser, expenseIds: string[]) {
    return this.createClaimFromExpenses(user, expenseIds);
  }

  private async createClaimFromExpenses(user: AuthUser, expenseIds: string[]) {
    if (!expenseIds.length) {
      throw new BadRequestException('เลือกอย่างน้อย 1 รายการ');
    }

    const uniqueIds = [...new Set(expenseIds)];
    const expenses = await this.prisma.expense.findMany({
      where: {
        id: { in: uniqueIds },
        ...this.getFirmExpenseFilter(user.firmId),
      },
      include: this.expenseInclude,
    });

    if (expenses.length !== uniqueIds.length) {
      throw new NotFoundException('ไม่พบรายการค่าใช้จ่ายบางรายการ');
    }

    for (const expense of expenses) {
      if (expense.status !== ExpenseStatus.DRAFT) {
        throw new BadRequestException('เบิกได้เฉพาะรายการที่ยังเป็นร่าง');
      }
      if (expense.claimId) {
        throw new BadRequestException('รายการนี้อยู่ในใบเบิกแล้ว');
      }
      if (expense.userId !== user.id && !hasFirmCapability(user.firmRole, 'approveExpenses')) {
        throw new ForbiddenException('ส่งเบิกได้เฉพาะรายการของตัวเอง');
      }
    }

    const claim = await this.prisma.$transaction(async (tx) => {
      const created = await tx.expenseClaim.create({
        data: {
          firmId: user.firmId,
          submittedById: user.id,
          status: ExpenseClaimStatus.PENDING,
        },
      });

      await tx.expense.updateMany({
        where: { id: { in: uniqueIds } },
        data: {
          status: ExpenseStatus.PENDING,
          claimId: created.id,
        },
      });

      return tx.expenseClaim.findUniqueOrThrow({
        where: { id: created.id },
        include: this.claimInclude,
      });
    });

    const summary = this.summarizeClaim(claim);
    await this.notifyOwnersOfExpenseClaim(user, summary);
    return summary;
  }

  async getExpenseClaims(
    user: AuthUser,
    filters?: { status?: ExpenseClaimStatus; userId?: string },
  ) {
    const where = {
      firmId: user.firmId,
      ...(filters?.status ? { status: filters.status } : {}),
      ...(hasFirmCapability(user.firmRole, 'approveExpenses')
        ? filters?.userId
          ? { submittedById: filters.userId }
          : {}
        : { submittedById: user.id }),
    };

    const claims = await this.prisma.expenseClaim.findMany({
      where,
      include: this.claimInclude,
      orderBy: { submittedAt: 'desc' },
    });

    return claims.map((claim) => this.summarizeClaim(claim));
  }

  async getExpenseClaim(user: AuthUser, claimId: string) {
    const claim = await this.prisma.expenseClaim.findFirst({
      where: {
        id: claimId,
        firmId: user.firmId,
        ...(hasFirmCapability(user.firmRole, 'approveExpenses') ? {} : { submittedById: user.id }),
      },
      include: this.claimInclude,
    });
    if (!claim) throw new NotFoundException('ไม่พบใบเบิก');
    return this.summarizeClaim(claim);
  }

  async updateExpenseClaimStatus(
    user: AuthUser,
    claimId: string,
    dto: UpdateExpenseClaimStatusDto,
  ) {
    if (!hasFirmCapability(user.firmRole, 'approveExpenses')) {
      throw new ForbiddenException('Only owner can update claim status');
    }

    const claim = await this.prisma.expenseClaim.findFirst({
      where: { id: claimId, firmId: user.firmId },
      include: { expenses: true },
    });
    if (!claim) throw new NotFoundException('ไม่พบใบเบิก');
    if (!claim.expenses.length) {
      throw new BadRequestException('ใบเบิกไม่มีรายการ');
    }

    const next = dto.status;
    if (next === ExpenseClaimStatus.APPROVED) {
      if (claim.status !== ExpenseClaimStatus.PENDING) {
        throw new BadRequestException('อนุมัติได้เฉพาะใบเบิกที่รออนุมัติ');
      }
    } else if (next === ExpenseClaimStatus.REJECTED) {
      if (claim.status !== ExpenseClaimStatus.PENDING) {
        throw new BadRequestException('ปฏิเสธได้เฉพาะใบเบิกที่รออนุมัติ');
      }
    } else if (next === ExpenseClaimStatus.PAID) {
      if (claim.status !== ExpenseClaimStatus.APPROVED) {
        throw new BadRequestException('จ่ายได้เฉพาะใบเบิกที่อนุมัติแล้ว');
      }
    } else {
      throw new BadRequestException('สถานะไม่ถูกต้อง');
    }

    const now = new Date();
    const expenseStatus =
      next === ExpenseClaimStatus.APPROVED
        ? ExpenseStatus.APPROVED
        : next === ExpenseClaimStatus.REJECTED
          ? ExpenseStatus.REJECTED
          : ExpenseStatus.PAID;

    const updated = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.expenseClaim.updateMany({
        where: { id: claimId, firmId: user.firmId, status: claim.status },
        data: { status: next },
      });
      if (!changed.count) throw new ConflictException('สถานะใบเบิกเปลี่ยนแล้ว กรุณาโหลดล่าสุด');
      if (next === ExpenseClaimStatus.APPROVED) {
        try {
          await this.pettyCash.deduct(user.firmId, claim.expenses.reduce((sum, item) => sum + item.amount, 0), tx);
        } catch { throw new BadRequestException('Insufficient petty cash fund'); }
      }
      await tx.expense.updateMany({
        where: { claimId },
        data: {
          status: expenseStatus,
          ...(next === ExpenseClaimStatus.PAID
            ? { paidAt: now, paidById: user.id }
            : {}),
        },
      });

      return tx.expenseClaim.update({
        where: { id: claimId },
        data: {
          status: next,
          ...(next === ExpenseClaimStatus.APPROVED || next === ExpenseClaimStatus.REJECTED
            ? { reviewedAt: now, reviewedById: user.id }
            : {}),
          ...(next === ExpenseClaimStatus.PAID
            ? { paidAt: now, paidById: user.id }
            : {}),
        },
        include: this.claimInclude,
      });
    });

    const total = claim.expenses.reduce((sum, e) => sum + e.amount, 0);
    const claimLabel = `ใบเบิก ${claim.expenses.length} รายการ รวม ฿${total.toLocaleString('th-TH')}`;
    const submitterCopy: Partial<Record<ExpenseClaimStatus, string>> = {
      [ExpenseClaimStatus.APPROVED]: `✅ ${claimLabel} ของคุณได้รับอนุมัติแล้ว`,
      [ExpenseClaimStatus.PAID]: `💰 ${claimLabel} ของคุณจ่ายแล้ว`,
      [ExpenseClaimStatus.REJECTED]: `❌ ${claimLabel} ของคุณถูกปฏิเสธ`,
    };
    const copy = submitterCopy[next];
    if (copy) {
      await this.assignmentNotifier.notifyAssigned({
        category: NotificationCategory.BILLING,
        firmId: user.firmId,
        userIds: [claim.submittedById],
        actorUserId: user.id,
        summaryText: copy,
        entityPath: '/expenses/claim',
        appPath: `/expenses/claim/${claim.id}`,
      });
    }

    return this.summarizeClaim(updated);
  }

  private async notifyOwnersOfExpenseClaim(
    submitter: AuthUser,
    claim: { id: string; totalAmount: number; itemCount: number },
  ) {
    const submitterName = `${submitter.firstName ?? ''} ${submitter.lastName ?? ''}`.trim() || 'ทนายความ';
    await this.assignmentNotifier.notifyFirmOwners({
      firmId: submitter.firmId,
      actorUserId: submitter.id,
      category: NotificationCategory.BILLING,
      summaryText: `📋 ${submitterName} ส่งใบเบิก ${claim.itemCount} รายการ\nรวม ฿${claim.totalAmount.toLocaleString('th-TH')}`,
      entityPath: '/admin/reimbursements?status=PENDING',
      appPath: `/expenses/claim/${claim.id}`,
      lineActions: () => lineActions.claim(claim.id),
    });
  }

  async getInvoices(caseId: string) {
    const invoices = await this.prisma.invoice.findMany({
      where: { caseId },
      include: { lineItems: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }, billToCustomer: { select: { id: true, name: true } }, payments: { select: { amount: true, whtAmount: true, clearedAt: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return invoices.map(({ payments, ...invoice }) => ({
      ...invoice, outstanding: this.round2(Math.max(0, invoice.totalAmount - settledAmount(payments))),
    }));
  }

  /**
   * เรื่องที่รับเข้ามายังไม่มี guard ของตัวเองเหมือนคดี จึงเช็คสิทธิ์ตรงนี้
   * ก่อนอ่านหรือออกใบแจ้งหนี้ของมัน
   */
  async assertIntakeAccess(user: AuthUser, intakeId: string) {
    const filter = await this.caseAccess.getIntakeFilterForUser(user);
    const intake = await this.prisma.intake.findFirst({
      where: { id: intakeId, ...filter },
      select: { id: true },
    });
    if (!intake) throw new NotFoundException('Intake not found');
  }

  /** ใบแจ้งหนี้ที่ออกจากเรื่องที่รับเข้ามา ยังไม่ได้เปิดเป็นคดี */
  async getIntakeInvoices(intakeId: string) {
    return this.prisma.invoice.findMany({
      where: { intakeId },
      include: { lineItems: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }, billToCustomer: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** ใบที่ออกเปล่า ไม่ผูกคดีและไม่ผูกเรื่อง */
  /** ข้อมูลครบสำหรับพิมพ์ใบแจ้งหนี้/ใบเสร็จ — รวมข้อมูลออกเอกสารของลูกค้า */
  async getInvoicePrintData(user: AuthUser, invoiceId: string) {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, firmId: user.firmId },
      include: {
        lineItems: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
        timeEntries: true,
        expenses: true,
        billToCustomer: {
          select: { id: true, name: true, taxId: true, branch: true, address: true, billingEmail: true, billingPhone: true },
        },
        case: { select: { ownRef: true, title: true } },
        intake: { select: { title: true } },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return invoice;
  }

  async getStandaloneInvoices(user: AuthUser) {
    return this.prisma.invoice.findMany({
      where: { firmId: user.firmId, caseId: null, intakeId: null },
      include: { lineItems: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }, billToCustomer: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * งานในคดีที่ยังไม่ถูกเก็บเงิน — ใบแจ้งหนี้ควรตั้งต้นจากตรงนี้ ไม่ใช่ให้พิมพ์ยอดเอง
   * ค่าใช้จ่ายที่ยังไม่อนุมัติไม่นับ เพราะยังไม่รู้ว่าสำนักงานจะรับรองหรือไม่
   */
  async getInvoiceDraft(caseId: string) {
    const [timeEntries, expenses, legalCase] = await Promise.all([
      this.prisma.timeEntry.findMany({
        where: { caseId, ...unbilledTimeWhere() },
        include: { user: { select: { firstName: true, lastName: true } } },
        orderBy: { date: 'asc' },
      }),
      this.prisma.expense.findMany({
        where: { caseId, ...unbilledExpenseWhere() },
        orderBy: { date: 'asc' },
      }),
      this.prisma.case.findUnique({
        where: { id: caseId },
        select: { estimatedFee: true, actualFee: true },
      }),
    ]);

    return {
      timeEntries: timeEntries.map((entry) => ({
        id: entry.id,
        date: entry.date,
        description: entry.description,
        viaAi: entry.viaAi,
        hours: entry.hours,
        rate: entry.rate,
        amount: entry.hours * entry.rate,
        userName: `${entry.user.firstName} ${entry.user.lastName}`.trim(),
      })),
      expenses: expenses.map((expense) => ({
        id: expense.id,
        date: expense.date,
        description: expense.description,
        category: expense.category,
        amount: expense.amount,
        taxClass: TaxClass.DISBURSEMENT,
      })),
      // ค่าจ้างที่ตกลงไว้กับคดี ใช้เป็นตัวตั้งเมื่อยังไม่มีบันทึกเวลา
      agreedFee: legalCase?.actualFee ?? legalCase?.estimatedFee ?? null,
    };
  }

  private round2(n: number) {
    return Math.round(n * 100) / 100;
  }

  private invoiceTotals(lines: { amount: number; taxClass: TaxClass }[], discount: number, vatRegistered: boolean, vatRate: number) {
    const totals = computeInvoiceTotals(lines, discount, vatRegistered, vatRate);
    return { vatAmount: totals.vat, totalAmount: totals.total };
  }

  private assertValidDiscount(subtotal: number, discountAmount: number, reason?: string | null) {
    if (discountAmount < 0) throw new BadRequestException('ส่วนลดต้องไม่ติดลบ');
    if (discountAmount > subtotal) throw new BadRequestException('ส่วนลดต้องไม่เกินค่าวิชาชีพ (ไม่รวมเงินจ่ายแทน)');
    if (discountAmount > 0 && !reason?.trim()) throw new BadRequestException('ส่วนลดต้องระบุเหตุผล');
  }

  private assertWriteOffReason(reason: string | undefined) {
    const trimmed = reason?.trim() ?? '';
    if (trimmed.length < 5) throw new BadRequestException('เหตุผลต้องมีอย่างน้อย 5 ตัวอักษร');
    return trimmed;
  }

  private audit(user: AuthUser, action: string, metadata: Prisma.InputJsonObject) {
    return this.prisma.auditLog.create({ data: { firmId: user.firmId, userId: user.id, action, metadata } });
  }

  /** ตัดเวลาที่ยังไม่เรียกเก็บทิ้ง — ยังนับเป็นชั่วโมงทำงานของคนเดิม แค่ไม่เข้าใบแจ้งหนี้ */
  async writeOffTimeEntry(user: AuthUser, caseId: string, entryId: string, reason: string) {
    const trimmed = this.assertWriteOffReason(reason);
    const entry = await this.prisma.timeEntry.findFirst({
      where: { id: entryId, caseId, case: { firmId: user.firmId } },
      select: { id: true, invoiceId: true, writtenOffAt: true, billable: true, hours: true, rate: true },
    });
    if (!entry) throw new NotFoundException('Time entry not found');
    if (entry.invoiceId) throw new ConflictException('รายการนี้ออกใบแจ้งหนี้ไปแล้ว ตัดทิ้งไม่ได้');
    if (entry.writtenOffAt) throw new ConflictException('รายการนี้ถูกตัดทิ้งไปแล้ว');
    if (!entry.billable) throw new ConflictException('รายการนี้ไม่ได้เรียกเก็บอยู่แล้ว ตัดทิ้งไม่ได้');
    const result = await this.prisma.timeEntry.updateMany({
      where: { id: entryId, ...unbilledTimeWhere() },
      data: { writtenOffAt: new Date(), writtenOffById: user.id, writeOffReason: trimmed },
    });
    if (result.count !== 1) throw new ConflictException('รายการเปลี่ยนไปแล้ว กรุณาโหลดล่าสุด');
    await this.audit(user, 'TIME_ENTRY_WRITTEN_OFF', {
      timeEntryId: entryId, caseId, hours: entry.hours, rate: entry.rate, reason: trimmed,
    });
    return { id: entryId };
  }

  async undoTimeEntryWriteOff(user: AuthUser, caseId: string, entryId: string) {
    const entry = await this.prisma.timeEntry.findFirst({
      where: { id: entryId, caseId, case: { firmId: user.firmId } },
      select: { id: true },
    });
    if (!entry) throw new NotFoundException('Time entry not found');
    const result = await this.prisma.timeEntry.updateMany({
      where: { id: entryId, invoiceId: null, writtenOffAt: { not: null } },
      data: { writtenOffAt: null, writtenOffById: null, writeOffReason: null },
    });
    if (result.count !== 1) throw new ConflictException('รายการนี้ไม่ได้ถูกตัดทิ้ง หรือออกใบแจ้งหนี้ไปแล้ว');
    await this.audit(user, 'TIME_ENTRY_WRITE_OFF_UNDONE', { timeEntryId: entryId, caseId });
    return { id: entryId };
  }

  async writeOffExpense(user: AuthUser, expenseId: string, reason: string) {
    const trimmed = this.assertWriteOffReason(reason);
    const expense = await this.prisma.expense.findFirst({
      where: { id: expenseId, ...this.getFirmExpenseFilter(user.firmId) },
      select: { id: true, caseId: true, invoiceId: true, clientMoneyEntryId: true, writtenOffAt: true, billable: true, status: true, amount: true },
    });
    if (!expense) throw new NotFoundException('Expense not found');
    if (expense.invoiceId) throw new ConflictException('รายการนี้ออกใบแจ้งหนี้ไปแล้ว ตัดทิ้งไม่ได้');
    if (expense.clientMoneyEntryId) throw new ConflictException(PAID_FROM_CLIENT_MONEY);
    if (expense.writtenOffAt) throw new ConflictException('รายการนี้ถูกตัดทิ้งไปแล้ว');
    if (!expense.billable) throw new ConflictException('สำนักงานออกค่าใช้จ่ายนี้เอง ไม่ได้เรียกเก็บ ตัดทิ้งไม่ได้');
    if (expense.status !== ExpenseStatus.APPROVED && expense.status !== ExpenseStatus.PAID) {
      throw new ConflictException('ตัดทิ้งได้เฉพาะค่าใช้จ่ายที่อนุมัติหรือจ่ายแล้ว');
    }
    const result = await this.prisma.expense.updateMany({
      where: { id: expenseId, ...unbilledExpenseWhere() },
      data: { writtenOffAt: new Date(), writtenOffById: user.id, writeOffReason: trimmed },
    });
    if (result.count !== 1) throw new ConflictException('รายการเปลี่ยนไปแล้ว กรุณาโหลดล่าสุด');
    await this.audit(user, 'EXPENSE_WRITTEN_OFF', {
      expenseId, caseId: expense.caseId, amount: expense.amount, reason: trimmed,
    });
    return { id: expenseId };
  }

  async undoExpenseWriteOff(user: AuthUser, expenseId: string) {
    const expense = await this.prisma.expense.findFirst({
      where: { id: expenseId, ...this.getFirmExpenseFilter(user.firmId) },
      select: { id: true, caseId: true },
    });
    if (!expense) throw new NotFoundException('Expense not found');
    const result = await this.prisma.expense.updateMany({
      where: { id: expenseId, invoiceId: null, writtenOffAt: { not: null } },
      data: { writtenOffAt: null, writtenOffById: null, writeOffReason: null },
    });
    if (result.count !== 1) throw new ConflictException('รายการนี้ไม่ได้ถูกตัดทิ้ง หรือออกใบแจ้งหนี้ไปแล้ว');
    await this.audit(user, 'EXPENSE_WRITE_OFF_UNDONE', { expenseId, caseId: expense.caseId });
    return { id: expenseId };
  }

  /** ส่วนลดทั้งใบ แก้ได้เฉพาะใบร่าง — totalAmount คำนวณใหม่จากรายการเสมอ */
  async setInvoiceDiscount(
    user: AuthUser,
    invoiceId: string,
    dto: { discountAmount: number; discountReason?: string },
  ) {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, firmId: user.firmId },
      include: { lineItems: { select: { amount: true, taxClass: true } } },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    if (invoice.status !== InvoiceStatus.DRAFT) {
      throw new BadRequestException('ใส่ส่วนลดได้เฉพาะใบแจ้งหนี้ฉบับร่าง');
    }
    const firm = await this.prisma.firm.findUnique({ where: { id: user.firmId }, select: { vatRegistered: true } });
    if (!firm) throw new NotFoundException('ไม่พบสำนักงาน');
    const subtotal = invoice.lineItems.filter(item => item.taxClass !== TaxClass.DISBURSEMENT).reduce((sum, item) => sum + item.amount, 0);
    const reason = dto.discountReason?.trim() || null;
    this.assertValidDiscount(subtotal, dto.discountAmount, reason);
    const totals = this.invoiceTotals(invoice.lineItems, dto.discountAmount, firm.vatRegistered, invoice.vatRate);
    const result = await this.prisma.invoice.updateMany({
      where: { id: invoiceId, firmId: user.firmId, status: InvoiceStatus.DRAFT },
      data: {
        discountAmount: dto.discountAmount,
        discountReason: dto.discountAmount > 0 ? reason : null,
        vatAmount: totals.vatAmount,
        totalAmount: totals.totalAmount,
      },
    });
    if (result.count !== 1) throw new ConflictException('ใบแจ้งหนี้เปลี่ยนสถานะแล้ว กรุณาโหลดล่าสุด');
    await this.audit(user, 'INVOICE_DISCOUNT_SET', {
      invoiceId, subtotal, discountAmount: dto.discountAmount, reason,
      previousDiscountAmount: invoice.discountAmount,
    });
    return this.prisma.invoice.findFirst({
      where: { id: invoiceId, firmId: user.firmId },
      include: { lineItems: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }, billToCustomer: { select: { id: true, name: true } } },
    });
  }

  /**
   * แบ่งยอดตามสัดส่วน แล้วโยนเศษสตางค์ที่ปัดทิ้งไปไว้กับรายสุดท้าย
   * ผลรวมของทุกใบต้องเท่ากับยอดเต็มเป๊ะ ไม่งั้นบัญชีจะขาดหรือเกินทุกครั้งที่หารไม่ลงตัว
   */
  private allocate(total: number, shares: number[]): number[] {
    const sumShares = shares.reduce((sum, share) => sum + share, 0);
    if (sumShares <= 0) {
      throw new BadRequestException('สัดส่วนที่แบ่งบิลต้องมากกว่า 0');
    }
    const amounts = shares.map((share) => Math.round((total * share * 100) / sumShares) / 100);
    const allocated = amounts.reduce((sum, amount) => sum + amount, 0);
    amounts[amounts.length - 1] = Math.round((amounts[amounts.length - 1] + total - allocated) * 100) / 100;
    return amounts;
  }

  /** เลขใบแจ้งหนี้มาจาก sequence ของ Postgres — count() เดิมชนกันเมื่อออกหลายใบรวดเดียว */
  private async nextInvoiceNumbers(tx: Prisma.TransactionClient, howMany: number) {
    const rows = await tx.$queryRaw<{ n: bigint }[]>`
      SELECT nextval('invoice_number_seq') AS n FROM generate_series(1, ${howMany})
    `;
    return rows.map((row) => `INV-${String(row.n).padStart(5, '0')}`);
  }

  /**
   * ออกใบแจ้งหนี้ — คืนเป็น array เสมอ เพราะคดีที่มีผู้ว่าจ้างหลายรายจะได้ใบละราย
   * วางบิลไปที่ลูกค้า (ผู้ว่าจ้าง) ไม่ใช่ลูกความ
   */
  /**
   * ออกใบแจ้งหนี้ — เอกสารที่ส่งให้ลูกค้า จึงไม่จำเป็นต้องมีคดี
   * ผูกกับคดี, ผูกกับเรื่องที่รับเข้ามา หรือออกเปล่าให้ลูกค้าดูก่อนก็ได้
   */
  async createInvoice(
    user: AuthUser,
    target: { caseId?: string; intakeId?: string },
    dto: CreateInvoiceDto,
  ) {
    if (dto.milestoneLines?.length) {
      if (!target.caseId) throw new BadRequestException('เรียกเก็บงวดได้เฉพาะใบแจ้งหนี้ของคดี');
      return this.prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT "id" FROM "Case" WHERE "id" = ${target.caseId} AND "firmId" = ${user.firmId} FOR UPDATE`;
        return this.createInvoiceInTransaction(user, target, dto, tx);
      });
    }
    return this.createInvoiceInTransaction(user, target, dto);
  }

  private async createInvoiceInTransaction(
    user: AuthUser, target: { caseId?: string; intakeId?: string }, dto: CreateInvoiceDto,
    tx?: Prisma.TransactionClient,
  ) {
    const db = tx ?? this.prisma;
    const { caseId, intakeId } = target;
    if (caseId && !await db.case.findFirst({ where: { id: caseId, firmId: user.firmId }, select: { id: true } })) {
      throw new NotFoundException('ไม่พบคดี');
    }
    if (intakeId && !await db.intake.findFirst({ where: { id: intakeId, firmId: user.firmId }, select: { id: true } })) {
      throw new NotFoundException('ไม่พบเรื่องรับเข้า');
    }
    if (dto.splits && dto.billToCustomerId) {
      throw new BadRequestException('เลือกได้อย่างเดียว: แบ่งบิลหลายผู้จ่าย หรือวางบิลผู้ว่าจ้างรายเดียว');
    }
    // Who gets billed must be this firm's client: the invoice then prints their
    // tax id and address, and reminders go to their contacts.
    await assertFirmRefs(db, user.firmId, {
      clientIds: [dto.billToCustomerId, ...(dto.splits ?? []).map((split) => split.customerId)],
    });

    const milestoneLines = dto.milestoneLines ?? [];
    const milestoneIds = milestoneLines.map(line => line.id);
    const milestones = milestoneIds.length ? await db.caseFeeMilestone.findMany({
      where: { id: { in: milestoneIds }, firmId: user.firmId, caseId, invoiceId: null, status: { in: ['PENDING', 'PARTIAL'] } },
      include: { caseFee: { select: { feeTaxClass: true } } },
    }) : [];
    if (milestones.length !== milestoneIds.length) throw new BadRequestException('งวดถูกออกบิลแล้ว ยกเว้นแล้ว หรือไม่ได้อยู่ในคดีนี้');
    const milestoneById = new Map(milestones.map(m => [m.id, m]));

    const timeEntryLines: NonNullable<CreateInvoiceDto['timeEntryLines']> = dto.timeEntryLines ?? (dto.timeEntryIds ?? []).map(id => ({ id }));
    const expenseLines: NonNullable<CreateInvoiceDto['expenseLines']> = dto.expenseLines ?? (dto.expenseIds ?? []).map(id => ({ id }));
    const timeEntryIds = timeEntryLines.map(line => line.id);
    const expenseIds = expenseLines.map(line => line.id);

    // งานที่บันทึกเวลา/เบิกไว้มีได้เฉพาะในคดี — เงียบ ๆ ทิ้งไปจะกลายเป็นออกบิลขาด
    if (!caseId && (timeEntryIds.length || expenseIds.length)) {
      throw new BadRequestException('เก็บเงินจากบันทึกเวลาและค่าใช้จ่ายได้เฉพาะใบที่ออกจากคดี');
    }

    // ยอดของงานในคดีอ่านจาก DB เสมอ — ราคาที่ client ส่งมาเชื่อไม่ได้
    const [billedTime, billedExpenses] = await Promise.all([
      caseId && timeEntryIds.length
        ? db.timeEntry.findMany({
            where: { id: { in: timeEntryIds }, caseId, case: { firmId: user.firmId }, ...unbilledTimeWhere() },
            orderBy: { date: 'asc' },
          })
        : [],
      caseId && expenseIds.length
        ? db.expense.findMany({
            where: { id: { in: expenseIds }, caseId, case: { firmId: user.firmId }, ...unbilledExpenseWhere() },
            orderBy: { date: 'asc' },
          })
        : [],
    ]);

    // รายการที่หายไประหว่างทางแปลว่ามีคนออกบิลไปแล้ว หรือไม่ได้อยู่ในคดีนี้
    if (billedTime.length !== timeEntryIds.length) {
      throw new BadRequestException('บันทึกเวลาบางรายการถูกออกบิลไปแล้ว หรือไม่ได้อยู่ในคดีนี้');
    }
    if (billedExpenses.length !== expenseIds.length) {
      throw new BadRequestException(
        'ค่าใช้จ่ายบางรายการถูกออกบิลไปแล้ว ยังไม่อนุมัติ ตั้งเป็นสำนักงานออกเอง หรือไม่ได้อยู่ในคดีนี้',
      );
    }

    const timeById = new Map(billedTime.map(entry => [entry.id, entry]));
    const expenseById = new Map(billedExpenses.map(expense => [expense.id, expense]));
    const lineItems = [
      ...timeEntryLines.map((line, index) => {
        const entry = timeById.get(line.id)!;
        return {
          sortOrder: line.sortOrder ?? index,
          description: line.description ?? (entry.description || 'ค่าทนายความ'),
          quantity: entry.hours,
          unitPrice: entry.rate,
          amount: this.round2(entry.hours * entry.rate),
          taxClass: line.taxClass ?? dto.feeTaxClass ?? TaxClass.LITIGATION_EXEMPT,
        };
      }),
      ...expenseLines.map((line, index) => {
        const expense = expenseById.get(line.id)!;
        return {
          sortOrder: line.sortOrder ?? billedTime.length + index,
          description: line.description ?? expense.description,
          quantity: 1,
          unitPrice: expense.amount,
          amount: expense.amount,
          taxClass: line.taxClass ?? TaxClass.DISBURSEMENT,
        };
      }),
      ...milestoneLines.map((line, index) => {
        const m = milestoneById.get(line.id)!;
        const amount = m.closeAmount ?? m.amount;
        return { sortOrder: line.sortOrder ?? billedTime.length + billedExpenses.length + index,
          description: line.description ?? m.label, quantity: 1, unitPrice: amount, amount, taxClass: m.caseFee.feeTaxClass };
      }),
      ...(dto.lineItems ?? []).map((item, index) => ({
        sortOrder: item.sortOrder ?? billedTime.length + billedExpenses.length + milestones.length + index,
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        amount: this.round2(item.quantity * item.unitPrice),
        taxClass: item.taxClass ?? TaxClass.LITIGATION_EXEMPT,
      })),
    ].sort((a, b) => a.sortOrder - b.sortOrder)
      // Persist stable source-order ties; reads sort by sortOrder then random UUID.
      .map((line, sortOrder) => ({ ...line, sortOrder }));
    // ใบที่ออกจากคดีหรือ intake ต้องมีรายการ ส่วนใบเปล่าที่ทำไว้ให้ลูกค้าดูก่อน ยังไม่มีก็ได้
    if (!lineItems.length && (caseId || intakeId)) {
      throw new BadRequestException('ใบแจ้งหนี้ต้องมีรายการอย่างน้อยหนึ่งบรรทัด');
    }
    const subtotal = lineItems.filter(item => item.taxClass !== TaxClass.DISBURSEMENT).reduce((sum, item) => sum + item.amount, 0);
    const discountAmount = dto.discountAmount ?? 0;
    const discountReason = dto.discountReason?.trim() || null;
    this.assertValidDiscount(subtotal, discountAmount, discountReason);
    const firm = await db.firm.findUnique({ where: { id: user.firmId }, select: { vatRegistered: true } });
    if (!firm) throw new NotFoundException('ไม่พบสำนักงาน');

    // ลูกค้าของงาน: จากคดีก่อน ไม่มีคดีก็จากเรื่องที่รับเข้ามา
    const caseCustomers = caseId
      ? await db.caseCustomer.findMany({
          where: { caseId, case: { firmId: user.firmId } },
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          select: { customerId: true, sharePercent: true },
        })
      : intakeId
        ? await db.intakeCustomer.findMany({
            where: { intakeId, intake: { firmId: user.firmId } },
            orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
            select: { customerId: true, sharePercent: true },
          })
        : [];

    // ผู้รับบิล: ตามที่สั่งมา > ลูกค้าของคดี > ไม่มีเลยก็ออกใบเดียวแบบไม่ผูกลูกค้า
    const recipients: { customerId: string | null; sharePercent: number }[] = dto.splits
      ? dto.splits.map((split) => ({ customerId: split.customerId, sharePercent: split.sharePercent }))
      : dto.billToCustomerId
        ? [{ customerId: dto.billToCustomerId, sharePercent: 100 }]
        : caseCustomers.length
          ? caseCustomers.map((customer) => ({
              customerId: customer.customerId,
              // สัดส่วนที่ยังไม่ตกลงกัน ถือว่าหารเท่ากับรายอื่นที่ก็ยังไม่ตกลง
              sharePercent: customer.sharePercent ?? 100 / caseCustomers.length,
            }))
          : [{ customerId: null, sharePercent: 100 }];

    if (dto.splits) {
      const known = new Set(caseCustomers.map((customer) => customer.customerId));
      const stranger = dto.splits.find((split) => !known.has(split.customerId));
      if (stranger) {
        throw new BadRequestException('วางบิลได้เฉพาะผู้ว่าจ้างที่ผูกกับคดีหรือเรื่องนี้');
      }
    }

    if (discountAmount > 0 && recipients.length > 1) {
      // ส่วนลดใส่รายใบ ไม่กระจายข้ามกลุ่ม — ออกใบก่อนแล้วใส่ทีละใบที่ PATCH invoices/:id/discount
      throw new BadRequestException('ใบแจ้งหนี้ที่แบ่งผู้จ่าย ใส่ส่วนลดตอนสร้างไม่ได้ — ออกใบก่อน แล้วใส่ส่วนลดทีละใบ');
    }
    // ใบที่แบ่งจากชุดเดียวกันใช้ splitGroupId ร่วมกัน; ใบเดียวไม่มี
    const splitGroupId = recipients.length > 1 ? randomUUID() : null;

    const shares = recipients.map(recipient => recipient.sharePercent);
    const allocations = lineItems.map(line => this.allocate(line.amount, shares));
    const recipientLines = recipients.map((recipient, index) => recipients.length === 1 ? lineItems : lineItems.map((line, i) => ({
      ...line, description: `${line.description} (ส่วนแบ่ง ${recipient.sharePercent}%)`,
      quantity: 1, unitPrice: allocations[i][index], amount: allocations[i][index],
    })));
    const totals = recipientLines.map(lines => this.invoiceTotals(lines, recipients.length === 1 ? discountAmount : 0, firm.vatRegistered, 0.07));

    const create = async (tx: Prisma.TransactionClient) => {
      // เทมเพลตที่เลือกตอนออกใบ — ตรวจว่าเป็นของสำนักงานนี้ แล้วเก็บไว้กับใบ (ส่งเมื่อไรก็ใช้เทมเพลตนี้ เว้นแต่เลือกใหม่)
      const templateSnapshots = dto.templateId
        ? await Promise.all(recipients.map(r => resolveTemplate(tx, user.firmId, 'INVOICE', r.customerId, dto.templateId)))
        : null;
      const numbers =
        recipients.length === 1 && dto.invoiceNumber
          ? [dto.invoiceNumber]
          : await this.nextInvoiceNumbers(tx, recipients.length);

      const invoices = await Promise.all(
        recipients.map((recipient, index) =>
          tx.invoice.create({
            data: {
              firmId: user.firmId,
              caseId,
              intakeId,
              invoiceNumber: numbers[index],
              totalAmount: totals[index].totalAmount,
              vatAmount: totals[index].vatAmount,
              vatRate: 0.07,
              feeTaxClass: dto.feeTaxClass ?? TaxClass.LITIGATION_EXEMPT,
              discountAmount: recipients.length === 1 ? discountAmount : 0,
              discountReason: recipients.length === 1 && discountAmount > 0 ? discountReason : null,
              splitGroupId,
              dueAt: dto.dueAt ? new Date(dto.dueAt) : undefined,
              createdById: user.id,
              billToCustomerId: recipient.customerId,
              ...(templateSnapshots ? { templateSnapshot: templateSnapshots[index] as unknown as Prisma.InputJsonValue } : {}),
              lineItems: { create: recipientLines[index] },
            },
            include: { lineItems: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }, billToCustomer: { select: { id: true, name: true } } },
          }),
        ),
      );

      if (discountAmount > 0) {
        await tx.auditLog.create({
          data: {
            firmId: user.firmId,
            userId: user.id,
            action: 'INVOICE_DISCOUNT_SET',
            metadata: { invoiceId: invoices[0].id, subtotal, discountAmount, reason: discountReason },
          },
        });
      }

      // งานถูกเก็บเงินครั้งเดียวแม้จะแบ่งเป็นหลายใบ จึงผูกไว้กับใบของผู้จ่ายหลัก
      const primaryInvoiceId = invoices[0].id;
      if (billedTime.length) {
        const claimed = await tx.timeEntry.updateMany({
          where: { id: { in: billedTime.map((entry) => entry.id) }, caseId, case: { firmId: user.firmId }, ...unbilledTimeWhere() },
          data: { invoiceId: primaryInvoiceId },
        });
        if (claimed.count !== billedTime.length) throw new ConflictException('รายการเวลาถูกออกบิลแล้ว กรุณาโหลดล่าสุด');
      }
      if (billedExpenses.length) {
        const claimed = await tx.expense.updateMany({
          where: { id: { in: billedExpenses.map((expense) => expense.id) }, caseId, case: { firmId: user.firmId }, ...unbilledExpenseWhere() },
          data: { invoiceId: primaryInvoiceId },
        });
        if (claimed.count !== billedExpenses.length) throw new ConflictException('ค่าใช้จ่ายถูกออกบิลแล้ว กรุณาโหลดล่าสุด');
      }

      if (milestoneIds.length) {
        const claimed = await tx.caseFeeMilestone.updateMany({
          where: { id: { in: milestoneIds }, firmId: user.firmId, caseId, invoiceId: null, status: { in: ['PENDING', 'PARTIAL'] } },
          data: { status: 'INVOICED', invoiceId: primaryInvoiceId },
        });
        if (claimed.count !== milestoneIds.length) throw new ConflictException('งวดถูกออกบิลแล้ว กรุณาโหลดล่าสุด');
      }
      return invoices;
    };
    return tx ? create(tx) : this.prisma.$transaction(create);
  }
}
