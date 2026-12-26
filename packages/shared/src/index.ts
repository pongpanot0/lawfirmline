export * from './court-fees';
export * from './fee-packages';
export * from './invoice-totals';
export * from './document-templates';
export * from './task-operations';
export * from './work-summary';
export * from './task-routine';
export * from './firm-role';
export * from './firm-capabilities';
import { FirmRole } from './firm-role';

export enum Role {
  ADMIN = 'ADMIN',
  LAWYER = 'LAWYER',
}

/** Higher number = higher authority. Used for "assign only to roles below yours". */
export const FIRM_ROLE_RANK: Record<FirmRole, number> = {
  [FirmRole.OWNER]: 3,
  [FirmRole.SENIOR_LAWYER]: 2,
  [FirmRole.OFFICE_MANAGER]: 2,
  [FirmRole.LAWYER]: 1,
  [FirmRole.ASSISTANT]: 0,
  [FirmRole.EXTERNAL]: -1,
};

/** May `assigner` hand work to `assignee`? Self always allowed; otherwise only strictly lower roles. */
export function canAssignFirmRole(assigner: FirmRole, assignee: FirmRole): boolean {
  return FIRM_ROLE_RANK[assigner] > FIRM_ROLE_RANK[assignee];
}

export interface WorkflowStepDefinition {
  title: string;
  instructions?: string;
  role: FirmRole;
  durationDays: number;
  requiresReview?: boolean;
}

/** Subdomains that cannot be claimed as a firm slug. */
export const RESERVED_FIRM_SLUGS = [
  'www',
  'api',
  'app',
  'admin',
  'mail',
  'portal',
  'static',
  'assets',
] as const;

export const DEFAULT_ROOT_DOMAIN = 'samnuan.com';

export function isReservedFirmSlug(slug: string): boolean {
  return (RESERVED_FIRM_SLUGS as readonly string[]).includes(slug.toLowerCase());
}

/**
 * Extract firm slug from a Host header.
 * Returns null for apex / www / api / unknown hosts (no tenant).
 */
export function extractFirmSlugFromHost(
  hostHeader: string | null | undefined,
  rootDomain: string = DEFAULT_ROOT_DOMAIN,
): string | null {
  if (!hostHeader) return null;
  const host = hostHeader.split(':')[0]?.toLowerCase().trim();
  if (!host) return null;

  const root = rootDomain.toLowerCase();
  if (host === root || host === `www.${root}` || host === `api.${root}`) {
    return null;
  }
  if (host.endsWith(`.${root}`)) {
    const sub = host.slice(0, -(root.length + 1));
    if (!sub || sub.includes('.') || isReservedFirmSlug(sub)) return null;
    return sub;
  }

  // Dev: thesiambarristers.localhost
  if (host.endsWith('.localhost')) {
    const sub = host.slice(0, -'.localhost'.length);
    if (!sub || sub.includes('.') || isReservedFirmSlug(sub)) return null;
    return sub;
  }

  return null;
}

function splitHostPort(hostHeader: string): { hostname: string; port: string } {
  const trimmed = hostHeader.trim();
  const idx = trimmed.lastIndexOf(':');
  if (idx > -1 && /^\d+$/.test(trimmed.slice(idx + 1))) {
    return { hostname: trimmed.slice(0, idx).toLowerCase(), port: trimmed.slice(idx + 1) };
  }
  return { hostname: trimmed.toLowerCase(), port: '' };
}

/**
 * Build the origin for a firm's subdomain, preserving localhost/port for local dev.
 */
export function buildFirmAppOrigin(opts: {
  firmSlug: string;
  currentHost: string;
  protocol?: string;
  rootDomain?: string;
}): string {
  const rootDomain = (opts.rootDomain ?? DEFAULT_ROOT_DOMAIN).toLowerCase();
  const protocol = opts.protocol ?? 'https:';
  const { hostname, port } = splitHostPort(opts.currentHost);
  const slug = opts.firmSlug.toLowerCase();

  const isLocal =
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '127.0.0.1';

  if (isLocal) {
    const host = `${slug}.localhost${port ? `:${port}` : ''}`;
    return `${protocol}//${host}`;
  }

  return `${protocol}//${slug}.${rootDomain}`;
}

/** True when the browser is not already on the user's firm subdomain. */
export function needsFirmHostRedirect(
  currentHost: string,
  firmSlug: string,
  rootDomain: string = DEFAULT_ROOT_DOMAIN,
): boolean {
  const currentSlug = extractFirmSlugFromHost(currentHost, rootDomain);
  return currentSlug !== firmSlug.toLowerCase();
}

export enum SubscriptionPlan {
  /** One user, never lapses; where a firm lands when its trial or paid period ends. Not sold. */
  FREE = 'FREE',
  SOLO = 'SOLO',
  TEAM = 'TEAM',
  FIRM = 'FIRM',
  PROFESSIONAL = 'PROFESSIONAL',
}

export enum SubscriptionStatus {
  TRIAL = 'TRIAL',
  ACTIVE = 'ACTIVE',
  PAST_DUE = 'PAST_DUE',
  CANCELED = 'CANCELED',
  EXPIRED = 'EXPIRED',
}

/** Error `code` on the 402 an inactive firm gets for writes; clients show read-only state. */
export const SUBSCRIPTION_INACTIVE = 'SUBSCRIPTION_INACTIVE';

/** Firm may create/edit data. EXPIRED/CANCELED firms stay readable (read-only mode). */
export function subscriptionAllowsWrites(status: SubscriptionStatus): boolean {
  return status === SubscriptionStatus.TRIAL || status === SubscriptionStatus.ACTIVE || status === SubscriptionStatus.PAST_DUE;
}

export enum BillingPaymentStatus {
  PENDING = 'PENDING',
  PAID = 'PAID',
  FAILED = 'FAILED',
}

export enum BillingPeriod {
  MONTHLY = 'MONTHLY',
  YEARLY = 'YEARLY',
}

/** Yearly billing charges 10 months up front (2 months free). */
export const YEARLY_BILLED_MONTHS = 10;

export function planPriceThb(plan: SubscriptionPlan, period: BillingPeriod): number {
  const monthly = PLAN_CONFIG[plan].priceThb;
  return period === BillingPeriod.YEARLY ? monthly * YEARLY_BILLED_MONTHS : monthly;
}

/**
 * Plans a firm can buy. Solo (one person) is no longer sold: Apple 3.1.3(c) lets an app's
 * service be sold outside In-App Purchase only to organisations and groups. Firms already on
 * Solo keep it.
 */
export const SELLABLE_PLANS: readonly SubscriptionPlan[] = [
  SubscriptionPlan.TEAM,
  SubscriptionPlan.FIRM,
  SubscriptionPlan.PROFESSIONAL,
];

export type PlanFeature = 'reporting' | 'auditLogs';

export interface PlanConfig {
  plan: SubscriptionPlan;
  name: string;
  priceThb: number;
  maxUsers: number;
  /** Every case the firm holds, closed and archived included; null = no limit. */
  maxCases: number | null;
  /** Files the firm may keep, in GB. */
  storageGb: number;
  /** User-invoked AI actions included: per calendar month, or once ever when aiQuotaLifetime. */
  aiQuota: number;
  aiQuotaLifetime: boolean;
  features: string[];
  /** Office reports and invoices (billing documents). */
  hasAdvancedReporting: boolean;
  hasAuditLogs: boolean;
}

