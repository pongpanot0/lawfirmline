/** เงินรับฝากจากลูกความ รายคดี. Not the staff cash advance (เงินสำรองจ่าย). */
export const CLIENT_MONEY_KINDS = ['DEPOSIT', 'EXPENSE', 'INVOICE', 'REFUND'] as const;
export type ClientMoneyKind = (typeof CLIENT_MONEY_KINDS)[number];

export const CLIENT_MONEY_KIND_LABELS: Record<ClientMoneyKind, string> = {
  DEPOSIT: 'รับเงินฝาก',
  EXPENSE: 'จ่ายค่าใช้จ่าย',
  INVOICE: 'หักเข้าใบแจ้งหนี้',
  REFUND: 'คืนเงินลูกความ',
};

/** How a deposit arrives or a refund leaves. */
export const CLIENT_MONEY_METHODS = ['TRANSFER', 'CASH', 'CHEQUE', 'OTHER'] as const;
export type ClientMoneyMethod = (typeof CLIENT_MONEY_METHODS)[number];

export interface ClientMoneyEntryView {
  id: string;
  kind: ClientMoneyKind;
  /** Always positive; DEPOSIT adds, every other kind subtracts. */
  amount: number;
  /** YYYY-MM-DD */
  occurredAt: string;
  method: ClientMoneyMethod | null;
  /** Expense description, invoice number, or the note. */
  label: string;
  note: string | null;
  createdByName: string;
  /** Balance right after this entry; a voided entry repeats the balance before it. */
  balanceAfter: number;
  voidedAt: string | null;
  voidReason: string | null;
  /** false for INVOICE entries and for entries already voided. */
  canVoid: boolean;
}

export interface ClientMoneyView {
  balance: number;
  deposited: number;
  used: number;
  /** Newest first. */
  entries: ClientMoneyEntryView[];
  /** Approved, billable, not invoiced, not written off, not already paid from client money. */
  payableExpenses: { id: string; description: string; date: string; amount: number }[];
  /** Sent and still outstanding. */
  payableInvoices: { id: string; invoiceNumber: string; outstanding: number }[];
  /** Capability and plan both allow writing. */
  canManage: boolean;
}

export interface ClientMoneySummary {
  total: number;
  cases: { caseId: string; ownRef: string; title: string; balance: number }[];
}

/** Satang arithmetic: money never goes through binary fractions. */
export function clientMoneyBalance(
  entries: { kind: ClientMoneyKind; amount: number; voidedAt: unknown }[],
): number {
  const satang = entries.reduce((sum, entry) => {
    if (entry.voidedAt) return sum;
    const value = Math.round(entry.amount * 100);
    return entry.kind === 'DEPOSIT' ? sum + value : sum - value;
  }, 0);
  return satang / 100;
}
