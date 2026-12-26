import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AuthUser, CLIENT_MONEY_KIND_LABELS, ClientMoneyKind, ClientMoneyMethod, ClientMoneySummary, ClientMoneyView,
  clientMoneyBalance, hasFirmCapability, planHasFeature,
} from '@lawfirm/shared';
import { InvoiceStatus, PaymentMethod, Prisma } from '../generated/prisma';
import { PrismaService } from '../prisma/prisma.module';
import { bangkokDayKey } from '../common/utils/bangkok-time';
import { CollectionsService } from './collections.service';
import { CreateClientMoneyEntryDto } from './dto/client-money.dto';
import { settledAmount } from './settlement';
import { unbilledExpenseWhere } from './unbilled';

const round = (n: number) => Math.round(n * 100) / 100;
const dayKey = (date: Date) => date.toISOString().slice(0, 10);

type Movement = { kind: ClientMoneyKind; amount: number; occurredAt: Date; createdAt: Date; voidedAt: Date | null };

const byDate = (a: Movement, b: Movement) =>
  a.occurredAt.getTime() - b.occurredAt.getTime() || a.createdAt.getTime() - b.createdAt.getTime();

/** The ledger must hold on every date, not only today: a back-dated withdrawal cannot precede its deposit. */
function assertNeverNegative(movements: Movement[]) {
  const live = movements.filter((m) => !m.voidedAt).sort(byDate);
  for (let i = 0; i < live.length; i++) {
    const after = clientMoneyBalance(live.slice(0, i + 1));
    if (after < 0) {
      throw new BadRequestException(
        `เงินรับฝาก ณ วันที่ ${dayKey(live[i].occurredAt).split('-').reverse().join('/')} ไม่พอ ขาดอีก ${Math.abs(after).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท`,
      );
    }
  }
}

@Injectable()
export class ClientMoneyService {
  constructor(private readonly prisma: PrismaService, private readonly collections: CollectionsService) {}

  async view(user: AuthUser, caseId: string): Promise<ClientMoneyView> {
    const canManage = hasFirmCapability(user.firmRole, 'manageInvoices')
      && (!!user.planGrandfathered || planHasFeature(user.subscriptionPlan, 'reporting'));
    const [rows, expenses, invoices] = await Promise.all([
      this.prisma.clientMoneyEntry.findMany({
        where: { caseId, firmId: user.firmId },
        include: {
          createdBy: { select: { firstName: true, lastName: true } },
          expense: { select: { description: true } },
          invoicePayment: { select: { invoice: { select: { invoiceNumber: true } } } },
        },
      }),
      canManage
        ? this.prisma.expense.findMany({
            where: { caseId, case: { firmId: user.firmId }, ...unbilledExpenseWhere() },
            select: { id: true, description: true, date: true, amount: true }, orderBy: { date: 'asc' },
          })
        : [],
      canManage
        ? this.prisma.invoice.findMany({
            where: { caseId, firmId: user.firmId, status: InvoiceStatus.SENT },
            select: { id: true, invoiceNumber: true, totalAmount: true, payments: true }, orderBy: { createdAt: 'asc' },
          })
        : [],
    ]);

    const ordered = rows.map((row) => ({ ...row, amount: Number(row.amount) })).sort(byDate);
    const entries = ordered.map((row, i) => ({
      id: row.id,
      kind: row.kind as ClientMoneyKind,
      amount: row.amount,
      occurredAt: dayKey(row.occurredAt),
      method: row.kind === 'DEPOSIT' || row.kind === 'REFUND' ? (row.method as ClientMoneyMethod | null) : null,
      // A voided EXPENSE entry has released its expense, so its description comes from the note saved with it.
      label: row.expense?.description ?? row.invoicePayment?.invoice.invoiceNumber ?? (row.kind === 'EXPENSE' ? row.note : null) ?? CLIENT_MONEY_KIND_LABELS[row.kind],
      note: row.kind === 'EXPENSE' ? null : row.note,
      createdByName: `${row.createdBy.firstName} ${row.createdBy.lastName}`.trim(),
      balanceAfter: clientMoneyBalance(ordered.slice(0, i + 1)),
      voidedAt: row.voidedAt?.toISOString() ?? null,
      voidReason: row.voidReason,
      canVoid: canManage && !row.voidedAt && row.kind !== 'INVOICE',
    })).reverse();

    const balance = clientMoneyBalance(ordered);
    const deposited = clientMoneyBalance(ordered.filter((row) => row.kind === 'DEPOSIT'));
    return {
      balance, deposited, used: round(deposited - balance), entries, canManage,
      payableExpenses: expenses.map((e) => ({ id: e.id, description: e.description, date: bangkokDayKey(e.date), amount: round(e.amount) })),
      payableInvoices: invoices
        .map((i) => ({ id: i.id, invoiceNumber: i.invoiceNumber, outstanding: round(i.totalAmount - settledAmount(i.payments)) }))
        .filter((i) => i.outstanding > 0),
    };
  }