export const PLAN_CONFIG: Record<SubscriptionPlan, PlanConfig> = {
  [SubscriptionPlan.FREE]: {
    plan: SubscriptionPlan.FREE,
    name: 'Free',
    priceThb: 0,
    maxUsers: 1,
    maxCases: 15,
    storageGb: 1,
    aiQuota: 20,
    aiQuotaLifetime: true,
    features: ['จัดการคดี & เอกสาร (สูงสุด 15 คดี)', 'ปฏิทินนัดศาล', 'พอร์ทัลลูกความ', 'พื้นที่เก็บไฟล์ 1 GB', 'ทดลองใช้ AI ฟรี 20 ครั้ง'],
    hasAdvancedReporting: false,
    hasAuditLogs: false,
  },
  [SubscriptionPlan.SOLO]: {
    plan: SubscriptionPlan.SOLO,
    name: 'Solo',
    priceThb: 149,
    maxUsers: 1,
    maxCases: null,
    storageGb: 5,
    aiQuota: 100,
    aiQuotaLifetime: false,
    features: ['จัดการคดี & เอกสาร', 'ปฏิทินนัดศาล', 'พอร์ทัลลูกความ', 'แจ้งเตือนลูกความผ่าน LINE', 'พื้นที่เก็บไฟล์ 5 GB', 'ใช้ AI ได้ 100 ครั้ง/เดือน'],
    hasAdvancedReporting: false,
    hasAuditLogs: false,
  },
  [SubscriptionPlan.TEAM]: {
    plan: SubscriptionPlan.TEAM,
    name: 'Team',
    priceThb: 299,
    maxUsers: 3,
    maxCases: null,
    storageGb: 10,
    aiQuota: 200,
    aiQuotaLifetime: false,
    features: ['จัดการคดี & เอกสาร', 'ปฏิทินนัดศาล', 'พอร์ทัลลูกความ', 'มอบหมายงานในทีม', 'สิทธิ์ตามบทบาท', 'ปฏิทินว่าง/ติดศาลของทีม', 'พื้นที่เก็บไฟล์ 10 GB', 'ใช้ AI ได้ 200 ครั้ง/เดือน'],
    hasAdvancedReporting: false,
    hasAuditLogs: false,
  },
  [SubscriptionPlan.FIRM]: {
    plan: SubscriptionPlan.FIRM,
    name: 'Firm',
    priceThb: 699,
    maxUsers: 10,
    maxCases: null,
    storageGb: 50,
    aiQuota: 1000,
    aiQuotaLifetime: false,
    features: ['ทุกอย่างใน Team', 'รายงานภาพรวมสำนักงาน', 'Billing & ใบแจ้งหนี้', 'พื้นที่เก็บไฟล์ 50 GB', 'ใช้ AI ได้ 1,000 ครั้ง/เดือน'],
    hasAdvancedReporting: true,
    hasAuditLogs: false,
  },
  [SubscriptionPlan.PROFESSIONAL]: {
    plan: SubscriptionPlan.PROFESSIONAL,
    name: 'Professional',
    priceThb: 1490,
    maxUsers: 20,
    maxCases: null,
    storageGb: 200,
    aiQuota: 3000,
    aiQuotaLifetime: false,
    features: ['ทุกอย่างใน Firm', 'บันทึกการตรวจสอบ (Audit Log)', 'Priority support ในเวลาทำการ', 'พื้นที่เก็บไฟล์ 200 GB', 'ใช้ AI ได้ 3,000 ครั้ง/เดือน'],
    hasAdvancedReporting: true,
    hasAuditLogs: true,
  },
};

export const ADD_ONS = {
  AI_100: { priceThb: 99, credits: 100, storageGb: 0, days: null },
  AI_500: { priceThb: 399, credits: 500, storageGb: 0, days: null },
  AI_1500: { priceThb: 990, credits: 1500, storageGb: 0, days: null },
  AI_5000: { priceThb: 2490, credits: 5000, storageGb: 0, days: null },
  STORAGE_10GB: { priceThb: 99, credits: 0, storageGb: 10, days: 30 },
  STORAGE_50GB: { priceThb: 349, credits: 0, storageGb: 50, days: 30 },
  STORAGE_100GB: { priceThb: 590, credits: 0, storageGb: 100, days: 30 },
} as const;

export type AddOnKind = keyof typeof ADD_ONS;

export interface AiBalance {
  unlimited: boolean;
  period: 'LIFETIME' | 'MONTH';
  /** null for unlimited firms. */
  planQuota: number | null;
  planUsed: number;
  planRemaining: number | null;
  packRemaining: number;
  remaining: number | null;
}

export interface StorageUsage {
  unlimited: boolean;
  usedBytes: number;
  planGb: number;
  addOnGb: number;
  /** null for unlimited firms. */
  limitBytes: number | null;
}

/**
 * Add-on packs are sold to Team and up only: a one-person firm counts as an individual, and
 * Apple 3.1.3(c) allows selling outside In-App Purchase to organisations only (same reason Solo is not sold).
 */
export function canBuyAddOns(plan: SubscriptionPlan | null | undefined): boolean {
  return !!plan && SELLABLE_PLANS.includes(plan);
}

export interface BillingUsage {
  ai: AiBalance;
  storage: StorageUsage;
  /** Owner of this firm's plan may buy packs (see canBuyAddOns). */
  canBuyAddOns: boolean;
  addOns: Array<{
    kind: AddOnKind;
    credits: number;
    storageGb: number;
    amountThb: number;
    createdAt: string;
    expiresAt: string | null;
  }>;
  prices: Array<{ kind: AddOnKind; priceThb: number; credits: number; storageGb: number; days: number | null }>;
}

export interface AiCreditsEstimate {
  items: Array<{ documentId: string; pages: number; scanned: boolean; credits: number }>;
  total: number;
  balance: AiBalance;
}

export interface AddOnCheckoutRequest {
  addOn: AddOnKind;
  paymentMethod?: 'card' | 'promptpay';
}

export interface AddOnCheckoutResponse {
  url: string;
}

/**
 * Firms created before this keep reports, invoices, audit logs, storage and AI as they had
 * them (their price never promised the limits). Free firms are never exempt.
 */
export const PLAN_GATES_START = new Date('2026-11-15T00:00:00+07:00');

export function planGrandfathered(plan: SubscriptionPlan | null, firmCreatedAt: Date): boolean {
  return plan !== SubscriptionPlan.FREE && firmCreatedAt < PLAN_GATES_START;
}

export function planHasFeature(plan: SubscriptionPlan | null, feature: PlanFeature): boolean {
  if (!plan) return true; // no plan on record (internal firms): nothing to gate
  const cfg = PLAN_CONFIG[plan];
  return feature === 'reporting' ? cfg.hasAdvancedReporting : cfg.hasAuditLogs;
}

export const TRIAL_DAYS = 30;

/** Error `code` on the 403 for adding a case past the plan's maxCases. */
export const PLAN_LIMIT_CASES = 'PLAN_LIMIT_CASES';
export const PLAN_LIMIT_CUSTOM_FIELDS = 'PLAN_LIMIT_CUSTOM_FIELDS';
/** Error `code` on the 403 for a feature the firm's plan does not include. */
export const PLAN_FEATURE_LOCKED = 'PLAN_FEATURE_LOCKED';
/** Error `code` on the 403 when the plan's AI actions are used up. */
export const PLAN_LIMIT_AI = 'PLAN_LIMIT_AI';
/** Error `code` on the 403 when an upload would pass the plan's storage. */
export const PLAN_LIMIT_STORAGE = 'PLAN_LIMIT_STORAGE';

/** Placeholder client name when creating a case before client details are known. */
export const TMP_CLIENT_PLACEHOLDER = 'tmp';

export enum CaseStatus {
  OPEN = 'OPEN',
  DRAFTING = 'DRAFTING',
  COURT_DATE = 'COURT_DATE',
  IN_PROGRESS = 'IN_PROGRESS',
  PENDING = 'PENDING',
  CLOSED = 'CLOSED',
  ARCHIVED = 'ARCHIVED',
}

/**
 * ขั้นตอนของคดีในกระบวนพิจารณา — คนละเรื่องกับ {@link CaseStatus} ที่บอกเพียงว่า
 * งานยังเดินอยู่หรือไม่. เรียงตามลำดับที่คดีเดินจริง; `CASE_STAGE_ORDER`
 * ใช้ลำดับนี้วาดแถบความคืบหน้า.
 */
export enum CaseStage {
  INTAKE_REVIEW = 'INTAKE_REVIEW',
  FACT_GATHERING = 'FACT_GATHERING',
  PRE_LITIGATION = 'PRE_LITIGATION',
  FILING = 'FILING',
  ANSWER = 'ANSWER',
  MEDIATION = 'MEDIATION',
  HEARING = 'HEARING',
  AWAITING_JUDGMENT = 'AWAITING_JUDGMENT',
  ENFORCEMENT = 'ENFORCEMENT',
  CLOSING = 'CLOSING',
  APPEAL = 'APPEAL',
  SUPREME = 'SUPREME',
}

export enum CaseOutcome {
  WON = 'WON',
  LOST = 'LOST',
  SETTLED = 'SETTLED',
  /** ไกล่เกลี่ยสำเร็จ (ผ่านศาล/ศูนย์ไกล่เกลี่ย) — แยกจาก SETTLED ที่ตกลงกันเอง */
  MEDIATED = 'MEDIATED',
  WITHDRAWN = 'WITHDRAWN',
  IN_PROGRESS = 'IN_PROGRESS',
}

export const CASE_STAGE_ORDER: CaseStage[] = [
  CaseStage.FACT_GATHERING,
  CaseStage.PRE_LITIGATION,
  CaseStage.FILING,
  CaseStage.ANSWER,
  CaseStage.MEDIATION,
  CaseStage.HEARING,
  CaseStage.AWAITING_JUDGMENT,
  CaseStage.APPEAL,
  CaseStage.SUPREME,
  CaseStage.ENFORCEMENT,
  CaseStage.CLOSING,
];

/** Position in CASE_STAGE_ORDER; INTAKE_REVIEW (hidden alias) is −1, before everything. */
export function caseStageIndex(stage: CaseStage | string | null | undefined): number {
  return CASE_STAGE_ORDER.indexOf(stage as CaseStage);
}

/** FACT_GATHERING and PRE_LITIGATION are one pre-filing band: moving between them is not backward. */
function stageBandIndex(stage: CaseStage | string | null | undefined): number {
  return stage === CaseStage.FACT_GATHERING ? caseStageIndex(CaseStage.PRE_LITIGATION) : caseStageIndex(stage);
}

/** Moving to an earlier stage — needs a note. */
export function isBackwardStage(from: CaseStage | string | null | undefined, to: CaseStage | string): boolean {
  return stageBandIndex(to) < stageBandIndex(from);
}

export const CASE_STAGE_LABELS_TH: Record<CaseStage, string> = {
  [CaseStage.INTAKE_REVIEW]: 'รับเรื่อง/ตรวจรับงาน',
  [CaseStage.FACT_GATHERING]: 'รวบรวมข้อเท็จจริง',
  [CaseStage.PRE_LITIGATION]: 'ก่อนฟ้อง',
  [CaseStage.FILING]: 'ยื่นฟ้อง',
  [CaseStage.ANSWER]: 'ยื่นคำให้การ',
  [CaseStage.MEDIATION]: 'ไกล่เกลี่ย',
  [CaseStage.HEARING]: 'สืบพยาน',
  [CaseStage.AWAITING_JUDGMENT]: 'รอคำพิพากษา',
  [CaseStage.ENFORCEMENT]: 'บังคับคดี',
  [CaseStage.CLOSING]: 'ปิดคดี',
  [CaseStage.APPEAL]: 'อุทธรณ์',
  [CaseStage.SUPREME]: 'ฎีกา',
};

/**
 * ขั้นตอนของงานรับเรื่อง — แยกจากผลลัพธ์ (IntakeStatus)
 * เรียงตามลำดับที่งานเดินจริง
 */
export enum IntakeStage {
  NEW_INQUIRY = 'NEW_INQUIRY',
  CONTACTED = 'CONTACTED',
  SCREENING = 'SCREENING',
  CONFLICT_CHECK = 'CONFLICT_CHECK',
  CONSULT_SCHEDULED = 'CONSULT_SCHEDULED',
  CONSULTED = 'CONSULTED',
  WAITING_DOCUMENTS = 'WAITING_DOCUMENTS',
  PRE_LITIGATION_NOTICE = 'PRE_LITIGATION_NOTICE',
  PROPOSAL = 'PROPOSAL',
  CLOSED = 'CLOSED',
}

export const INTAKE_STAGE_ORDER: IntakeStage[] = [
  IntakeStage.NEW_INQUIRY,
  IntakeStage.CONTACTED,
  IntakeStage.SCREENING,
  IntakeStage.CONFLICT_CHECK,
  IntakeStage.CONSULT_SCHEDULED,
  IntakeStage.CONSULTED,
  IntakeStage.WAITING_DOCUMENTS,
  IntakeStage.PRE_LITIGATION_NOTICE,
  IntakeStage.PROPOSAL,
  IntakeStage.CLOSED,
];

export enum DocRequestStatus {
  REQUESTED = 'REQUESTED',
  RECEIVED = 'RECEIVED',
  MISSING = 'MISSING',
  NOT_APPLICABLE = 'NOT_APPLICABLE',
}

/**
 * เอกสารที่คาดว่าต้องมีตามประเภทงานก่อนฟ้อง พร้อมคำใบ้สำหรับจับคู่ชื่อไฟล์
 *
 * ใช้สองที่: ฝั่ง API เอาไป seed `IntakeDocumentRequest` ตอนเปิด checklist
 * ครั้งแรก และฝั่งเว็บเอา `hints` ไปเดาว่าไฟล์ที่อัปโหลดตรงกับช่องไหน
 */