  /** Includes deleted cases: the money is still the client's, and the total has to match the bank. */
  async summary(user: AuthUser): Promise<ClientMoneySummary> {
    const rows = await this.prisma.clientMoneyEntry.groupBy({
      by: ['caseId', 'kind'], where: { firmId: user.firmId, voidedAt: null }, _sum: { amount: true },
    });
    const byCase = new Map<string, { kind: ClientMoneyKind; amount: number; voidedAt: null }[]>();
    for (const row of rows) {
      byCase.set(row.caseId, [...(byCase.get(row.caseId) ?? []), { kind: row.kind, amount: Number(row._sum.amount ?? 0), voidedAt: null }]);
    }
    const cases = await this.prisma.case.findMany({
      where: { firmId: user.firmId, id: { in: [...byCase.keys()] } }, select: { id: true, ownRef: true, title: true },
    });
    const items = cases
      .map((c) => ({ caseId: c.id, ownRef: c.ownRef, title: c.title, balance: clientMoneyBalance(byCase.get(c.id)!) }))
      .filter((c) => c.balance > 0)
      .sort((a, b) => b.balance - a.balance);
    return { total: round(items.reduce((sum, c) => sum + c.balance, 0)), cases: items };
  }

  async create(user: AuthUser, caseId: string, dto: CreateClientMoneyEntryDto): Promise<ClientMoneyView> {
    const occurredAt = new Date(`${dto.occurredAt}T00:00:00.000Z`);
    if (Number.isNaN(occurredAt.getTime()) || dayKey(occurredAt) !== dto.occurredAt || dto.occurredAt > bangkokDayKey(new Date())) {
      throw new BadRequestException('ระบุวันที่จริงและไม่เกินวันนี้');
    }
    if (dto.kind !== 'EXPENSE' && !dto.amount) throw new BadRequestException('ระบุจำนวนเงินมากกว่า 0');
    if ((dto.kind === 'DEPOSIT' || dto.kind === 'REFUND') && !dto.method) throw new BadRequestException('เลือกวิธีรับหรือคืนเงิน');
    if (dto.kind === 'EXPENSE' && !dto.expenseId) throw new BadRequestException('เลือกค่าใช้จ่าย');
    if (dto.kind === 'INVOICE' && !dto.invoiceId) throw new BadRequestException('เลือกใบแจ้งหนี้');

    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockLedger(tx, user, caseId);
      const repeated = await tx.clientMoneyEntry.findUnique({
        where: { firmId_createRequestId: { firmId: user.firmId, createRequestId: dto.createRequestId } },
        include: { expense: { select: { id: true } }, invoicePayment: { select: { invoiceId: true } } },
      });
      if (repeated) {
        const same = repeated.caseId === caseId && repeated.kind === dto.kind && dayKey(repeated.occurredAt) === dto.occurredAt
          && (dto.kind === 'EXPENSE' ? repeated.expense?.id === dto.expenseId : Number(repeated.amount) === dto.amount && repeated.note === (dto.note || null))
          && ((dto.kind !== 'DEPOSIT' && dto.kind !== 'REFUND') || repeated.method === dto.method)
          && (dto.kind !== 'INVOICE' || repeated.invoicePayment?.invoiceId === dto.invoiceId);
        if (!same) throw new ConflictException('รายการนี้ถูกบันทึกไปแล้วด้วยข้อมูลอื่น ปิดหน้าต่างแล้วเปิดใหม่');
        return;
      }

      let amount = dto.amount ?? 0;
      let note = dto.note || null;
      if (dto.kind === 'EXPENSE') {
        const expense = await tx.expense.findFirst({
          where: { id: dto.expenseId, caseId, case: { firmId: user.firmId }, ...unbilledExpenseWhere() }, select: { amount: true, description: true },
        });
        if (!expense) throw new ConflictException('ค่าใช้จ่ายนี้ยังไม่อนุมัติ ออกใบแจ้งหนี้แล้ว หรือจ่ายไปแล้ว กรุณาโหลดล่าสุด');
        amount = round(expense.amount);
        note = expense.description;
        if (amount <= 0) throw new BadRequestException('ค่าใช้จ่ายนี้ไม่มียอดให้จ่าย');
      }
      assertNeverNegative([...before, { kind: dto.kind, amount, occurredAt, createdAt: new Date(), voidedAt: null }]);

      let invoicePaymentId: string | null = null;
      if (dto.kind === 'INVOICE') {
        const invoice = await tx.invoice.findFirst({ where: { id: dto.invoiceId, caseId, firmId: user.firmId }, select: { id: true } });
        if (!invoice) throw new NotFoundException('ไม่พบใบแจ้งหนี้ในคดีนี้');
        // Refuses drafts, paid invoices and overpayment, and issues the receipt.
        const { payment } = await this.collections.recordPaymentInTransaction(tx, user, invoice.id, {
          amount, receivedAt: dto.occurredAt, method: PaymentMethod.CLIENT_MONEY, note: dto.note, createRequestId: `client-money:${dto.createRequestId}`,
        });
        invoicePaymentId = payment.id;
      }

      const entry = await tx.clientMoneyEntry.create({
        data: {
          firmId: user.firmId, caseId, kind: dto.kind, amount, occurredAt, note, invoicePaymentId,
          method: dto.kind === 'DEPOSIT' || dto.kind === 'REFUND' ? dto.method : null,
          createRequestId: dto.createRequestId, createdById: user.id,
        },
      });
      if (dto.kind === 'EXPENSE') {
        // Conditional claim, like invoiceId: billing the same expense at the same moment lets only one side win.
        const claimed = await tx.expense.updateMany({
          where: { id: dto.expenseId, caseId, ...unbilledExpenseWhere() }, data: { clientMoneyEntryId: entry.id },
        });
        if (claimed.count !== 1) throw new ConflictException('ค่าใช้จ่ายเปลี่ยนไปแล้ว กรุณาโหลดล่าสุด');
      }
      await this.audit(tx, user, 'CLIENT_MONEY_RECORDED', { caseId, entryId: entry.id, kind: dto.kind, amount });
    }).catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('รายการนี้ถูกบันทึกไปแล้ว กรุณาโหลดล่าสุด');
      }
      throw error;
    });
    return this.view(user, caseId);
  }

  async void(user: AuthUser, caseId: string, id: string, reason: string): Promise<ClientMoneyView> {
    await this.prisma.$transaction(async (tx) => {
      const rows = await this.lockLedger(tx, user, caseId);
      const entry = rows.find((row) => row.id === id);
      if (!entry) throw new NotFoundException('ไม่พบรายการเงินรับฝาก');
      if (entry.voidedAt) return;
      if (entry.kind === 'INVOICE') throw new BadRequestException('รายการที่หักเข้าใบแจ้งหนี้และออกใบเสร็จแล้วยกเลิกไม่ได้');
      assertNeverNegative(rows.filter((row) => row.id !== id));
      await tx.clientMoneyEntry.update({ where: { id }, data: { voidedAt: new Date(), voidedById: user.id, voidReason: reason } });
      await tx.expense.updateMany({ where: { clientMoneyEntryId: id }, data: { clientMoneyEntryId: null } });
      await this.audit(tx, user, 'CLIENT_MONEY_VOIDED', { caseId, entryId: id, kind: entry.kind, amount: entry.amount, reason });
    });
    return this.view(user, caseId);
  }

  /** The Case row serialises every write to its ledger. */
  private async lockLedger(tx: Prisma.TransactionClient, user: AuthUser, caseId: string) {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Case" WHERE "id" = ${caseId} AND "firmId" = ${user.firmId} AND "deletedAt" IS NULL FOR UPDATE`;
    if (!locked.length) throw new NotFoundException('ไม่พบคดี');
    const rows = await tx.clientMoneyEntry.findMany({ where: { caseId, firmId: user.firmId } });
    return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
  }

  private audit(tx: Prisma.TransactionClient, user: AuthUser, action: string, metadata: Prisma.InputJsonObject) {
    return tx.auditLog.create({ data: { firmId: user.firmId, userId: user.id, action, metadata } });
  }
}