export const PRE_LITIGATION_DOCUMENTS: Record<string, Array<{ label: string; hints: string[] }>> = {
  MEDICAL_CLAIM: [
    { label: 'กรมธรรม์ประกันภัย', hints: ['กรมธรรม์', 'policy', 'insurance'] },
    { label: 'แบบฟอร์มเรียกร้องค่าสินไหม', hints: ['สินไหม', 'claim form', 'claim'] },
    { label: 'เวชระเบียน', hints: ['เวชระเบียน', 'medical record', 'record'] },
    { label: 'Peer review / ความเห็นแพทย์ผู้ทบทวน', hints: ['peer review', 'review', 'ความเห็นแพทย์'] },
    { label: 'เอกสารสรุปโดยย่อเหตุการณ์', hints: ['สรุป', 'summary', 'เหตุการณ์', 'incident'] },
  ],
  TRANSPORT: [
    { label: 'เอกสารรับขน / ใบตราส่ง', hints: ['ใบตราส่ง', 'bill of lading', 'waybill'] },
    { label: 'หลักฐานความเสียหายหรือสูญหาย', hints: ['เสียหาย', 'damage', 'สูญหาย', 'loss'] },
    { label: 'สรุปเหตุการณ์และมูลค่าความเสียหาย', hints: ['สรุป', 'summary', 'เหตุการณ์', 'damage'] },
  ],
  GENERAL: [
    { label: 'เอกสารแสดงสิทธิหรือสัญญา', hints: ['สัญญา', 'contract', 'agreement'] },
    { label: 'หลักฐานความเสียหาย', hints: ['เสียหาย', 'damage'] },
    { label: 'สรุปโดยย่อเหตุการณ์', hints: ['สรุป', 'summary', 'เหตุการณ์'] },
  ],
};

export function preLitigationDocuments(preLitigationType: string | null | undefined) {
  return PRE_LITIGATION_DOCUMENTS[preLitigationType ?? 'GENERAL'] ?? PRE_LITIGATION_DOCUMENTS.GENERAL;
}

/** คำใบ้ของ label ที่มาจาก template — รายการที่ทนายพิมพ์เองไม่มีคำใบ้ */
export function documentHintsFor(label: string): string[] {
  for (const items of Object.values(PRE_LITIGATION_DOCUMENTS)) {
    const found = items.find((item) => item.label === label);
    if (found) return found.hints;
  }
  return [];
}

/** เอกสารที่สำนักงานขอบ่อยที่สุด — ใช้เป็นปุ่มเติม checklist เร็ว ไม่ใช่ข้อบังคับ */
export const COMMON_INTAKE_DOCUMENTS = [
  'สำเนาบัตรประชาชน',
  'สำเนาทะเบียนบ้าน',
  'สัญญา / เอกสารข้อตกลง',
  'ใบเสร็จ / หลักฐานการชำระเงิน',
  'เวชระเบียน / ใบรับรองแพทย์',
  'หนังสือโต้ตอบ',
  'ภาพถ่าย',
  'หลักฐานการสนทนา (LINE / แชท)',
  'หนังสือมอบอำนาจ',
] as const;

export enum DocumentCategory {
  PLEADING = 'PLEADING',
  EVIDENCE = 'EVIDENCE',
  CONTRACT = 'CONTRACT',
  CORRESPONDENCE = 'CORRESPONDENCE',
  COURT_ORDER = 'COURT_ORDER',
  IDENTITY = 'IDENTITY',
  MEDICAL = 'MEDICAL',
  FINANCIAL = 'FINANCIAL',
  INTERNAL = 'INTERNAL',
  OTHER = 'OTHER',
}

export enum ConflictResult {
  CLEAR = 'CLEAR',
  POTENTIAL_CONFLICT = 'POTENTIAL_CONFLICT',
  CONFLICT = 'CONFLICT',
  NEEDS_REVIEW = 'NEEDS_REVIEW',
}

export enum CourtLevel {
  TRIAL = 'TRIAL',
  APPEAL = 'APPEAL',
  SUPREME = 'SUPREME',
}

export const COURT_LEVEL_LABELS: Record<CourtLevel, string> = {
  [CourtLevel.TRIAL]: 'ศาลชั้นต้น',
  [CourtLevel.APPEAL]: 'ศาลอุทธรณ์',
  [CourtLevel.SUPREME]: 'ศาลฎีกา',
};

export enum TaskStatus {
  TODO = 'TODO',
  IN_PROGRESS = 'IN_PROGRESS',
  PENDING_REVIEW = 'PENDING_REVIEW',
  NEEDS_REVISION = 'NEEDS_REVISION',
  DONE = 'DONE',
}

/** Per-case helper role. Case Owner is stored on Case.leadLawyerId, not here. */
export enum AssignmentType {
  BUDDY = 'BUDDY',
}

export const ASSIGNMENT_TYPE_LABELS: Record<AssignmentType, string> = {
  [AssignmentType.BUDDY]: 'Buddy / ผู้ช่วย',
};

/** History of who a Task was assigned to / handed off to / rejected back to, and when. */
export enum TaskLogAction {
  ASSIGNED = 'ASSIGNED',
  HANDED_OFF = 'HANDED_OFF',
  REJECTED = 'REJECTED',
}

export enum TaskPriority {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
}

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  [TaskPriority.HIGH]: 'สูง',
  [TaskPriority.MEDIUM]: 'กลาง',
  [TaskPriority.LOW]: 'ต่ำ',
};

export const TASK_LABEL_MAX_COUNT = 10;
export const TASK_LABEL_MAX_LENGTH = 30;

/**
 * Labels are free text typed by lawyers; this is the one place their shape is
 * decided so the API and the chip input agree. Throws with a stable code so
 * callers can map it to their own error copy.
 */
export function normalizeTaskLabels(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const label = raw.trim();
    if (!label || seen.has(label)) continue;
    if (label.length > TASK_LABEL_MAX_LENGTH) throw new Error('TASK_LABEL_TOO_LONG');
    seen.add(label);
    out.push(label);
  }
  if (out.length > TASK_LABEL_MAX_COUNT) throw new Error('TASK_LABELS_TOO_MANY');
  return out;
}

export enum EventType {
  COURT_DATE = 'COURT_DATE',
  CLIENT_MEETING = 'CLIENT_MEETING',
  DEADLINE = 'DEADLINE',
  OTHER = 'OTHER',
}

export enum DateSuggestionStatus {
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  DISMISSED = 'DISMISSED',
}

export enum ExpenseStatus {
  /** Saved by its author and not yet claimed — no money is committed. */
  DRAFT = 'DRAFT',
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  PAID = 'PAID',
  REJECTED = 'REJECTED',
}

/** A batch of expenses submitted together for owner review. */
export enum ExpenseClaimStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  PAID = 'PAID',
  REJECTED = 'REJECTED',
}

export enum InvoiceStatus {
  DRAFT = 'DRAFT',
  SENT = 'SENT',
  PAID = 'PAID',
}

export enum KnowledgeCategory {
  SUMMARY = 'SUMMARY',
  CONTRACT = 'CONTRACT',
  COURT_ORDER = 'COURT_ORDER',
  CORRESPONDENCE = 'CORRESPONDENCE',
  OTHER = 'OTHER',
}

export enum ActivityType {
  /** ลงให้อัตโนมัติเมื่อสถานะ/ขั้นตอน/ผู้รับผิดชอบ/เอกสารเปลี่ยน — ไม่ใช่สิ่งที่คนกรอกเอง */
  STATUS_CHANGE = 'STATUS_CHANGE',
  STAGE_CHANGE = 'STAGE_CHANGE',
  ASSIGNMENT = 'ASSIGNMENT',
  DOCUMENT = 'DOCUMENT',
  COURT_DATE = 'COURT_DATE',
  CLIENT_MEETING = 'CLIENT_MEETING',
  FILING = 'FILING',
  DEADLINE = 'DEADLINE',
  NOTE = 'NOTE',
  TASK = 'TASK',
  OTHER = 'OTHER',
}

export enum ParticipantRole {
  PLAINTIFF = 'PLAINTIFF',
  JOINT_PLAINTIFF = 'JOINT_PLAINTIFF',
  DEFENDANT = 'DEFENDANT',
  JOINT_DEFENDANT = 'JOINT_DEFENDANT',
  PETITIONER = 'PETITIONER',
  RESPONDENT = 'RESPONDENT',
  WITNESS = 'WITNESS',
  EXPERT = 'EXPERT',
  OPPOSING_LAWYER = 'OPPOSING_LAWYER',
  OPPOSING_INSURER = 'OPPOSING_INSURER',
  OTHER = 'OTHER',
}

export enum ParticipantSide {
  OURS = 'OURS',
  OPPONENT = 'OPPONENT',
  NEUTRAL = 'NEUTRAL',
}

export const PARTICIPANT_ROLE_LABELS: Record<ParticipantRole, string> = {
  [ParticipantRole.PLAINTIFF]: 'โจทก์',
  [ParticipantRole.JOINT_PLAINTIFF]: 'โจทก์ร่วม',
  [ParticipantRole.DEFENDANT]: 'จำเลย',
  [ParticipantRole.JOINT_DEFENDANT]: 'จำเลยร่วม',
  [ParticipantRole.PETITIONER]: 'ผู้ร้อง',
  [ParticipantRole.RESPONDENT]: 'ผู้คัดค้าน',
  [ParticipantRole.WITNESS]: 'พยาน',
  [ParticipantRole.EXPERT]: 'ผู้เชี่ยวชาญ',
  [ParticipantRole.OPPOSING_LAWYER]: 'ทนายฝ่ายตรงข้าม',
  [ParticipantRole.OPPOSING_INSURER]: 'บริษัทประกันฝ่ายตรงข้าม',
  [ParticipantRole.OTHER]: 'อื่น ๆ',
};

export const PARTICIPANT_SIDE_LABELS: Record<ParticipantSide, string> = {
  [ParticipantSide.OURS]: 'ฝ่ายเรา',
  [ParticipantSide.OPPONENT]: 'ฝ่ายตรงข้าม',
  [ParticipantSide.NEUTRAL]: 'ผู้เกี่ยวข้อง',
};

const SIDE_ORDER: ParticipantSide[] = [ParticipantSide.OURS, ParticipantSide.OPPONENT, ParticipantSide.NEUTRAL];

export function groupParticipantsBySide<T extends { side: string }>(rows: T[]) {
  return SIDE_ORDER.map((side) => ({
    side,
    label: PARTICIPANT_SIDE_LABELS[side],
    items: rows.filter((row) => row.side === side),
  })).filter((group) => group.items.length > 0);
}

export enum InsuranceClaimStage {
  CLAIM_FILED = 'CLAIM_FILED',
  DENIED_OR_PARTIAL = 'DENIED_OR_PARTIAL',
  DEMAND_SENT = 'DEMAND_SENT',
  OIC_COMPLAINT = 'OIC_COMPLAINT',
  SUIT_FILED = 'SUIT_FILED',
}

export const INSURANCE_CLAIM_STAGE_ORDER: InsuranceClaimStage[] = [
  InsuranceClaimStage.CLAIM_FILED,
  InsuranceClaimStage.DENIED_OR_PARTIAL,
  InsuranceClaimStage.DEMAND_SENT,
  InsuranceClaimStage.OIC_COMPLAINT,
  InsuranceClaimStage.SUIT_FILED,
]

export const INSURANCE_CLAIM_STAGE_LABELS: Record<InsuranceClaimStage, string> = {
  [InsuranceClaimStage.CLAIM_FILED]: 'ยื่นเคลม',
  [InsuranceClaimStage.DENIED_OR_PARTIAL]: 'ถูกปฏิเสธ/จ่ายไม่ครบ',
  [InsuranceClaimStage.DEMAND_SENT]: 'ทวงถาม/สงวนสิทธิ์',
  [InsuranceClaimStage.OIC_COMPLAINT]: 'ร้องเรียน คปภ.',
  [InsuranceClaimStage.SUIT_FILED]: 'ยื่นฟ้อง',
}

/** Thai court catalog (COJ structure as of 1 เม.ย. 2568 + ศาลปกครอง). Sources: docs/research/2026-09-28-default-courts-and-playbooks.md */
export const DEFAULT_THAI_COURTS = [
  // ศาลสูง
  'ศาลฎีกา',
  'ศาลอุทธรณ์',
  'ศาลอุทธรณ์ภาค 1',
  'ศาลอุทธรณ์ภาค 2',
  'ศาลอุทธรณ์ภาค 3',
  'ศาลอุทธรณ์ภาค 4',
  'ศาลอุทธรณ์ภาค 5',
  'ศาลอุทธรณ์ภาค 6',
  'ศาลอุทธรณ์ภาค 7',
  'ศาลอุทธรณ์ภาค 8',
  'ศาลอุทธรณ์ภาค 9',
  'ศาลอุทธรณ์คดีชำนัญพิเศษ',
  'ศาลรัฐธรรมนูญ',

  // กรุงเทพฯ
  'ศาลแพ่ง',
  'ศาลแพ่งกรุงเทพใต้',
  'ศาลแพ่งธนบุรี',
  'ศาลแพ่งตลิ่งชัน',
  'ศาลแพ่งพระโขนง',
  'ศาลแพ่งมีนบุรี',
  'ศาลอาญา',
  'ศาลอาญากรุงเทพใต้',
  'ศาลอาญาธนบุรี',
  'ศาลอาญาตลิ่งชัน',
  'ศาลอาญาพระโขนง',
  'ศาลอาญามีนบุรี',
  'ศาลแขวงปทุมวัน',
  'ศาลแขวงพระนครใต้',
  'ศาลแขวงพระนครเหนือ',
  'ศาลแขวงดุสิต',
  'ศาลแขวงธนบุรี',
  'ศาลแขวงดอนเมือง',
  'ศาลแขวงบางบอน',
  'ศาลแพ่งมีนบุรีและศาลอาญามีนบุรีแผนกคดีเยาวชนและครอบครัว',

  // ศาลชำนัญพิเศษ
  'ศาลอาญาคดีทุจริตและประพฤติมิชอบกลาง',
  'ศาลอาญาคดีทุจริตและประพฤติมิชอบภาค 1',
  'ศาลอาญาคดีทุจริตและประพฤติมิชอบภาค 2',
  'ศาลอาญาคดีทุจริตและประพฤติมิชอบภาค 3',
  'ศาลอาญาคดีทุจริตและประพฤติมิชอบภาค 4',
  'ศาลอาญาคดีทุจริตและประพฤติมิชอบภาค 5',
  'ศาลอาญาคดีทุจริตและประพฤติมิชอบภาค 6',
  'ศาลอาญาคดีทุจริตและประพฤติมิชอบภาค 7',
  'ศาลอาญาคดีทุจริตและประพฤติมิชอบภาค 8',
  'ศาลอาญาคดีทุจริตและประพฤติมิชอบภาค 9',
  'ศาลแรงงานกลาง',
  'ศาลแรงงานภาค 1',
  'ศาลแรงงานภาค 1 สาขาพระนครศรีอยุธยา',
  'ศาลแรงงานภาค 2',
  'ศาลแรงงานภาค 2 สาขาระยอง',
  'ศาลแรงงานภาค 3',
  'ศาลแรงงานภาค 4',
  'ศาลแรงงานภาค 5',
  'ศาลแรงงานภาค 6',
  'ศาลแรงงานภาค 7',
  'ศาลแรงงานภาค 8',
  'ศาลแรงงานภาค 9',
  'ศาลภาษีอากรกลาง',
  'ศาลล้มละลายกลาง',
  'ศาลทรัพย์สินทางปัญญาและการค้าระหว่างประเทศกลาง',
  'ศาลเยาวชนและครอบครัวกลาง',

  // ภาค 1
  'ศาลจังหวัดพระนครศรีอยุธยา',
  'ศาลจังหวัดลพบุรี',
  'ศาลจังหวัดชัยนาท',
  'ศาลจังหวัดสิงห์บุรี',
  'ศาลจังหวัดอ่างทอง',
  'ศาลจังหวัดสระบุรี',
  'ศาลจังหวัดปทุมธานี',
  'ศาลจังหวัดธัญบุรี',
  'ศาลจังหวัดนนทบุรี',
  'ศาลจังหวัดสมุทรปราการ',
  'ศาลจังหวัดชัยบาดาล',
  'ศาลจังหวัดพระประแดง',
  'ศาลแขวงพระนครศรีอยุธยา',
  'ศาลแขวงลพบุรี',
  'ศาลแขวงนนทบุรี',
  'ศาลแขวงสมุทรปราการ',
  'ศาลแขวงสระบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดนนทบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดสมุทรปราการ',
  'ศาลเยาวชนและครอบครัวจังหวัดพระนครศรีอยุธยา',
  'ศาลเยาวชนและครอบครัวจังหวัดปทุมธานี',
  'ศาลเยาวชนและครอบครัวจังหวัดสระบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดสิงห์บุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดอ่างทอง',
  'ศาลเยาวชนและครอบครัวจังหวัดลพบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดชัยนาท',

  // ภาค 2
  'ศาลจังหวัดชลบุรี',
  'ศาลจังหวัดฉะเชิงเทรา',
  'ศาลจังหวัดนครนายก',
  'ศาลจังหวัดปราจีนบุรี',
  'ศาลจังหวัดกบินทร์บุรี',
  'ศาลจังหวัดสระแก้ว',
  'ศาลจังหวัดระยอง',
  'ศาลจังหวัดตราด',
  'ศาลจังหวัดจันทบุรี',
  'ศาลจังหวัดพัทยา',
  'ศาลแขวงชลบุรี',
  'ศาลแขวงพัทยา',
  'ศาลแขวงระยอง',
  'ศาลเยาวชนและครอบครัวจังหวัดระยอง',
  'ศาลเยาวชนและครอบครัวจังหวัดชลบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดจันทบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดฉะเชิงเทรา',
  'ศาลเยาวชนและครอบครัวจังหวัดตราด',
  'ศาลเยาวชนและครอบครัวจังหวัดสระแก้ว',
  'ศาลเยาวชนและครอบครัวจังหวัดปราจีนบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดนครนายก',

  // ภาค 3
  'ศาลจังหวัดนครราชสีมา',
  'ศาลจังหวัดบัวใหญ่',
  'ศาลจังหวัดสีคิ้ว',
  'ศาลจังหวัดสีคิ้ว สาขาปากช่อง',
  'ศาลจังหวัดพิมาย',
  'ศาลจังหวัดชัยภูมิ',
  'ศาลจังหวัดภูเขียว',
  'ศาลจังหวัดบุรีรัมย์',
  'ศาลจังหวัดนางรอง',
  'ศาลจังหวัดสุรินทร์',
  'ศาลจังหวัดรัตนบุรี',
  'ศาลจังหวัดศรีสะเกษ',
  'ศาลจังหวัดอุบลราชธานี',
  'ศาลจังหวัดอำนาจเจริญ',
  'ศาลจังหวัดยโสธร',
  'ศาลจังหวัดเดชอุดม',
  'ศาลจังหวัดกันทรลักษ์',
  'ศาลแขวงนครราชสีมา',
  'ศาลแขวงสุรินทร์',
  'ศาลแขวงอุบลราชธานี',
  'ศาลเยาวชนและครอบครัวจังหวัดนครราชสีมา',
  'ศาลเยาวชนและครอบครัวจังหวัดอุบลราชธานี',
  'ศาลเยาวชนและครอบครัวจังหวัดอำนาจเจริญ',
  'ศาลเยาวชนและครอบครัวจังหวัดบุรีรัมย์',
  'ศาลเยาวชนและครอบครัวจังหวัดศรีสะเกษ',
  'ศาลเยาวชนและครอบครัวจังหวัดสุรินทร์',
  'ศาลเยาวชนและครอบครัวจังหวัดชัยภูมิ',
  'ศาลเยาวชนและครอบครัวจังหวัดยโสธร',

  // ภาค 4
  'ศาลจังหวัดขอนแก่น',
  'ศาลจังหวัดพล',
  'ศาลจังหวัดชุมแพ',
  'ศาลจังหวัดอุดรธานี',
  'ศาลจังหวัดหนองคาย',
  'ศาลจังหวัดบึงกาฬ',
  'ศาลจังหวัดเลย',
  'ศาลจังหวัดสกลนคร',
  'ศาลจังหวัดสว่างแดนดิน',
  'ศาลจังหวัดนครพนม',
  'ศาลจังหวัดมุกดาหาร',
  'ศาลจังหวัดมหาสารคาม',
  'ศาลจังหวัดมหาสารคาม สาขาพยัคฆภูมิพิสัย',
  'ศาลจังหวัดร้อยเอ็ด',
  'ศาลจังหวัดร้อยเอ็ด สาขาสุวรรณภูมิ',
  'ศาลจังหวัดหนองบัวลำภู',
  'ศาลจังหวัดกาฬสินธุ์',
  'ศาลแขวงขอนแก่น',
  'ศาลแขวงอุดรธานี',
  'ศาลแขวงพยัคฆภูมิพิสัย',
  'ศาลแขวงสุวรรณภูมิ',
  'ศาลเยาวชนและครอบครัวจังหวัดขอนแก่น',
  'ศาลเยาวชนและครอบครัวจังหวัดอุดรธานี',
  'ศาลเยาวชนและครอบครัวจังหวัดร้อยเอ็ด',
  'ศาลเยาวชนและครอบครัวจังหวัดนครพนม',
  'ศาลเยาวชนและครอบครัวจังหวัดหนองบัวลำภู',
  'ศาลเยาวชนและครอบครัวจังหวัดกาฬสินธุ์',
  'ศาลเยาวชนและครอบครัวจังหวัดหนองคาย',
  'ศาลเยาวชนและครอบครัวจังหวัดเลย',
  'ศาลเยาวชนและครอบครัวจังหวัดสกลนคร',
  'ศาลเยาวชนและครอบครัวจังหวัดมุกดาหาร',
  'ศาลเยาวชนและครอบครัวจังหวัดมหาสารคาม',
  'ศาลเยาวชนและครอบครัวจังหวัดบึงกาฬ',

  // ภาค 5
  'ศาลจังหวัดเชียงใหม่',
  'ศาลจังหวัดฝาง',
  'ศาลจังหวัดฮอด',
  'ศาลจังหวัดลำปาง',
  'ศาลจังหวัดลำพูน',
  'ศาลจังหวัดแม่ฮ่องสอน',
  'ศาลจังหวัดแม่ฮ่องสอน สาขาปาย',
  'ศาลจังหวัดแม่สะเรียง',
  'ศาลจังหวัดเชียงราย',
  'ศาลจังหวัดเชียงราย สาขาเวียงป่าเป้า',
  'ศาลจังหวัดเทิง',
  'ศาลจังหวัดพะเยา',
  'ศาลจังหวัดเชียงคำ',
  'ศาลจังหวัดน่าน',
  'ศาลจังหวัดน่าน สาขาปัว',
  'ศาลจังหวัดแพร่',
  'ศาลแขวงเชียงใหม่',
  'ศาลแขวงเชียงดาว',
  'ศาลแขวงลำปาง',
  'ศาลแขวงเชียงราย',
  'ศาลแขวงเวียงป่าเป้า',
  'ศาลเยาวชนและครอบครัวจังหวัดเชียงใหม่',
  'ศาลเยาวชนและครอบครัวจังหวัดลำปาง',
  'ศาลเยาวชนและครอบครัวจังหวัดลำพูน',
  'ศาลเยาวชนและครอบครัวจังหวัดเชียงราย',
  'ศาลเยาวชนและครอบครัวจังหวัดแพร่',
  'ศาลเยาวชนและครอบครัวจังหวัดน่าน',
  'ศาลเยาวชนและครอบครัวจังหวัดพะเยา',
  'ศาลเยาวชนและครอบครัวจังหวัดแม่ฮ่องสอน',

  // ภาค 6
  'ศาลจังหวัดพิษณุโลก',
  'ศาลจังหวัดพิษณุโลก สาขานครไทย',
  'ศาลจังหวัดสุโขทัย',
  'ศาลจังหวัดสวรรคโลก',
  'ศาลจังหวัดอุตรดิตถ์',
  'ศาลจังหวัดตาก',
  'ศาลจังหวัดแม่สอด',
  'ศาลจังหวัดกำแพงเพชร',
  'ศาลจังหวัดพิจิตร',
  'ศาลจังหวัดเพชรบูรณ์',
  'ศาลจังหวัดหล่มสัก',
  'ศาลจังหวัดวิเชียรบุรี',
  'ศาลจังหวัดนครสวรรค์',
  'ศาลจังหวัดอุทัยธานี',
  'ศาลแขวงพิษณุโลก',
  'ศาลแขวงนครไทย',
  'ศาลแขวงนครสวรรค์',
  'ศาลเยาวชนและครอบครัวจังหวัดนครสวรรค์',
  'ศาลเยาวชนและครอบครัวจังหวัดพิษณุโลก',
  'ศาลเยาวชนและครอบครัวจังหวัดเพชรบูรณ์',
  'ศาลเยาวชนและครอบครัวจังหวัดสุโขทัย',
  'ศาลเยาวชนและครอบครัวจังหวัดกำแพงเพชร',
  'ศาลเยาวชนและครอบครัวจังหวัดอุตรดิตถ์',
  'ศาลเยาวชนและครอบครัวจังหวัดอุทัยธานี',
  'ศาลเยาวชนและครอบครัวจังหวัดพิจิตร',
  'ศาลเยาวชนและครอบครัวจังหวัดตาก',

  // ภาค 7
  'ศาลจังหวัดนครปฐม',
  'ศาลจังหวัดราชบุรี',
  'ศาลจังหวัดสุพรรณบุรี',
  'ศาลจังหวัดกาญจนบุรี',
  'ศาลจังหวัดทองผาภูมิ',
  'ศาลจังหวัดเพชรบุรี',
  'ศาลจังหวัดประจวบคีรีขันธ์',
  'ศาลจังหวัดหัวหิน',
  'ศาลจังหวัดสมุทรสาคร',
  'ศาลจังหวัดสมุทรสงคราม',
  'ศาลแขวงนครปฐม',
  'ศาลแขวงราชบุรี',
  'ศาลแขวงสุพรรณบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดนครปฐม',
  'ศาลเยาวชนและครอบครัวจังหวัดสุพรรณบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดราชบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดกาญจนบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดเพชรบุรี',
  'ศาลเยาวชนและครอบครัวจังหวัดสมุทรสาคร',
  'ศาลเยาวชนและครอบครัวจังหวัดสมุทรสงคราม',
  'ศาลเยาวชนและครอบครัวจังหวัดประจวบคีรีขันธ์',

  // ภาค 8
  'ศาลจังหวัดนครศรีธรรมราช',
  'ศาลจังหวัดปากพนัง',
  'ศาลจังหวัดทุ่งสง',
  'ศาลจังหวัดชุมพร',
  'ศาลจังหวัดหลังสวน',
  'ศาลจังหวัดสุราษฎร์ธานี',
  'ศาลจังหวัดไชยา',
  'ศาลจังหวัดเกาะสมุย',
  'ศาลจังหวัดเวียงสระ',
  'ศาลจังหวัดระนอง',
  'ศาลจังหวัดกระบี่',
  'ศาลจังหวัดพังงา',
  'ศาลจังหวัดตะกั่วป่า',
  'ศาลจังหวัดภูเก็ต',
  'ศาลแขวงสุราษฎร์ธานี',
  'ศาลแขวงนครศรีธรรมราช',
  'ศาลแขวงทุ่งสง',
  'ศาลแขวงภูเก็ต',
  'ศาลแขวงกระบี่',
  'ศาลเยาวชนและครอบครัวจังหวัดสุราษฎร์ธานี',
  'ศาลเยาวชนและครอบครัวจังหวัดนครศรีธรรมราช',
  'ศาลเยาวชนและครอบครัวจังหวัดภูเก็ต',
  'ศาลเยาวชนและครอบครัวจังหวัดระนอง',
  'ศาลเยาวชนและครอบครัวจังหวัดพังงา',
  'ศาลเยาวชนและครอบครัวจังหวัดชุมพร',
  'ศาลเยาวชนและครอบครัวจังหวัดกระบี่',

  // ภาค 9
  'ศาลจังหวัดสงขลา',
  'ศาลจังหวัดนาทวี',
  'ศาลจังหวัดตรัง',
  'ศาลจังหวัดพัทลุง',
  'ศาลจังหวัดสตูล',
  'ศาลจังหวัดปัตตานี',
  'ศาลจังหวัดยะลา',
  'ศาลจังหวัดเบตง',
  'ศาลจังหวัดนราธิวาส',
  'ศาลแขวงสงขลา',
  'ศาลแขวงตรัง',
  'ศาลเยาวชนและครอบครัวจังหวัดสงขลา',
  'ศาลเยาวชนและครอบครัวจังหวัดตรัง',
  'ศาลเยาวชนและครอบครัวจังหวัดนราธิวาส',
  'ศาลเยาวชนและครอบครัวจังหวัดปัตตานี',
  'ศาลเยาวชนและครอบครัวจังหวัดสตูล',
  'ศาลเยาวชนและครอบครัวจังหวัดยะลา',
  'ศาลเยาวชนและครอบครัวจังหวัดพัทลุง',

  // ศาลปกครอง
  'ศาลปกครองสูงสุด',
  'ศาลปกครองกลาง',
  'ศาลปกครองเชียงใหม่',
  'ศาลปกครองสงขลา',
  'ศาลปกครองนครราชสีมา',
  'ศาลปกครองขอนแก่น',
  'ศาลปกครองพิษณุโลก',
  'ศาลปกครองระยอง',
  'ศาลปกครองนครศรีธรรมราช',
  'ศาลปกครองอุดรธานี',
  'ศาลปกครองอุบลราชธานี',
  'ศาลปกครองเพชรบุรี',
  'ศาลปกครองนครสวรรค์',
  'ศาลปกครองสุพรรณบุรี',
  'ศาลปกครองภูเก็ต',
  'ศาลปกครองยะลา',
] as const;

export const EXPENSE_CATEGORIES = [
  'ค่าเดินทาง',
  'ค่าธรรมเนียมศาล',
  'ค่านำหมาย',
  'ค่าพยาน',
  'ค่าใช้จ่ายในการดำเนินคดี',
  'ค่าคัดสำเนา',
  'ค่าอุปกรณ์สำนักงาน',
  'ค่าที่พัก',
  'อื่นๆ',
] as const;

export interface CaseFieldSchema {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'select';
  required?: boolean;
  options?: string[];
}

export type CustomFieldEntity = 'CASE' | 'CLIENT';
export type CustomFieldVisibility = 'FIRM' | 'PERSONAL';
export type CustomFieldType = 'TEXT' | 'LONG_TEXT' | 'NUMBER' | 'DATE' | 'SELECT' | 'BOOLEAN';
export interface CustomFieldOption { id: string; label: string; archived?: boolean }
export interface CustomFieldDefinitionDto {
  id: string;
  entityKind: CustomFieldEntity;
  visibility: CustomFieldVisibility;
  ownerUserId: string | null;
  key: string;
  label: string;
  type: CustomFieldType;
  options: CustomFieldOption[];
  required: boolean;
  caseTypeIds: string[];
  section: string | null;
  sortOrder: number;
  helpText: string | null;
  isSensitive: boolean;
  archivedAt: string | null;
}
export type CustomFieldValue = string | number | boolean | null;
export const RESERVED_CUSTOM_FIELD_KEYS = ['incidentDate', 'estimatedDamage', 'chargeSection', 'prosecutor'] as const;

export interface DefaultCaseTypeDefinition {
  name: string;
  description: string;
  fieldSchema?: CaseFieldSchema[];
}

export const DEFAULT_CASE_TYPES: DefaultCaseTypeDefinition[] = [
  {
    name: 'คดีความ',
    description: 'คดีความ / ฟ้องร้อง',
    // The claimed amount is a core case field (ทุนทรัพย์), not a type-specific one.
  },
  {
    name: 'คดีบริษัท',
    description: 'นิติกรรม / บริษัท',
  },
  {
    name: 'คดีครอบครัว',
    description: 'ครอบครัว / มรดก',
  },
  {
    name: 'คดีอาญา',
    description: 'คดีอาญา',
    fieldSchema: [
      { key: 'chargeSection', label: 'Charge Section / ข้อหา', type: 'text', required: true },
      { key: 'prosecutor', label: 'Prosecutor / อัยการ', type: 'text' },
    ],
  },
  {
    name: 'ทรัพย์สินทางปัญญา',
    description: 'ทรัพย์สินทางปัญญา',
  },
];

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  firmId: string;
  firmSlug: string;
  firmName: string;
  firmRole: FirmRole;
  subscriptionStatus: SubscriptionStatus;
  subscriptionPlan: SubscriptionPlan | null;
  trialEndAt: string | null;
  currentPeriodEnd: string | null;
  maxUsers: number;
  /** Firm predates the plan gates (see planGrandfathered): reports, invoices, audit logs, storage and AI stay open. */
  planGrandfathered?: boolean;
  mfaEnabled: boolean;
  /** The operator's own account (PLATFORM_ADMIN_EMAILS) — sees /superadmin. */
  isPlatformAdmin?: boolean;
  /** @deprecated use firmRole */
  role?: Role;
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

/** Returned from POST /auth/login instead of LoginResponse when the account has email MFA on. */
export interface MfaChallengeResponse {
  mfaRequired: true;
  mfaToken: string;
}

export type LoginResult = LoginResponse | MfaChallengeResponse;

/** One active refresh-token session, as shown in Settings → Security → Sessions. */
export interface SessionInfo {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastUsedAt: string;
}

export interface SubscriptionSummary {
  status: SubscriptionStatus;
  plan: SubscriptionPlan | null;
  trialEndAt: string | null;
  currentPeriodEnd: string | null;
  daysRemaining: number | null;
  maxUsers: number;
  memberCount: number;
  /** The plan's case cap and how many more fit (closed cases count); null when there is no cap. */
  cases: { limit: number; left: number } | null;
  canAccessApp: boolean;
  /** Paid by card through a Stripe subscription that renews on its own (plan changes go through changePlan, not checkout). */
  autoRenew: boolean;
  /** Billing period of that auto-renew subscription; null otherwise. */
  billingPeriod: BillingPeriod | null;
}

export interface PlanOption extends PlanConfig {
  isCurrent: boolean;
}

export * from './validation';
export * from './pii';
export * from './agenda';
export * from './litigation';
export * from './lawyer-workflow';
export * from './ai-redaction';
export * from './ai-uploads';
export * from './analysis-quality';
export * from './cargo-claim';
export * from './default-playbooks';
export * from './task-review';
export * from './office-routines';
export * from './email-quote';
export * from './office-operations';
export * from './secretary';

export * from './strip-email-signature';

export * from './mcp';

export * from './outlook-calendar';

export * from './standup';
export * from './coaching';
export * from './fetch-retry';
export * from './announcement';
export * from './client-money';
export * from './enforcement';
export * from './referral';
