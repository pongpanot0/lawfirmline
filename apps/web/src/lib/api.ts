import type { EnforcementAssetView, EnforcementRecoveryView, EnforcementView } from '@lawfirm/shared';
import type { ClientMoneyMethod, ClientMoneySummary, ClientMoneyView } from '@lawfirm/shared';
import type { CalendarFeedScope, CalendarFeedStatus, ReferralOverview, ReferralReviewRow, ReferralStatus } from '@lawfirm/shared';
import type { AnswerDeadlineItem, AnswerExtensionItem, CourtFollowUpItem, IntakeDecision, POLICY_TYPES, ServiceMethod, TemplateLayout } from '@lawfirm/shared';
import type { CustomFieldDefinitionDto, CustomFieldEntity, CustomFieldValue } from '@lawfirm/shared';
import type { BillingUsage, AiCreditsEstimate, AddOnKind } from '@lawfirm/shared';
import type { AdminAnnouncement, AnnouncementInput, NextAnnouncementResponse } from '@lawfirm/shared';
import { PLAN_LIMIT_AI, fetchWithRetry } from '@lawfirm/shared';
import { withFirmSlugHeaders } from './firm-slug';
import type { AnnualReportListItem, AnnualReportSnapshot } from './annual-report';
import { taskUpdatePath } from './task-detail';
import type { CaseProceedingItem } from './proceedings';
import type { DailyBriefData, MatterBrief, McpNoticeDraft, SecretaryCard, OutlookCalendarItemsResponse } from '@lawfirm/shared';

export type { AnswerDeadlineItem, AnswerExtensionItem, CourtFollowUpItem } from '@lawfirm/shared';
export type { CaseProceedingItem } from './proceedings';
export type { EnforcementAssetView, EnforcementRecoveryView, EnforcementView } from '@lawfirm/shared';

export type UpdateEnforcementInput = Partial<Pick<EnforcementView,
  'decreeAt' | 'writAt' | 'officeFiledAt' | 'officeName' | 'officeFileNo' | 'nextSearchAt'>>;
export type CreateEnforcementAssetInput = Pick<EnforcementAssetView, 'kind' | 'description'> &
  Partial<Pick<EnforcementAssetView, 'estimatedValue' | 'status' | 'nextAt' | 'note'>>;
export type CreateEnforcementRecoveryInput = Pick<EnforcementRecoveryView, 'amount' | 'receivedAt'> &
  Partial<Pick<EnforcementRecoveryView, 'assetId' | 'note'>>;

/** A lawyer's licence (พ.ร.บ.ทนายความ); expiry is YYYY-MM-DD, null for LIFETIME or unset. */
export interface LawyerLicense {
  lawyerLicenseNo: string | null;
  lawyerLicenseType: 'TWO_YEAR' | 'LIFETIME' | null;
  lawyerLicenseExpiresAt: string | null;
}

export type PaperFileAction = 'CHECK_OUT' | 'CHECK_IN' | 'MOVE';
type PaperFilePerson = { id: string; firstName: string; lastName: string };

export type PaperFileActionInput = (
  | { action: 'CHECK_OUT'; holderUserId?: string }
  | { action: 'CHECK_IN' | 'MOVE'; location: string }
) & { note?: string };

export interface PaperFileState {
  id: string;
  folderId: string;
  paperFileHolderId: string | null;
  paperFileLocation: string | null;
  paperFileHolder: PaperFilePerson | null;
}

export interface PaperFileDetail extends PaperFileState {
  history: {
    id: string;
    action: PaperFileAction;
    holder: PaperFilePerson | null;
    location: string | null;
    note: string | null;
    createdBy: PaperFilePerson;
    createdAt: string;
  }[];
}

export interface CheckedOutPaperFiles {
  items: (PaperFileState & {
    title: string;
    ownRef: string;
    checkedOutAt: string;
    daysOut: number;
  })[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ProceedingActionResult {
  proceeding: CaseProceedingItem | null;
  suggestions: number;
}
import { displayApiErrorMessage, rawApiErrorMessage } from './api-error-message';
import { actionSuccessMessage, isActionRequest, publishActionFeedback, publishAiBusy } from './action-feedback';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
export function announcementImageUrl(relative: string): string {
  return `${API_URL}${relative}`;
}

const TOKEN_KEY = 'lawfirm_access_token';
const REFRESH_KEY = 'lawfirm_refresh_token';


function clearSession() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_KEY);
  window.dispatchEvent(new Event('auth:session-expired'));
}

async function refreshAccessToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  const refreshToken = localStorage.getItem(REFRESH_KEY);
  if (!refreshToken) return null;

  try {
    const res = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      headers: withFirmSlugHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { accessToken: string };
    localStorage.setItem(TOKEN_KEY, data.accessToken);
    window.dispatchEvent(
      new CustomEvent('auth:token-refreshed', { detail: { accessToken: data.accessToken } }),
    );
    return data.accessToken;
  } catch {
    return null;
  }
}

export interface OutlookChanges {
  changes: { id: string; userId: string; userName: string; proposedStartAt: string; proposedEndAt: string | null; detectedAt: string }[];
  myCopyRemovedInOutlook: boolean;
}

export type ImportKind = 'clients' | 'cases' | 'tasks' | 'events' | 'expenses' | 'time-entries' | 'members';
export type ImportRow = { rowNumber: number; problems: string[]; cells: Record<string, string> };
export type ImportPreview = { batchId: string; kind: ImportKind; columns: { key: string; label: string }[]; rows: ImportRow[]; total: number; problemRows: number; canCommit: boolean };
export type ImportBatch = { id: string; kind: ImportKind; total: number; created: number; committedAt: string; createdBy: { firstName: string; lastName: string } };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Parsed JSON error body — some errors carry data the UI acts on (e.g. CONFLICT_FOUND matches). */
    public body?: unknown,
    /** The API's original text (may be English or a code); `message` is always the Thai sentence to show. */
    public serverMessage: string = message,
  ) {
    super(message);
  }
}

/** `ai: true` marks a slow LLM call so the global "AI กำลังทำงาน" indicator shows while it runs. */
type RequestOptions = RequestInit & { token?: string; refreshAuth?: boolean; silent?: boolean; ai?: boolean; retries?: number };

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (!options.ai) return send<T>(path, options);
  publishAiBusy(1);
  try {
    return await send<T>(path, options);
  } finally {
    publishAiBusy(-1);
  }
}

async function send<T>(path: string, options: RequestOptions): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { token, refreshAuth = true, silent = false, ai: _ai, retries, ...fetchOptions } = options;
  const method = (fetchOptions.method ?? 'GET').toUpperCase();
  const isAction = isActionRequest(method) && !silent;
  const isFormData = fetchOptions.body instanceof FormData;
  const headers: HeadersInit = withFirmSlugHeaders({
    ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers as Record<string, string> | undefined),
  });
  const authToken = token ?? (typeof window !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null);
  if (authToken) {
    (headers as Record<string, string>)['Authorization'] = `Bearer ${authToken}`;
  }

  let res = await fetchWithRetry(`${API_URL}${path}`, {
    ...fetchOptions,
    headers,
    cache: 'no-store',
  }, { retries });

  if (res.status === 401 && authToken && refreshAuth) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      (headers as Record<string, string>)['Authorization'] = `Bearer ${newToken}`;
      res = await fetch(`${API_URL}${path}`, {
        ...fetchOptions,
        headers,
        cache: 'no-store',
      });
    }
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 && refreshAuth) clearSession();
    const serverMessage = rawApiErrorMessage(body, res.statusText);
    const message = (body as { code?: string }).code === PLAN_LIMIT_AI ? serverMessage : displayApiErrorMessage(serverMessage, res.status);
    // A 409 CONFLICT_FOUND is a prompt for the user, not a failure. Sign-in forms (/auth/*) show
    // their own error; a toast there would add a wrong "session expired" on a mistyped password.
    if (isAction && !path.startsWith('/auth/') && (body as { code?: string })?.code !== 'CONFLICT_FOUND') {
      if ((body as { code?: string })?.code === PLAN_LIMIT_AI && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('lawfirm:ai-limit', { detail: serverMessage }));
      else publishActionFeedback('error', `ทำรายการไม่สำเร็จ: ${message}`);
    }
    throw new ApiError(res.status, message, body, serverMessage);
  }

  if (isAction) publishActionFeedback('success', actionSuccessMessage(method, path, fetchOptions.body));

  if (res.status === 204) return undefined as T;
  if (res.headers.get('content-length') === '0') return null as T;
  return res.json();
}

async function fetchBlob(
  path: string,
  options: RequestInit & { token?: string } = {},
): Promise<Blob> {
  const { token, ...fetchOptions } = options;
  const headers: HeadersInit = withFirmSlugHeaders({
    ...(options.headers as Record<string, string> | undefined),
  });
  const authToken = token ?? (typeof window !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null);
  if (authToken) {
    (headers as Record<string, string>)['Authorization'] = `Bearer ${authToken}`;
  }

  let res = await fetch(`${API_URL}${path}`, {
    ...fetchOptions,
    headers,
    cache: 'no-store',
  });

  if (res.status === 401 && authToken) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      (headers as Record<string, string>)['Authorization'] = `Bearer ${newToken}`;
      res = await fetch(`${API_URL}${path}`, {
        ...fetchOptions,
        headers,
        cache: 'no-store',
      });
    }
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) clearSession();
    const serverMessage = rawApiErrorMessage(body, res.statusText);
    throw new ApiError(res.status, displayApiErrorMessage(serverMessage, res.status), body, serverMessage);
  }

  return res.blob();
}

export interface UserItem {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: import('@lawfirm/shared').Role;
  /** Role within the current firm; null when the membership row is missing. */
  firmRole?: import('@lawfirm/shared').FirmRole | null;
}

export interface WorkloadSummary {
  userId: string;
  firstName: string;
  lastName: string;
  leadCount: number;
  buddyCount: number;
  nearDeadlineCount: number;
  /** Case count weighted by claimed amount (ทุนทรัพย์); lead 1x, buddy 0.5x. */
  weightedScore: number;
  claimedTotal: number;
  capacity: 'LOW' | 'NORMAL' | 'HIGH' | 'OVERLOADED';
}

export interface CaseHealthCaseItem {
  id: string;
  title: string;
  status: string;
  openedAt: string;
  inStatusSince?: string;
  leadLawyer: { id: string; firstName: string; lastName: string };
}

export interface CaseHealth {
  sla: SlaConfig;
  byStatus: Array<{ status: string; count: number }>;
  inactiveCases: CaseHealthCaseItem[];
  stuckCases: CaseHealthCaseItem[];
}

export interface SlaConfig {
  caseUpdateDays: number;
  stuckStatusDays: number;
  reviewDays: number;
  emailReplyHours: number;
}

export interface TeamPerformanceRow {
  userId: string;
  firstName: string;
  lastName: string;
  completedCount: number;
  avgTurnaroundDays: number | null;
  turnaroundSampleCount: number;
  openCount: number;
  overdueCount: number;
  overdueRate: number;
}

export interface WorkflowMetrics {
  days: number;
  intakeToCase: { averageDays: number | null; sampleCount: number };
  documentTurnaround: { averageDays: number | null; sampleCount: number };
  hearingCloseout: { averageDays: number | null; sampleCount: number };
  openDocumentRequests: number;
  overdueDocumentRequests: number;
}

export type FirmMetricsPeriod = 'this_month' | 'last_month' | 'quarter' | 'year';

export interface FirmMetricsRatios {
  utilization: number | null;
  realization: number | null;
  collection: number | null;
}

export interface FirmMetricsSums {
  workedHours: number;
  workedAmount: number;
  invoicedHours: number;
  invoicedAmount: number;
  collectedHours: number;
  collectedAmount: number;
}

export interface FirmMetrics {
  period: FirmMetricsPeriod;
  from: string;
  to: string;
  timeBasedBilling: boolean;
  firm: FirmMetricsSums & FirmMetricsRatios & { targetMonthly: number | null };
  members: Array<
    FirmMetricsSums & FirmMetricsRatios & {
      userId: string;
      name: string;
      targetMonthly: number | null;
      pendingDrafts7d: number;
    }
  >;
}

export interface OwnerKpis {
  month: string;
  unbilled: { amount: number; caseCount: number; hours: number };
  collectionRate: { value: number | null; target: 0.95; billed: number; collected: number };
  avgDaysOutstanding: number | null;
  revenue: { month: number; previousMonth: number };
  byLawyer: Array<{
    userId: string;
    name: string;
    openCases: number;
    billed: number;
    collected: number;
    rate: number | null;
  }>;
  stuckByStage: Array<{ stage: string; count: number; oldestDays: number }>;
}

export interface SopItem {
  id: string;
  title: string;
  content: string;
  category: string | null;
  updatedAt: string;
  updatedBy: { firstName: string; lastName: string };
  /** Author (may edit/delete it); null for handbooks written before authors were recorded. */
  createdById?: string | null;
}

export interface WorkloadCaseItem {
  caseId: string;
  title: string;
  status: string;
  role: 'LEAD' | 'BUDDY';
  nearestDeadlineDays: number | null;
}

export interface WorkloadDetail {
  userId: string;
  firstName: string;
  lastName: string;
  cases: WorkloadCaseItem[];
}

/** ทีมที่ทำคดีร่วมกัน — สองคนขึ้นไป ไม่จำกัดแค่คู่ */
export interface PairingEntry {
  key: string;
  members: { id: string; name: string }[];
  count: number;
}

export interface OnHoldTaskEntry {
  taskId: string;
  taskTitle: string;
  caseId: string | null;
  caseTitle: string | null;
  caseOwnRef: string | null;
  assigneeName: string | null;
  reason: string;
  category: 'WAITING_CLIENT' | 'WAITING_COURT' | 'WAITING_DOCUMENT' | 'WAITING_INTERNAL_REVIEW' | 'WAITING_EXTERNAL' | 'OTHER';
  startedAt: string;
  followerName: string | null;
  lastFollowUpAt: string | null;
  nextFollowUpAt: string | null;
  dueDate: string | null;
  isOverdue: boolean;
}

export interface CalendarEventItem {
  id: string;
  title: string;
  description?: string | null;
  courtName?: string | null;
  startAt: string;
  endAt?: string | null;
  type: string;
  courtEventKind?: import('@lawfirm/shared').CourtEventKind | null;
  assigneeId?: string | null;
  assignees?: { userId: string; user: { id: string; firstName: string; lastName: string } }[];
  leaveId?: string;
  leaveType?: 'SICK' | 'PERSONAL' | 'VACATION';
  leaveOwnerId?: string;
  leaveStartDate?: string;
  leaveEndDate?: string;
  /** Leave day still awaiting approval (drawn dashed). */
  leavePending?: boolean;
  onlineMeeting?: boolean;
  reminderMinutes?: number[];
  onlineMeetingUrl?: string | null;
  inviteeEmails?: string[];
  case?: { id: string; ownRef: string; title: string; courtName?: string | null; leadLawyer?: { id: string; firstName: string; lastName: string } };
}

export interface LeaveCourtConflict {
  eventId: string;
  caseId: string;
  caseRef: string | null;
  title: string;
  courtName: string | null;
  startAt: string;
}

export interface LeaveItem {
  id: string;
  userId: string;
  /** null on someone else's leave unless you approve leave — others see only who is out and when. */
  type: 'SICK' | 'PERSONAL' | 'VACATION' | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  startDate: string;
  endDate: string;
  /** Half-day leave (single day only); null/absent = whole day(s). */
  period?: 'MORNING' | 'AFTERNOON' | null;
  decidedAt: string | null;
  user: { firstName: string; lastName: string };
  decidedBy?: { firstName: string; lastName: string } | null;
  courtConflicts?: LeaveCourtConflict[];
}

/** ลูกค้า = ผู้ว่าจ้าง/ผู้จ่ายเงิน ต่างจากลูกความ (client) ที่เราว่าความให้ */
export interface CustomerShareItem {
  id: string;
  customerId: string;
  sharePercent?: number | null;
  isPrimary: boolean;
  note?: string | null;
  customer: { id: string; name: string };
  /** คนติดต่อฝั่งลูกค้ารายนี้ — ใครคือคนที่คุยกับเรา */
  contactId?: string | null;
  contact?: { id: string; name: string; phone?: string | null; email?: string | null } | null;
}

export interface AdditionalClientItem {
  id: string;
  clientId: string;
  note?: string | null;
  client: { id: string; name: string };
}

export interface AvailabilityPerson {
  userId: string;
  name: string;
  source: 'OUTLOOK' | 'SYSTEM_ONLY';
  busy: { start: string; end: string; label?: string }[];
  error?: string;
}
export interface AvailabilityResult {
  date: string;
  hint?: string;
  people: AvailabilityPerson[];
}

export interface CaseItem {
  id: string;
  ownRef: string;
  customerRef?: string | null;
  folderId?: string;
  title: string;
  description?: string | null;
  status: import('@lawfirm/shared').CaseStatus;
  /** ขั้นตอนในกระบวนพิจารณา — แยกจาก status */
  stage?: import('@lawfirm/shared').CaseStage;
  stageChangedAt?: string;
  stageTasksHandledFor?: string | null;
  outcome?: import('@lawfirm/shared').CaseOutcome;
  clientId?: string | null;
  clientName?: string | null;
  /** ฝ่ายเรา — โจทก์ (PLAINTIFF) หรือจำเลย (DEFENDANT) */
  partyRole?: import('@lawfirm/shared').PartyRole | null;
  courtName?: string | null;
  courtLevel?: import('@lawfirm/shared').CourtLevel | null;
  blackCaseNumber?: string | null;
  redCaseNumber?: string | null;
  proceedings?: CaseProceedingItem[];
  customFields?: Record<string, unknown> | null;
  claimedAmount?: number | null;
  estimatedFee?: number | null;
  closingSummary?: string | null;
  closedAt?: string | null;
  updatedAt?: string;
  leadLawyerId?: string;
  leadLawyer: { firstName: string; lastName: string };
  caseType?: { id: string; name: string; fieldSchema?: unknown } | null;
  client?: { id: string; name: string } | null;
  customers?: CustomerShareItem[];
  additionalClients?: AdditionalClientItem[];
  participants?: CaseParticipantItem[];
  cargoClaim?: { id: string } | null;
  intake?: { id: string; status: string } | null;
  relatedIntakes?: Array<{ id: string; status: string }>;
}

/** GET /cases rows: party names and sides only (no contact data, PDPA) and no proceedings. */
export type CaseListItem = Omit<CaseItem, 'participants' | 'proceedings'> & {
  participants?: Pick<CaseParticipantItem, 'id' | 'name' | 'role' | 'side'>[];
};

export interface CargoDocumentRequirementItem {
  id: string;
  code: string;
  label: string;
  required: boolean;
  status: 'REQUESTED' | 'RECEIVED' | 'MISSING' | 'NOT_APPLICABLE';
  note?: string | null;
  documentId?: string | null;
  document?: { id: string; filename: string } | null;
}

export interface CargoClaimInput {
  assuredName?: string;
  shipperName?: string;
  consigneeName?: string;
  contractingCarrierName?: string;
  actualCarrierName?: string;
  origin?: string;
  destination?: string;
  transportMode?: string;
  transportDocumentNumber?: string;
  arrivalDate?: string | null;
  lossDate?: string | null;
  goodsDescription?: string;
  movementTerm?: string;
  damageDescription?: string;
  damagedWeight?: number | null;
  weightUnit?: string;
  claimAmount?: number | null;
  currency?: string;
  applicableLaw?: string;
  jurisdiction?: string;
  liableParty?: string;
  liabilityLimit?: string;
  liabilityExclusion?: string;
  timeBarPeriod?: string;
  timeBarTriggerDate?: string | null;
  timeBarDeadline?: string | null;
  timeBarBasis?: string;
  quantumNotes?: string;
  recommendation?: string;
  opinion?: string;
  confirm?: boolean;
}

export interface CargoClaimItem extends CargoClaimInput {
  id: string;
  caseId?: string | null;
  intakeId?: string | null;
  reviewStatus: 'DRAFT' | 'CONFIRMED';
  confirmedAt?: string | null;
  confirmedBy?: { id: string; firstName: string; lastName: string } | null;
  playbookReleaseId?: string | null;
  playbookRelease?: { id: string; name: string; version: number; templateKey?: string | null } | null;
  requirements: CargoDocumentRequirementItem[];
}

export type ClaimCurrency = 'THB' | 'USD' | 'EUR';
type PolicyType = (typeof POLICY_TYPES)[number];

interface InsuranceClaimFields {
  insurerName: string;
  incidentDate: string;
  policyNumber?: string | null;
  claimNumber?: string | null;
  assuredName?: string | null;
  policyType?: PolicyType | null;
  claimCurrency?: ClaimCurrency;
  claimAmount?: number | null;
  claimedDate?: string;
}

export interface InsuranceClaimItem {
  id: string;
  caseId: string;
  insurerName: string;
  policyNumber?: string | null;
  claimNumber?: string | null;
  assuredName: string | null;
  policyType: PolicyType | null;
  claimAmount: string | number | null;
  claimCurrency: ClaimCurrency;
  incidentDate: string;
  claimedDate?: string | null;
  denialReason?: string | null;
  stage: import('@lawfirm/shared').InsuranceClaimStage;
  demandLetterSentAt?: string | null;
  demandLetterDeadline?: string | null;
  oicComplaintNumber?: string | null;
  oicComplaintDate?: string | null;
  oicOutcome?: string | null;
  limitationDeadline: string | null;
}

export interface ClientContactItem {
  id?: string;
  name: string;
  nickname?: string | null;
  notes?: string | null;
  email?: string | null;
  phone?: string | null;
  position?: string | null;
  isPrimary?: boolean;
  portalEnabled?: boolean;
}

export interface ClientItem {
  id: string;
  name: string;
  type?: string | null;
  notes?: string | null;
  taxId?: string | null;
  branch?: string | null;
  address?: string | null;
  billingEmail?: string | null;
  billingPhone?: string | null;
  contacts: ClientContactItem[];
  invoiceTemplateId?: string | null;
  receiptTemplateId?: string | null;
  _count?: { cases: number };
  /** Only on the list endpoint: visible open cases and their open top-level tasks. */
  openCaseCount?: number;
  openTaskCount?: number;
  cases?: CaseItem[];
}

export interface Client360Overview {
  client: Pick<ClientItem, 'id' | 'name' | 'type' | 'contacts'> & { customFields?: Record<string, unknown> | null };
  cases: Array<{
    id: string; ownRef: string; customerRef: string | null; title: string;
    status: string; stage: string; outcome: string; openedAt: string;
    closedAt: string | null; closingSummary: string | null;
    blackCaseNumber: string | null; redCaseNumber: string | null;
    policyRef: string | null; roles: Array<'REPRESENTED' | 'PAYER'>;
    leadLawyer: { id: string; firstName: string; lastName: string };
  }>;
  tasks: Array<{
    id: string; caseId: string; title: string; description: string | null;
    status: string; dueDate: string | null;
    assignee: { id: string; firstName: string; lastName: string } | null;
  }>;
  activities: Array<{
    id: string; caseId: string; title: string; description: string | null;
    activityAt: string; type: string; contactData: {
      contactId: string; contactName: string; contactPhone: string | null;
      channel: string; recipientUserId: string; recipientName: string;
      reached: boolean; taskId: string | null;
    } | null;
    createdBy: { firstName: string; lastName: string };
  }>;
  lawyers: Array<{ id: string; firstName: string; lastName: string; role: string }>;
  latestReport: { id: string; year: number; audience: string; publishedAt: string } | null;
}

export interface LogClientContactPayload {
  caseId: string;
  contactId: string;
  recipientUserId: string;
  channel: 'INBOUND_CALL' | 'OUTBOUND_CALL' | 'EMAIL' | 'LINE' | 'MEETING';
  reached: boolean;
  note: string;
  followupTitle?: string;
  followupDueDate?: string;
}

export interface CourtItem {
  id: string;
  name: string;
  address?: string | null;
  isActive: boolean;
}

export interface AuditLogItem {
  id: string;
  action: string;
  userId: string | null;
  user: { firstName: string; lastName: string } | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface AuditLogResult {
  items: AuditLogItem[];
  total: number;
}

export interface CaseMessageEntry {
  id: string;
  senderType: 'STAFF' | 'CONTACT';
  senderUserId: string | null;
  senderContactId: string | null;
  body: string;
  /** ไฟล์ที่แนบมากับข้อความ — ลูกความส่งเอกสารเพิ่มเข้ามาได้ */
  filename?: string | null;
  mimeType?: string | null;
  size?: number | null;
  createdAt: string;
}

export interface CaseCommentEntry {
  viaAi?: boolean;
  id: string;
  caseId: string;
  authorId: string;
  authorFirstName: string;
  authorLastName: string;
  body: string;
  mentionedUserIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CaseActivityItem {
  id: string;
  title: string;
  description?: string | null;
  activityAt: string;
  type: import('@lawfirm/shared').ActivityType;
  createdBy: { firstName: string; lastName: string };
}

export interface RequiredDocumentsResult {
  required: Array<{ category: string; present: boolean }>;
  missing: string[];
}

export interface CaseTypeItem {
  id: string;
  name: string;
  description?: string | null;
  fieldSchema?: Array<{ key: string; label: string; type: string; required?: boolean; options?: string[] }> | null;
  isActive: boolean;
  requiredDocuments?: string[] | null;
  _count?: { cases: number };
}

export interface ExpenseItem {
  id: string;
  /** Drafted by the author's AI through MCP. */
  viaAi?: boolean;
  amount: number;
  description: string;
  category?: string | null;
  expensePurpose?: string | null;
  status: import('@lawfirm/shared').ExpenseStatus;
  date: string;
  paidAt?: string | null;
  claimId?: string | null;
  user: { id: string; firstName: string; lastName: string; role?: string };
  paidBy?: { firstName: string; lastName: string } | null;
  case?: { id: string; ownRef: string; title: string; courtName?: string | null } | null;
  receiptFilename?: string | null;
  officialReceiptNo?: string | null;
  /** false = สำนักงานออกเอง ไม่ผลักไปเก็บกับลูกค้า */
  billable?: boolean;
  /** ตั้งแล้วแปลว่าออกใบแจ้งหนี้ไปแล้ว แก้ไม่ได้ */
  invoiceId?: string | null;
  clientMoneyEntryId?: string | null;
  paidFromAdvanceId?: string | null;
  paidFromAdvance?: { id: string; issuedById: string } | null;
  /** ตัดทิ้ง (write-off) แล้ว — ไม่เข้าใบแจ้งหนี้ แต่ยกเลิกได้ถ้ายังไม่ออกบิล */
  writtenOffAt?: string | null;
  writtenOffBy?: { id: string; firstName: string; lastName: string } | null;
  writeOffReason?: string | null;
}

export interface CreateExpenseInput {
  amount: number;
  description: string;
  category?: string;
  expensePurpose?: string;
  date?: string;
  status?: import('@lawfirm/shared').ExpenseStatus;
  caseId?: string;
  paidFromAdvanceId?: string;
  sourceEventId?: string;
  billable?: boolean;
  officialReceiptNo?: string;
}

export interface CashAdvanceItem {
  id: string;
  amount: number;
  remaining: number;
  note?: string | null;
  issuedAt: string;
  issuedById: string;
  userId: string;
  user?: { id: string; firstName: string; lastName: string };
}

export interface CashAdvanceReconciliationItem {
  id: string;
  user: { id: string; firstName: string; lastName: string };
  issuedAt: string;
  amount: number;
  spent: number;
  returnedAmount: number;
  remaining: number;
  missingReceiptFiles: number;
  courtFeesMissingReceiptNo: number;
  settledAt: string | null;
}

export interface CashAdvanceExpenseItem {
  id: string;
  date: string;
  description: string;
  category: string | null;
  amount: number;
  receiptFilename: string | null;
  officialReceiptNo: string | null;
  caseId: string | null;
}

export interface ExpenseClaimSummary {
  id: string;
  status: import('@lawfirm/shared').ExpenseClaimStatus | string;
  submittedAt: string;
  reviewedAt?: string | null;
  paidAt?: string | null;
  submittedBy: { id: string; firstName: string; lastName: string };
  totalAmount: number;
  itemCount: number;
  receiptCount: number;
  cases: Array<{ id: string; ownRef: string; title: string }>;
  expenses: ExpenseItem[];
}

export interface CaseParticipantItem {
  id: string;
  caseId: string;
  name: string;
  nickname?: string | null;
  role: string;
  side: string;
  personType?: string | null;
  idNumber?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  opposingLawyer?: string | null;
  opposingInsurer?: string | null;
  medicalLicenseNo?: string | null;
  notes?: string | null;
  clientId?: string | null;
  representedByParticipantId?: string | null;
}

export interface CaseDetail extends CaseItem {
  limitationDeadline?: string | null;
  insuranceClaim?: InsuranceClaimItem | null;
  /** intake ต้นทาง — งานก่อนฟ้อง (โนติส/เจรจา) ยังบันทึกอยู่ที่นั่น */
  intake?: {
    id: string;
    status: string;
    receivedById: string | null;
    receivedBy: { id: string; firstName: string; lastName: string } | null;
    createdAt: string;
    noticeIssuedAt?: string | null;
    noticeDeadline?: string | null;
    noticeRecipient?: string | null;
    noticeDraft?: McpNoticeDraft | null;
    noticeResult?: string | null;
    preLitigationStatus?: string | null;
    settlementOfferAmount?: number | null;
  } | null;
  originThread: { id: string; subject: string; receivedAt: string; attachmentCount: number } | null;
  description?: string | null;
  folderId?: string;
  courtName?: string | null;
  customFields?: Record<string, unknown> | null;
  openedAt: string;
  leadLawyer: { id: string; firstName: string; lastName: string; email: string };
  assignments: Array<{
    assignmentType: string;
    user: { id: string; firstName: string; lastName: string; role: string };
  }>;
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    assignee?: { firstName: string; lastName: string } | null;
  }>;
  calendarEvents?: Array<{
    id: string;
    title: string;
    startAt: string;
    type: string;
  }>;
  activities?: CaseActivityItem[];
  client?: {
    id: string;
    name: string;
    contacts: ClientContactItem[];
  } | null;
  _count: { tasks: number; documents: number };
}

export interface TaskPerson {
  id: string;
  firstName: string;
  lastName: string;
}

// งานที่ Playbook แนะนำเมื่อเรื่องย้ายเข้าขั้นตอนหนึ่ง
export interface StageTaskProposal {
  routineSource?: { releaseId: string; stepIndex: number };
  title: string;
  description: string;
  dueDate: string | null;
  assigneeId: string | null;
  releaseName: string;
}

export interface StageTaskDraft {
  routineSource?: { releaseId: string; stepIndex: number };
  title: string;
  description?: string;
  dueDate?: string | null;
  assigneeId?: string | null;
}

export interface TaskItem {
  source?: string;
  id: string;
  updatedAt?: string;
  workType?: import('@lawfirm/shared').TaskWorkType | null;
  scheduledFor?: string | null;
  requiresReview?: boolean;
  reviewerId?: string | null;
  reviewer?: TaskPerson | null;
  onHold?: { reason: string; endedAt: string | null; category?: string | null; nextFollowUpAt?: string | null } | null;
  submittedAt?: string | null;
  requiresAttachment?: boolean;
  assignedAt?: string | null;
  acknowledgedAt?: string | null;
  planConfirmedAt?: string | null;
  caseId?: string | null;
  case?: { id: string; ownRef: string; title: string; blackCaseNumber?: string | null; redCaseNumber?: string | null; leadLawyerId?: string; leadLawyer?: TaskPerson | null } | null;
  parentId?: string | null;
  title: string;
  description?: string | null;
  status: import('@lawfirm/shared').TaskStatus;
  priority: import('@lawfirm/shared').TaskPriority;
  labels: string[];
  dueDate?: string | null;
  recurrenceDays?: number | null;
  blockedById?: string | null;
  createdById?: string;
  handedOffById?: string | null;
  createdBy?: TaskPerson | null;
  assignee?: TaskPerson | null;
  observers?: Array<{ id: string; userId: string; user: TaskPerson; createdAt: string }> | null;
  subtaskCount?: number;
  subtaskDoneCount?: number;
  attachmentCount?: number;
  commentCount?: number;
  observerCount?: number;
  assignmentLogs?: Array<{
    action: import('@lawfirm/shared').TaskLogAction;
    note?: string | null;
    stageDueDate?: string | null;
    createdAt: string;
    fromUser?: { firstName: string; lastName: string } | null;
    toUser: { firstName: string; lastName: string };
    performedBy?: TaskPerson;
  }>;
}

export interface TaskAttachmentItem {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  createdAt: string;
  uploadedBy: TaskPerson;
}

export interface TaskCommentItem {
  id: string;
  kind?: string;
  body: string;
  createdAt: string;
  author: TaskPerson;
}

export interface TaskSubtaskItem {
  id: string;
  title: string;
  status: import('@lawfirm/shared').TaskStatus;
  dueDate?: string | null;
  priority: import('@lawfirm/shared').TaskPriority;
  assignee?: TaskPerson | null;
  _count?: { attachments: number; comments: number };
}

export interface TaskDetail extends TaskItem {
  createdAt: string;
  parent?: { id: string; title: string } | null;
  subtasks: TaskSubtaskItem[];
  attachments: TaskAttachmentItem[];
  comments: TaskCommentItem[];
  history?: Array<{ id: string; createdAt: string; user: TaskPerson | null; metadata: { changes: Array<{ field: 'status' | 'dueDate'; before: string | null; after: string | null }> } }>;
  followUps?: Array<{ id: string; title: string; status: import('@lawfirm/shared').TaskStatus; createdAt: string; dueDate: string | null; createdBy: TaskPerson | null; followUpSourceCommentId: string; followUpSourceQuote: string }>;
  aiAnalysis?: TaskAiInsight | null;
}

export type TaskAiInsight =
  | { status: 'clear' | 'insufficient'; latestCommentId: string | null; taskUpdatedAt: string; analyzedAt: string }
  | {
      status: 'blocker'; latestCommentId: string; taskUpdatedAt: string; analyzedAt: string;
      sourceCommentId: string; quote: string; blocker: string; title: string; description: string;
      source: TaskCommentItem; existingFollowUpId: string | null;
    };

export function caseMessageAttachmentUrl(caseId: string, messageId: string) {
  return `${API_URL}/cases/${caseId}/messages/${messageId}/attachment`;
}

export function taskAttachmentDownloadUrl(taskId: string, attachmentId: string) {
  return `${API_URL}/tasks/${taskId}/attachments/${attachmentId}/download`;
}

export type MyDayResponse = import('@lawfirm/shared').MyDayResponse;
export type AgendaItem = import('@lawfirm/shared').AgendaItem;

export interface NotificationPreferences {
  dailyDigestEnabled: boolean;
  digestChannel: 'line' | 'email';
  digestEmail: string;
  emailSignature: string | null;
}
export type DeadlineRuleItem = import('@lawfirm/shared').DeadlineRuleItem;

export interface PlatformOverview {
  firmsByStatus: Partial<Record<'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'EXPIRED', number>>;
  newFirms30d: number;
  users: number;
  /** Paid BillingInvoice amounts in the last 30 days (THB). */
  revenue30d: number;
}

export interface PlatformFirm {
  id: string;
  name: string;
  slug: string;
  subscriptionStatus: 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'EXPIRED';
  subscriptionPlan: 'FREE' | 'SOLO' | 'TEAM' | 'FIRM' | 'PROFESSIONAL' | null;
  trialEndAt: string;
  currentPeriodEnd: string | null;
  maxUsers: number;
  createdAt: string;
  memberCount: number;
  caseCount: number;
  ownerEmail: string | null;
  stripeManaged: boolean;
}

export interface PlatformFirmMember {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  createdAt: string;
}

export interface PlatformFirmDeletionPreview {
  firm: Pick<PlatformFirm, 'id' | 'name' | 'slug'>;
  counts: { members: number; cases: number; clients: number; documents: number; invoices: number };
  blockers: Array<{ code: 'STRIPE_SUBSCRIPTION' } | { code: 'HAS_RECEIPTS' | 'HAS_CLIENT_MONEY'; count: number }>;
}

export interface PlatformUserDeletionPreview {
  user: Pick<PlatformFirmMember, 'id' | 'email' | 'firstName' | 'lastName'>;
  memberships: Array<{ firmId: string; firmName: string; firmSlug: string; role: string }>;
  mode: 'DELETE' | 'ANONYMIZE';
  workRecords: number;
  ownerlessFirms: Array<{ firmId: string; firmName: string }>;
  blockers: Array<{ code: 'SELF' | 'PLATFORM_ADMIN' }>;
}

export type PlatformFirmDeletionResult = { deleted: true; filesDeleted: number; filesFailed: number };
export type PlatformUserDeletionResult = { mode: 'DELETED' | 'ANONYMIZED' };

export type PlatformFirmUpdate = Partial<Pick<PlatformFirm, 'subscriptionStatus' | 'maxUsers' | 'trialEndAt' | 'currentPeriodEnd'>> & {
  subscriptionPlan?: Exclude<PlatformFirm['subscriptionPlan'], null>;
};

export interface PublicHolidayItem {
  id: string;
  date: string;
  name: string;
}

/** A task the signed-in user has picked up and not yet finished. */
export interface ActiveTask {
  id: string;
  title: string;
  status: import('@lawfirm/shared').TaskStatus;
  dueDate: string | null;
  caseId: string | null;
  caseRef: string | null;
  caseTitle: string | null;
  /** Set only while the task is still paused waiting on someone. */
  onHold: { reason: string; nextFollowUpAt: string | null } | null;
}

export interface DashboardStats {
  reviewQueue?: import('@lawfirm/shared').ReviewQueueItem[];
  firmId: string;
  firmName: string;
  role: import('@lawfirm/shared').Role;
  stats: {
    totalCases: number;
    openCases: number;
    upcomingEvents: number;
    overdueTasks: number;
    myTasks: number;
    pendingExpenses: number;
    /** Approved but not yet paid out — kept apart from "awaiting approval". */
    approvedExpenses: number;
    monthlyRevenue: number;
    totalNetProfit: number;
  };
  caseProfits: CaseProfitRow[];
  activeTasks: ActiveTask[];
  recentCases: Array<{
    id: string;
    ownRef: string;
    title: string;
    status: string;
    updatedAt: string;
    leadLawyer: { firstName: string; lastName: string };
  }>;
  upcomingHearings: Array<{
    id: string;
    title: string;
    startAt: string;
    caseId: string;
    case: {
      ownRef: string;
      title: string;
      courtName: string | null;
      clientName: string | null;
      client: { name: string } | null;
    };
  }>;
  pendingReimbursements: ExpenseItem[];
}

export interface ReportsSummary {
  firmId: string;
  firmName: string;
  scope?: 'firm' | 'user';
  kpis: {
    casesClosedYtd: number;
    casesClosedChange: number;
    winRate: number;
    avgCaseDurationMonths: number | null;
  };
  caseVolumeByType: Array<{ label: string; count: number }>;
  revenueByLawyer: Array<{ lawyerName: string; hours: number; revenue: number }>;
  courtAppearancesByMonth: Array<{ month: string; count: number }>;
  expenseSummary: {
    total: number;
    approved: number;
    pending: number;
    byCategory: Array<{ category: string; amount: number }>;
  };
}

export interface CaseProfitRow {
  caseId: string;
  ownRef: string;
  title: string;
  status: string;
  clientName: string | null;
  revenue: number;
  revenueSource: 'estimated' | 'time' | 'invoice' | 'none';
  expenses: number;
  profit: number;
}

export interface FinanceSummary {
  firmId: string;
  firmName: string;
  scope?: 'firm' | 'user';
  revenue: number;
  totalExpenses: number;
  approvedExpenses: number;
  outstanding: number;
  draftTotal?: number;
  netProfit: number;
  caseProfits: CaseProfitRow[];
  pettyCashBalance: number;
  pendingCount: number;
  draftCount?: number;
  expenseCount: number;
}

export interface FirmInvoiceItem {
  id: string;
  caseId?: string | null;
  intakeId?: string | null;
  createdAt?: string;
  customerName?: string;
  clientType?: 'COMPANY' | 'INDIVIDUAL' | null;
  subject?: string;
  invoiceNumber: string;
  status: string;
  totalAmount: number;
  outstanding: number;
  paidAmount: number;
  issuedAt?: string | null;
  dueAt?: string | null;
  ownRef: string;
  clientName: string;
}

export type CreateClientMoneyEntryInput = {
  occurredAt: string;
  createRequestId: string;
} & (
  | { kind: 'DEPOSIT' | 'REFUND'; amount: number; method: ClientMoneyMethod; note?: string }
  | { kind: 'EXPENSE'; expenseId: string }
  | { kind: 'INVOICE'; invoiceId: string; amount: number }
);

export interface InvoicePaymentItem {
  id: string;
  amount: number;
  method: 'TRANSFER' | 'CHEQUE' | 'CASH' | 'OTHER' | 'CLIENT_MONEY';
  receivedAt: string;
  note?: string | null;
  recordedById: string;
  createdAt: string;
  clearedAt: string | null;
  whtAmount: number;
  whtRate: number | null;
  whtCertificateNo: string | null;
}

export interface RecordInvoicePaymentInput {
  templateId?: string;
  amount: number;
  method?: 'TRANSFER' | 'CHEQUE' | 'CASH' | 'OTHER';
  receivedAt: string;
  note?: string;
  createRequestId?: string;
  whtAmount?: number;
  whtRate?: number | null;
  whtCertificateNo?: string;
}

export interface RecordInvoicePaymentResult {
  invoice: FirmInvoiceItem;
  payment: InvoicePaymentItem;
  receipt: ReceiptItem | null;
  outstanding: number;
}

export interface ReceiptItem {
  id: string;
  invoiceId: string;
  receiptNumber: string;
  invoiceNumber: string;
  customerName: string | null;
  issuedAt: string;
  amount: number;
  whtAmount: number;
  sentAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  isTaxInvoice: boolean;
  replacesReceiptId: string | null;
}

export interface DocumentTemplate { id: string; name: string; docType: 'INVOICE' | 'RECEIPT'; layout: TemplateLayout; logoKey: string | null; isDefault: boolean; version: number }
export interface ResolvedDocumentTemplate { templateId: string | null; name: string; version: number; layout: TemplateLayout; logoKey: string | null }
export interface BillingProfile { legalName: string | null; taxId: string | null; taxBranch: string | null; billingAddress: string | null; vatRegistered: boolean; logoKey: string | null }
export interface ReceiptPrintData extends ReceiptItem {
  templateSnapshot?: { layout: TemplateLayout; logoKey: string | null } | null;
  isTaxInvoice: boolean;
  /** ยอดคงค้าง ณ วันที่ออกใบเสร็จนี้ — ไม่เปลี่ยนเมื่อพิมพ์ซ้ำ */
  outstandingAfter?: number;
  firmSnapshot: { legalName: string | null; taxId: string | null; taxBranch: string | null; address: string | null; logoKey: string | null };
  customer: InvoicePrintData['billToCustomer'];
  payment: InvoicePaymentItem;
  invoice: { invoiceNumber: string; totalAmount: number; lineItems: Array<{ description: string; quantity: number; unitPrice: number; amount: number; taxClass: 'LITIGATION_EXEMPT' | 'ADVISORY_VAT' | 'DISBURSEMENT' }>; case: { ownRef: string; title: string } | null; intake: { title: string | null } | null };
  totals: { amountExempt: number; amountTaxable: number; amountVat: number; amountDisbursement: number; amountReceived: number; amountWht: number; totalAmount: number; discountAmount: number; vatAmount: number; vatRate: number; amount: number; whtAmount: number };
}

export interface ReceivablesRow {
  id: string;
  invoiceNumber: string;
  customerName: string | null;
  caseId: string | null;
  caseRef: string | null;
  totalAmount: number;
  paidAmount: number;
  outstanding: number;
  issuedAt: string | null;
  dueAt: string | null;
  daysOverdue: number;
  bucket: '0-30' | '31-60' | '61-90' | '90+';
  lastReminderAt: string | null;
  pendingCheques: { id: string; amount: number; whtAmount: number; receivedAt: string }[];
}

export interface ReceivablesResult {
  buckets: { '0-30': number; '31-60': number; '61-90': number; '90+': number };
  rows: ReceivablesRow[];
}

export interface RemindInvoiceResult {
  sent: number;
  linkedContacts: number;
}

export interface IntakeItem {
  id: string;
  receivedDate: string;
  title?: string | null;
  relatedCaseId?: string | null;
  isOngoingElsewhere?: boolean;
  externalCaseNumber?: string | null;
  currentStageNote?: string | null;
  referralType: string;
  referralChannel: string;
  referralName?: string | null;
  clientId?: string | null;
  clientName?: string | null;
  contactName?: string | null;
  customerRef?: string | null;
  matterType?: string | null;
  caseTypeId?: string | null;
  /** ฝ่ายเรา — โจทก์ (PLAINTIFF) หรือจำเลย (DEFENDANT) */
  partyRole?: 'PLAINTIFF' | 'DEFENDANT' | null;
  preferredPlaybookId?: string | null;
  opposingParty?: string | null;
  insurerName?: string | null;
  policyNumber?: string | null;
  claimNumber?: string | null;
  incidentDate?: string | null;
  description?: string | null;
  estimatedDamage?: number | null;
  insurerPaidAmount?: number | null;
  otherAmounts?: { label: string; amount: number }[] | null;
  requestedResponseDate?: string | null;
  assignedUserIds?: string[];
  deadlineDate?: string | null;
  status: string;
  /** ขั้นตอนของงานรับเรื่อง — แยกจาก status ที่บอกผลลัพธ์ */
  stage?: string;
  stageChangedAt?: string;
  statusChangedAt?: string;
  nextFollowUpAt?: string | null;
  followUpOwnerId?: string | null;
  lastFollowUpAt?: string | null;
  /** เติมจากฝั่ง API ในรายการ intake */
  ageDays?: number;
  daysInStatus?: number;
  daysInStage?: number;
  followUpOverdueDays?: number | null;
  documentRequests?: IntakeDocumentRequestItem[];
  followUps?: IntakeFollowUpItem[];
  conflictChecks?: ConflictCheckRecord[];
  decision: string;
  preLitigationType: string;
  preLitigationStatus: string;
  preLitigationNotes?: string | null;
  settlementOfferAmount?: number | null;
  assessedAt?: string | null;
  caseStrength?: string | null;
  assessmentNotes?: string | null;
  decisionNotes?: string | null;
  clientDecision?: string | null;
  noticeIssuedAt?: string | null;
  noticeRecipient?: string | null;
  noticeDeadline?: string | null;
  noticeResult?: string | null;
  noticeContent?: string | null;
  noticeDraft?: McpNoticeDraft | null;
  attachments?: IntakeAttachmentItem[];
  fieldProposals?: IntakeFieldProposalItem[];
  emailThreads?: { id: string; subject: string; fromName: string | null; fromAddress: string | null; lastMessageAt: string }[];
  receivedBy?: { id: string; firstName: string; lastName: string };
  assessor?: { id: string; firstName: string; lastName: string } | null;
  client?: { id: string; name: string } | null;
  customers?: CustomerShareItem[];
  additionalClients?: AdditionalClientItem[];
  case?: { id: string; ownRef: string; title: string } | null;
  relatedCase?: { id: string; ownRef: string; title: string; status: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface IntakeAttachmentItem {
  id: string;
  filename: string;
  mimeType: string;
  createdAt: string;
}

export interface IntakeFieldProposalItem {
  id: string;
  intakeId: string;
  field: string;
  proposedValue: string | null;
  previousValue: string | null;
  sourceType: 'EMAIL_BODY' | 'ATTACHMENT' | 'EXISTING_CLIENT' | 'MANUAL';
  sourceDetail: string | null;
  matterLabel: string | null;
  sourceDocumentId: string | null;
  status: 'SUGGESTED' | 'REQUIRES_CONFIRMATION' | 'CONFIRMED' | 'REJECTED' | 'CONFLICT';
  confirmedById: string | null;
  confirmedAt: string | null;
  createdAt: string;
}

export interface EmailThreadListItem {
  id: string;
  subject: string;
  fromName: string | null;
  fromAddress: string | null;
  lastMessageAt: string;
  status: 'PENDING_INTAKE' | 'LINKED' | 'ARCHIVED';
  messageCount: number;
  attachmentCount: number;
  bodyExcerpt: string;
  linkedIntake: { id: string; status: string } | null;
  suggestedIntake: { id: string; title: string | null } | null;
  caseId?: string | null;
  mailboxAddress?: string | null;
}

export interface EmailAttachmentItem {
  id: string;
  filename: string;
  mimeType: string;
  createdAt: string;
  /** Case thread view only: the case document this attachment was saved as, or null. */
  savedDocumentId?: string | null;
}

export interface EmailSearchResult {
  id: string;
  subject: string;
  fromName: string | null;
  fromAddress: string | null;
  lastMessageAt: string;
  status: string;
  intakeId: string | null;
  case: { id: string; ownRef: string; title: string } | null;
  messageCount: number;
  attachmentCount: number;
  excerpt: string;
}

export interface EmailMessageItem {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  fromName: string | null;
  fromAddress: string | null;
  toAddresses?: string[];
  ccAddresses?: string[];
  bodyText: string | null;
  bodyHtml?: string | null;
  receivedAt: string;
  attachments: EmailAttachmentItem[];
}

export type EmailIntakeStep = { key: 'ACCEPT' | 'AI_READ' | 'CONFIRM' | 'DOCUMENTS' | 'SUBMIT'; label: string; state: 'done' | 'current' | 'locked' };

export interface EmailThreadDetail {
  thread: EmailThreadListItem & {
    messages: EmailMessageItem[];
    intake: { id: string; status: string; title: string | null; receivedById?: string; case?: { id: string; ownRef: string; title: string; leadLawyerId?: string } | null } | null;
    case?: { id: string; ownRef: string; title: string; leadLawyerId?: string } | null;
  };
  proposals: IntakeFieldProposalItem[];
  documents: { id: string; filename: string; mimeType: string; category: string }[];
  progress: { steps: EmailIntakeStep[]; next: { text: string; done: number; total: number } | null };
  /** AI's reading notes from the latest read — display only. */
  aiSummary?: EmailIntakeAiSummary | null;
  /** Linked client, or existing clients matching the sender, and a name to offer for a new one. */
  clientMatch?: {
    linked: { id: string; name: string } | null;
    candidates: { id: string; name: string; reason: 'EMAIL' | 'DOMAIN' | 'NAME' }[];
    suggestedName: string;
  } | null;
}

export interface EmailIntakeAiSummary {
  overview: string[];
  clientRequest: string | null;
  urgency: 'HIGH' | 'NORMAL' | 'LOW';
  urgencyReason: string | null;
  nextActions: string[];
  missingDocuments: string[];
}

export type CaseMatchReason = 'OWN_REF' | 'CASE_NUMBER' | 'CLIENT_NAME';

export type ImportCourtLevel = 'TRIAL' | 'APPEAL' | 'SUPREME';
export type ImportClosedOutcome = 'WON' | 'LOST' | 'SETTLED' | 'MEDIATED' | 'WITHDRAWN';

/** Pre-fill read from a OneDrive case folder name (api: drive/case-folder-name.ts). */
export interface ParsedCaseFolder {
  title: string;
  blackCaseNumber: string | null;
  caseNumberRaw: string | null;
  courtName: string | null;
  courtLevel: ImportCourtLevel;
  closed: boolean;
  outcome: ImportClosedOutcome | null;
  teamHint: string | null;
}

export type ImportCaseRow = {
  itemId: string;
  title: string;
  blackCaseNumber?: string;
  courtName?: string;
  courtLevel: ImportCourtLevel;
  leadLawyerId: string;
  buddyIds?: string[];
  closed: boolean;
  outcome?: ImportClosedOutcome;
  closingSummary?: string;
};

/** One row of a filled Excel template after the server read and checked it (api: case-import-resolve.ts). */
export interface ExcelCaseDraft {
  rowNumber: number;
  problems: string[];
  title: string;
  leadEmail: string;
  leadLawyerId: string;
  buddyIds: string[];
  courtLevel: ImportCourtLevel;
  ownRef?: string;
  customerRef?: string;
  clientId?: string;
  clientName?: string;
  clientMatched: boolean;
  partyRole?: 'PLAINTIFF' | 'DEFENDANT' | 'PETITIONER' | 'RESPONDENT';
  opponents: string[];
  caseTypeId?: string;
  courtName?: string;
  blackCaseNumber?: string;
  redCaseNumber?: string;
  claimedAmount?: number;
  estimatedFee?: number;
  limitationDeadline?: string;
  stage?: string;
  openedAt?: string;
  closed: boolean;
  outcome?: ImportClosedOutcome;
  closedAt?: string;
  closingSummary?: string;
  description?: string;
}

export type CreateExcelCaseRow = Omit<ExcelCaseDraft, 'problems' | 'leadEmail' | 'clientMatched'>;

export type ExcelCaseResult = { rowNumber: number; status: 'CREATED' | 'FAILED'; caseId?: string; ownRef?: string; message?: string };

export type ImportCaseResult = {
  itemId: string;
  status: 'CREATED' | 'ALREADY_LINKED' | 'FAILED';
  caseId?: string;
  ownRef?: string;
  message?: string;
};

export interface CaseMatchSuggestionItem {
  caseId: string;
  ownRef: string;
  title: string;
  reason: CaseMatchReason;
  matchedText: string;
}

export interface OutlookFolderRow {
  folderId: string;
  displayPath: string;
  link: { id: string; caseId: string; ownRef: string; title: string } | null;
  suggestions: CaseMatchSuggestionItem[];
}

export interface CaseFolderLinkItem {
  id: string;
  displayPath: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  linkedById: string;
  connection: { mailboxAddress: string; status: 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'ERROR' };
}

export interface AssigneeLoad {
  userId: string; firstName: string; lastName: string; firmRole: string; openCaseCount: number; overdueTaskCount: number;
  leave: { startDate: string; endDate: string } | null;
}

export interface LinkCandidate {
  threadId: string; subject: string; fromName: string | null; fromAddress: string | null; lastMessageAt: string;
  attachmentCount: number; reasons: ThreadMatchReason[]; linkedCase: { id: string; ownRef: string; title: string } | null;
}
export type LinkCandidates = { suggested: LinkCandidate[]; linkedElsewhere: LinkCandidate[] };

export interface CaseEmailThreadItem {
  id: string;
  subject: string;
  fromName: string | null;
  fromAddress: string | null;
  lastMessageAt: string;
  messageCount: number;
  attachmentCount: number;
  awaitingReplySince: string | null;
  linkedBy: { firstName: string; lastName: string } | null;
}

export interface CaseEmailMessageItem {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  fromName: string | null;
  fromAddress: string | null;
  toAddresses: string[];
  ccAddresses: string[];
  bodyText: string | null;
  bodyHtml: string | null;
  receivedAt: string;
  attachments: EmailAttachmentItem[];
  /** "@ชื่อ ทำ X" in this email, matched to firm members — nothing is created until someone confirms. */
  mentionTasks?: MentionTaskSuggestion[];
}

export interface MentionTaskSuggestion {
  assigneeId: string;
  assigneeName: string;
  email: string;
  title: string;
  text: string;
  /** YYYY-MM-DD read from the email, or null. */
  dueDate: string | null;
  taskId: string | null;
}

export interface CaseEmailThreadDetail {
  id: string;
  subject: string;
  caseId: string;
  lastMessageAt: string;
  messages: CaseEmailMessageItem[];
}

export interface CaseUnknownAddressItem {
  address: string;
  name: string | null;
}

export type ThreadMatchReason = 'CONTACT_EMAIL' | 'OWN_REF' | 'CASE_NUMBER' | 'SAME_REFERENCE';

export interface ThreadCaseSuggestion {
  caseId: string;
  ownRef: string;
  title: string;
  reasons: ThreadMatchReason[];
}

export interface M365AdminStatus {
  generatedAt: string;
  summary: { members: number; connected: number; problems: number; notConnected: number };
  connections: Array<{
    id: string; mailboxAddress: string; user: { id: string; name: string } | null;
    status: 'ACTIVE' | 'EXPIRED' | 'ERROR' | 'REVOKED'; health: 'OK' | 'WARN' | 'BROKEN'; healthReason: string | null;
    lastSyncedAt: string | null; lastError: string | null; lastErrorThai: string | null;
    syncInboxToIntake: boolean; syncCalendar: boolean; subscriptionExpiresAt: string | null;
    folderLinks: { total: number; failing: number }; driveLinks: number; calendarCopyErrors: number;
  }>;
  failingLinks: Array<{
    linkId: string; kind: 'OUTLOOK_FOLDER' | 'DRIVE_FOLDER'; caseId: string; ownRef: string | null; caseTitle: string;
    displayPath: string | null; mailboxAddress: string; lastSyncedAt: string | null; lastError: string | null; lastErrorThai: string | null;
  }>;
  notConnected: Array<{ userId: string; name: string; email: string }>;
}

export interface MailboxConnectionItem {
  id: string;
  mailboxAddress: string;
  connectedByUserId: string;
  userId: string | null;
  user: { id: string; firstName: string; lastName: string } | null;
  syncInboxToIntake: boolean;
  syncCalendar: boolean;
  isPrimary: boolean;
  showCalendar: boolean;
  calendarSyncedAt: string | null;
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'ERROR';
  lastError: string | null;
  lastSyncedAt: string | null;
  subscriptionExpiresAt: string | null;
  createdAt: string;
}

export interface CaseEmailRecipientOption {
  name: string;
  email: string;
  source: 'CLIENT_CONTACT' | 'PARTICIPANT';
  group: string;
}

export interface CaseEmailComposeOptions {
  /** null = this user has not connected their own Microsoft 365 mailbox */
  mailboxAddress: string | null;
  ownRef: string;
  signature: string | null;
  recipients: CaseEmailRecipientOption[];
}

export interface SendCaseEmailInput {
  to: string[];
  cc?: string[];
  subject: string;
  body: string;
  documentIds?: string[];
  replyToMessageId?: string;
  replyAll?: boolean;
  includeSignature?: boolean;
  clientRequestId?: string;
}

export interface SendCaseEmailResult {
  mode: 'NEW' | 'REPLY' | 'REPLY_AS_NEW';
  threadId: string | null;
  /** false = sent by Microsoft but not yet in the case email tab */
  recorded: boolean;
  /** Files too big to attach, sent as a OneDrive link instead */
  linkedFiles: { documentId: string; filename: string }[];
}

export interface ReviewDecisionItem {
  reviewerId: string;
  decision: 'APPROVED' | 'RETURNED';
  reason: string | null;
  decidedAt: string;
}

export interface ReviewRoundItem {
  id: string;
  documentVersionId: string;
  reviewerIds: string[];
  editorIds: string[];
  approvalRule: 'ALL' | 'ANY_ONE';
  scope: string | null;
  dueAt: string | null;
  status: 'WAITING_REVIEW' | 'RETURNED' | 'APPROVED' | 'CANCELLED';
  createdById: string;
  createdAt: string;
  decisions: ReviewDecisionItem[];
  documentVersion: {
    id: string;
    documentId: string;
    version: number;
    filename: string;
    status: 'DRAFT' | 'WAITING_REVIEW' | 'RETURNED_FOR_CHANGES' | 'APPROVED' | 'SUPERSEDED';
    notes: string | null;
    createdById: string | null;
    createdAt: string;
  };
}

export interface IntakePrecedentItem {
  dekaId: string;
  headnote: string;
  citedStatutes: string[];
  courtLevel: string | null;
  judgmentDate: string | null;
  sourceUrl: string;
}

export interface ResearchFact {
  statement: string; quote: string; page: number | null; source: string;
  status: 'PENDING' | 'REVIEWED' | 'CONFLICT' | 'MISSING';
  reviewedAt?: string; reviewedById?: string;
  revisions?: Array<{ statement: string; status: string; at: string; userId: string }>;
}
export interface IntakePrecedentAnalysisItem {
  // Suggestions are proposals with source quotes, never automatically applied.
  extractedFacts?: { description?: string; caseSummary?: boolean; summaryOnly?: boolean; factsOnly?: boolean; factItems?: ResearchFact[]; suggestions?: Array<{ field: string; value: string; quote: string }>; completedTasks?: Array<{ taskId: string; title: string; quote: string }>; selectedAttachments?: Array<{ id: string; filename: string; version?: number }>; attachmentWarnings?: string[]; precedentWarning?: string };
  id: string;
  status: 'PENDING' | 'COMPLETE' | 'FAILED';
  precedents: IntakePrecedentItem[];
  /** Plain-language AI summary of the intake/docs events (may be null on older analyses). */
  documentSummary?: string | null;
  /** ข้อเท็จจริงเป็นข้อๆ (null/absent on older analyses). */
  factsList?: string[] | null;
  /** ไทม์ไลน์เหตุการณ์จากเอกสาร เรียงตามเวลา (null/absent on older analyses). */
  timeline?: Array<{ date: string; event: string }> | null;
  summaryBullets: string;
  noticeFacts: string;
  createdAt: string;
  errorMessage?: string | null;
}

export interface ConflictMatchItem {
  kind: 'CLIENT' | 'CLIENT_CONTACT' | 'CASE_PARTY' | 'CASE_CLIENT_NAME' | 'INTAKE_PARTY';
  term: string;
  name: string;
  side?: string;
  role?: string;
  caseId?: string;
  caseTitle?: string;
  ownRef?: string;
  caseStatus?: string;
  intakeId?: string;
  intakeTitle?: string;
  clientId?: string;
}

export interface ConflictSearchResult {
  terms: string[];
  matches: ConflictMatchItem[];
  matchCount: number;
  suggestedResult: 'CLEAR' | 'POTENTIAL_CONFLICT' | 'CONFLICT' | 'NEEDS_REVIEW';
}

export interface ConflictCheckRecord {
  id: string;
  intakeId: string | null;
  searchTerms: string[];
  matches: ConflictMatchItem[];
  matchCount: number;
  result: 'CLEAR' | 'POTENTIAL_CONFLICT' | 'CONFLICT' | 'NEEDS_REVIEW';
  notes: string | null;
  checkedAt: string;
  checkedBy?: { firstName: string; lastName: string };
}

export interface IntakeDocumentRequestItem {
  id: string;
  name: string;
  required: boolean;
  status: 'REQUESTED' | 'RECEIVED' | 'MISSING' | 'NOT_APPLICABLE';
  note: string | null;
  dueDate: string | null;
  documentId: string | null;
  receivedAt: string | null;
}

export interface IntakeDocumentRequestsResult {
  requests: IntakeDocumentRequestItem[];
  missing: IntakeDocumentRequestItem[];
  missingCount: number;
}

export interface IntakeFollowUpItem {
  id: string;
  note: string;
  contacted: boolean;
  nextDueAt: string | null;
  createdAt: string;
  createdBy?: { firstName: string; lastName: string };
}

export interface CaseOutstandingResult {
  openTasks: Array<{ id: string; title: string; status: string; dueDate: string | null }>;
  upcomingEvents: Array<{ id: string; title: string; startAt: string; type: string }>;
  unapprovedDocuments: Array<{ id: string; filename: string; category: string }>;
  unbilledTime: { hours: number; amount: number };
  unbilledExpenses: { count: number; amount: number };
  unpaidInvoices: { count: number; outstandingAmount: number };
  draftInvoices: { count: number };
  total: number;
}

function announceDocumentUpload(scope: 'case' | 'intake', scopeId: string, document: DocumentItem) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('jev:document-uploaded', {
      detail: { scope, scopeId, documentId: document.id, filename: document.filename },
    }));
  }
}

export type WorkflowRole = 'OWNER' | 'SENIOR_LAWYER' | 'OFFICE_MANAGER' | 'LAWYER' | 'ASSISTANT' | 'EXTERNAL';

export interface WorkflowStepDef {
  title: string;
  instructions?: string;
  role: WorkflowRole;
  durationDays: number;
  requiresReview?: boolean;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description?: string | null;
  steps: WorkflowStepDef[];
  isActive: boolean;
  isDefault: boolean;
  createdById: string;
}

export interface WorkflowAssignee {
  userId: string;
  name: string;
  openTaskCount: number;
}

/** A run in the owner's pipeline (GET /workflows/runs). */
export interface WorkflowPipelineRun {
  id: string;
  name: string;
  status: 'ACTIVE' | 'DONE' | 'CANCELLED';
  case: { id: string; ownRef: string; title: string };
  currentStep: { index: number; title: string; assignee: { id: string; name: string } | null; dueDate?: string; overdueDays: number } | null;
  stepsDone: number;
  stepsTotal: number;
  projectedFinish: string;
  lateByDays: number;
  promisedAt?: string;
}

/** A run on a case page (GET /cases/:id/workflows). */
export interface CaseWorkflowRun {
  id: string;
  name: string;
  status: 'ACTIVE' | 'DONE' | 'CANCELLED';
  createdAt: string;
  steps: Array<{
    taskId: string;
    title: string;
    assignee: { id: string; name: string } | null;
    status: string;
    dueDate: string | null;
    completedAt: string | null;
    attachmentCount: number;
  }>;
}

export interface WorkflowRunFiles {
  step: number;
  taskId: string;
  files: Array<{ id: string; filename: string; size: number }>;
}

export interface ExternalStep {
  taskId: string;
  title: string;
  instructions?: string;
  status: string;
  dueDate?: string;
  blocked: boolean;
  run: { name: string; caseRef: string };
  inputs: Array<{ attachmentId: string; filename: string; size: number; step: number }>;
  outputs: Array<{ attachmentId: string; filename: string; size: number }>;
}

export interface AddinCaseSuggestion {
  caseId: string;
  ownRef: string;
  title: string;
  reasons: string[];
}

export type JourneyStep = { key: string; label: string; state: 'done' | 'current' | 'locked'; summary?: string | null; unlockHint?: string | null; skippedAtOpen?: boolean };
export type Journey = { steps: JourneyStep[]; next: { text: string; done: number; total: number } | null; canAdvance: boolean; blockers: string[] };
export type CaseProgress = { caseId: string; bucket: 'TODO' | 'WAITING_CLIENT' | 'WAITING_COURT' | 'CLOSED'; stepIndex: number; stepTotal: number; stepLabel: string; done: number; total: number; next: { kind: 'INFO' | 'PRELIT' | 'TASK' | 'ADVANCE' | 'SET_NEXT' | 'WAIT_CLIENT'; text: string; taskId?: string; dueDate?: string; assigneeName?: string } | null; nextCourtDate: string | null };
export type CaseJourney = Omit<Journey, 'next'> & { next: (NonNullable<Journey['next']> & { kind: 'INFO' | 'PRELIT' | 'TASK' | 'ADVANCE' }) | null; infoMissing: string[]; preLitSteps: JourneyStep[]; preLitNext: Journey['next']; currentTasks: { id: string; title: string; status: string; assigneeName: string | null; dueDate: string | null; skippedReason: string | null }[] };
export type SkippedTask = { id: string; status: string; skippedReason: string; skippedAt: string; skippedById: string };

export type FeedbackKind = 'BUG' | 'SUGGESTION' | 'OTHER' | 'RATING';
export type FeedbackPlatform = 'web' | 'ios' | 'android';
export interface FeedbackItem {
  id: string;
  kind: FeedbackKind;
  source: 'WEB' | 'MOBILE' | 'LINE';
  rating: number | null;
  message: string | null;
  route: string | null;
  platform: string | null;
  appVersion: string | null;
  hasScreenshot: boolean;
  createdAt: string;
  resolvedAt: string | null;
  user: { id: string; name: string };
  firm: { id: string; name: string } | null;
}
export interface FeedbackPage {
  route: string;
  platform: string | null;
  responses: number;
  bad: number;
  ok: number;
  good: number;
  comments: number;
}
export interface FeedbackComment {
  id: string;
  rating: number | null;
  message: string | null;
  createdAt: string;
  user: { id: string; name: string };
  firm: { id: string; name: string } | null;
}
export interface FeedbackRound {
  id: string;
  sentAt: string;
  recipientCount: number;
  answered: number;
  bad: number;
  ok: number;
  good: number;
  comments: number;
}
export interface FeedbackRecipient {
  id: string;
  name: string;
  firm: string | null;
}
export interface FeedbackRounds {
  recipients: { users: number; firms: number; people: FeedbackRecipient[] };
  lastSentAt: string | null;
  rounds: FeedbackRound[];
}
type FeedbackListQuery = {
  status?: 'open' | 'resolved' | 'all';
  kind?: FeedbackKind;
  firmId?: string;
  q?: string;
  cursor?: string;
  limit?: number;
};
type FeedbackPageQuery = { platform?: FeedbackPlatform; days?: number };
function feedbackQuery(data: object): string {
  return new URLSearchParams(
    Object.entries(data)
      .filter(([, value]) => value !== undefined && value !== '')
      .map(([key, value]) => [key, String(value)]),
  ).toString();
}

export type CustomFieldDefinition = CustomFieldDefinitionDto & { source?: 'WEB' | 'MCP' | 'AI' };
export type SecretaryProposal = { tool: string; labels: { customFields?: string[] } };
export const api = {
  customFields: (token: string, entityKind: CustomFieldEntity, includeArchived = false) => request<CustomFieldDefinition[]>(`/custom-fields?entityKind=${entityKind}&includeArchived=${includeArchived}`, { token }),
  createCustomField: (token: string, body: object) => request<CustomFieldDefinition>('/custom-fields', { token, method: 'POST', body: JSON.stringify(body) }),
  updateCustomField: (token: string, id: string, body: object) => request<CustomFieldDefinition>(`/custom-fields/${id}`, { token, method: 'PATCH', body: JSON.stringify(body) }),
  archiveCustomField: (token: string, id: string, restore = false) => request<CustomFieldDefinition>(`/custom-fields/${id}/${restore ? 'restore' : 'archive'}`, { token, method: 'POST' }),
  orderCustomFields: (token: string, ids: string[]) => request('/custom-fields/order', { token, method: 'PUT', body: JSON.stringify({ ids }) }),
  setCustomFieldValues: (token: string, entityKind: CustomFieldEntity, id: string, values: Record<string, CustomFieldValue>) => request(`/${entityKind === 'CASE' ? 'cases' : 'clients'}/${id}/custom-fields`, { token, method: 'PATCH', body: JSON.stringify({ values }) }),
  confirmSecretary: (token: string, proposalId: string) => request<Record<string, unknown>>('/ai/secretary/confirm', { token, method: 'POST', body: JSON.stringify({ proposalId }) }),
  getBillingUsage: (token: string) => request<BillingUsage>('/billing/usage', { token }),
  checkoutAddOn: (token: string, addOn: AddOnKind, paymentMethod: 'card' | 'promptpay') => request<{ url: string }>('/billing/add-ons/checkout', { method: 'POST', token, silent: true, body: JSON.stringify({ addOn, paymentMethod }) }),
  estimateAiCredits: (token: string, documentIds: string[]) => request<AiCreditsEstimate>('/ai/credits/estimate', { method: 'POST', token, silent: true, body: JSON.stringify({ documentIds }) }),
  createAppFeedback: (token: string, form: FormData) =>
    request<{ id: string }>('/app-feedback', { method: 'POST', token, body: form, silent: true }),
  getFeedback: (token: string, query: FeedbackListQuery) =>
    request<{ items: FeedbackItem[]; nextCursor: string | null }>(
      `/platform/feedback?${feedbackQuery(query)}`,
      { token },
    ),
  getFeedbackSummary: (token: string) => request<{ open: number }>('/platform/feedback/summary', { token }),
  getNextAnnouncement: (token: string) =>
    request<NextAnnouncementResponse>('/announcements/next?platform=web', { token, silent: true, refreshAuth: false, retries: 0 }),
  markAnnouncementSeen: (token: string, id: string) =>
    request<void>(`/announcements/${encodeURIComponent(id)}/seen`, { method: 'POST', token, silent: true, refreshAuth: false }),
  getPlatformAnnouncements: (token: string) =>
    request<AdminAnnouncement[]>('/platform/announcements', { token }),
  createPlatformAnnouncement: (token: string, input: AnnouncementInput) =>
    request<AdminAnnouncement>('/platform/announcements', { method: 'POST', token, body: JSON.stringify(input), silent: true }),
  updatePlatformAnnouncement: (token: string, id: string, input: AnnouncementInput) =>
    request<AdminAnnouncement>(`/platform/announcements/${encodeURIComponent(id)}`, {
      method: 'PATCH', token, body: JSON.stringify(input), silent: true,
    }),
  deletePlatformAnnouncement: (token: string, id: string) =>
    request<void>(`/platform/announcements/${encodeURIComponent(id)}`, { method: 'DELETE', token, silent: true }),
  uploadPlatformAnnouncementImage: (token: string, id: string, image: File) => {
    const body = new FormData();
    body.set('image', image);
    return request<AdminAnnouncement>(`/platform/announcements/${encodeURIComponent(id)}/image`, {
      method: 'POST', token, body, silent: true,
    });
  },
  deletePlatformAnnouncementImage: (token: string, id: string) =>
    request<AdminAnnouncement>(`/platform/announcements/${encodeURIComponent(id)}/image`, { method: 'DELETE', token, silent: true }),
  resolveFeedback: (token: string, ids: string[], resolved: boolean) =>
    request<{ count: number }>('/platform/feedback/resolve', {
      method: 'PATCH',
      token,
      body: JSON.stringify({ ids, resolved }),
    }),
  getFeedbackScreenshot: (token: string, id: string) =>
    fetchBlob(`/platform/feedback/${encodeURIComponent(id)}/screenshot`, { token }),
  getFeedbackPages: (token: string, query: FeedbackPageQuery) =>
    request<FeedbackPage[]>(`/platform/feedback/pages?${feedbackQuery(query)}`, { token }),
  getFeedbackPageComments: (token: string, query: FeedbackPageQuery & { route: string }) =>
    request<FeedbackComment[]>(`/platform/feedback/pages/comments?${feedbackQuery(query)}`, { token }),
  getFeedbackLineRounds: (token: string) =>
    request<FeedbackRounds>('/platform/feedback/line-rounds', { token }),
  /** `userIds` sends to chosen people only (e.g. a test round); omit to survey everyone eligible. */
  sendFeedbackLineRound: (token: string, userIds?: string[]) =>
    request<{ id: string; recipientCount: number; delivered: number }>('/platform/feedback/line-rounds', {
      method: 'POST',
      token,
      body: JSON.stringify(userIds ? { userIds } : {}),
    }),
  getMyMcpConnections: (token: string) => request<import('@lawfirm/shared').MyMcpConnections>('/mcp/connections/mine', { token }),
  revokeMyMcpConnection: (token: string, id: string) => request<void>(`/mcp/connections/mine/${encodeURIComponent(id)}`, { token, method: 'DELETE' }),
  getMcpSettings: (token: string) => request<import('@lawfirm/shared').McpFirmSettings>('/mcp/settings', { token }),
  setMcpSettings: (token: string, enabled: boolean) => request<import('@lawfirm/shared').McpFirmSettings>('/mcp/settings', { token, method: 'PUT', body: JSON.stringify({ enabled }) }),
  getFirmMcpConnections: (token: string) => request<import('@lawfirm/shared').FirmMcpConnection[]>('/mcp/connections', { token }),
  revokeFirmMcpConnection: (token: string, id: string) => request<void>(`/mcp/connections/${encodeURIComponent(id)}`, { token, method: 'DELETE' }),
  getMcpConsent: (token: string, params: import('@lawfirm/shared').McpConsentParams) => request<import('@lawfirm/shared').McpConsentInfo>(`/mcp-oauth/consent?${new URLSearchParams({ ...params }).toString()}`, { token }),
  approveMcpConsent: (token: string, params: import('@lawfirm/shared').McpConsentParams) => request<import('@lawfirm/shared').McpConsentResult>('/mcp-oauth/consent/approve', { token, method: 'POST', body: JSON.stringify(params) }),
  denyMcpConsent: (token: string, params: import('@lawfirm/shared').McpConsentParams) => request<import('@lawfirm/shared').McpConsentResult>('/mcp-oauth/consent/deny', { token, method: 'POST', body: JSON.stringify(params) }),
  getIntakeJourney: (token: string, id: string) => request<Journey>(`/intake/${id}/journey`, { token }),
  getCaseJourney: (token: string, id: string) => request<CaseJourney>(`/cases/${id}/journey`, { token }),
  advanceCaseJourney: (token: string, id: string, toStage?: 'APPEAL' | 'SUPREME' | 'CLOSING') => request<CaseJourney>(`/cases/${id}/journey/advance`, { token, method: 'POST', body: JSON.stringify(toStage ? { toStage } : {}) }),
  skipJourneyTask: (token: string, id: string, reason: string) => request<SkippedTask>(`/tasks/${id}/skip`, { token, method: 'POST', body: JSON.stringify({ reason }) }),
  login: (email: string, password: string) =>
    request<import('@lawfirm/shared').LoginResult>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  /**
   * Apex has no localStorage session of its own — this mints one from the
   * cross-subdomain refresh cookie so the user isn't asked to log in twice.
   * Returns null rather than throwing when there's no valid cookie.
   */
  apexSession: async (): Promise<import('@lawfirm/shared').LoginResponse | null> => {
    try {
      const res = await fetch(`${API_URL}/auth/session`, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  },

  verifyMfaLogin: (mfaToken: string, code: string) =>
    request<import('@lawfirm/shared').LoginResponse>('/auth/mfa/verify', {
      method: 'POST',
      body: JSON.stringify({ mfaToken, code }),
    }),

  requestEnableMfa: (token: string) =>
    request<{ message: string }>('/auth/mfa/enable/request', { method: 'POST', token }),

  confirmEnableMfa: (token: string, code: string) =>
    request<{ success: boolean }>('/auth/mfa/enable/confirm', { method: 'POST', token, body: JSON.stringify({ code }) }),

  disableMfa: (token: string, password: string) =>
    request<{ success: boolean }>('/auth/mfa/disable', { method: 'POST', token, body: JSON.stringify({ password }) }),

  logout: (refreshToken: string) =>
    request<{ success: boolean }>('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }), refreshAuth: false }),

  listSessions: (token: string) =>
    request<import('@lawfirm/shared').SessionInfo[]>('/auth/sessions', { token }),

  revokeSession: (token: string, id: string) =>
    request<{ success: boolean }>(`/auth/sessions/${id}`, { method: 'DELETE', token }),

  revokeOtherSessions: (token: string, refreshToken: string) =>
    request<{ success: boolean }>('/auth/sessions/revoke-others', {
      method: 'POST',
      token,
      body: JSON.stringify({ refreshToken }),
    }),

  lookupReferral: (code: string) =>
    request<{ firmName: string }>(`/public/referrals/${encodeURIComponent(code)}`, { token: '', refreshAuth: false }),

  register: (data: { firmName: string; firstName: string; lastName: string; email: string; password: string; ref?: string }) =>
    request<import('@lawfirm/shared').LoginResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  forgotPassword: (email: string) =>
    request<{ message: string; resetToken?: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: (token: string, password: string) =>
    request<{ success: boolean }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, password }),
    }),

  getSubscription: (token: string) =>
    request<import('@lawfirm/shared').SubscriptionSummary>('/saas/subscription', { token }),

  getPlans: (token: string) =>
    request<import('@lawfirm/shared').PlanOption[]>('/saas/plans', { token }),

  getBillingHistory: (token: string) =>
    request<BillingInvoiceItem[]>('/saas/billing/history', { token }),

  getReferralOverview: (token: string) => request<ReferralOverview>('/saas/billing/referral', { token }),

  /** Returns a Stripe Checkout URL; the browser goes there to pay. */
  checkout: (token: string, plan: string, billingPeriod?: 'MONTHLY' | 'YEARLY', paymentMethod: 'card' | 'promptpay' = 'card') =>
    request<{ url: string }>('/saas/billing/checkout', {
      method: 'POST',
      token,
      body: JSON.stringify({ plan, billingPeriod, paymentMethod }),
    }),

  /** Stripe Customer Portal URL: card, plan change, cancel, invoices. */
  changePlan: (token: string, plan: string, billingPeriod: 'MONTHLY' | 'YEARLY') =>
    request<import('@lawfirm/shared').SubscriptionSummary>('/saas/billing/change-plan', {
      method: 'POST',
      token,
      body: JSON.stringify({ plan, billingPeriod }),
    }),

  billingPortal: (token: string) =>
    request<{ url: string }>('/saas/billing/portal', { method: 'POST', token }),

  cancelSubscription: (token: string) =>
    request<{ success: boolean }>('/saas/billing/cancel', { method: 'POST', token }),

  inviteUser: (token: string, email: string, role?: string) =>
    request<{ inviteUrl: string; email: string; role: string; expiresAt: string; emailSent?: boolean }>(
      '/saas/invitations',
      { method: 'POST', token, body: JSON.stringify({ email, role }) },
    ),

  listInvitations: (token: string) =>
    request<
      {
        id: string;
        email: string;
        role: string;
        expiresAt: string;
        createdAt: string;
      }[]
    >('/saas/invitations', { token }),

  getTeamMembers: (token: string) =>
    request<
      ({
        id: string;
        email: string;
        firstName: string;
        lastName: string;
        role: string;
        firmRole: string;
        joinedAt: string;
        monthlyBillableTargetHours: number | null;
        defaultHourlyRate: number | null;
      } & LawyerLicense)[]
    >('/saas/members', { token }),

  getMyLicense: (token: string) => request<LawyerLicense>('/users/me/license', { token }),

  updateMyLicense: (token: string, data: Partial<LawyerLicense>) =>
    request<{ success: boolean }>('/users/me/license', { method: 'PATCH', token, body: JSON.stringify(data) }),

  updateMemberLicense: (token: string, userId: string, data: Partial<LawyerLicense>) =>
    request<{ success: boolean }>(`/firm-members/${userId}/license`, { method: 'PATCH', token, body: JSON.stringify(data) }),

  updateMemberWorkSettings: (
    token: string,
    userId: string,
    data: { monthlyBillableTargetHours?: number | null; defaultHourlyRate?: number | null },
  ) =>
    request<{ success: boolean }>(`/firm-members/${userId}/work-settings`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  removeTeamMember: (token: string, userId: string) =>
    request<{ success: boolean }>(`/saas/members/${userId}`, { method: 'DELETE', token }),

  updateMemberRole: (token: string, userId: string, role: string) =>
    request<{ success: boolean }>(`/saas/members/${userId}/role`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ role }),
    }),

  cancelInvitation: (token: string, invitationId: string) =>
    request<{ success: boolean }>(`/saas/invitations/${invitationId}`, {
      method: 'DELETE',
      token,
    }),

  getInvitation: (inviteToken: string) =>
    request<{ email: string; firmName: string; role: string }>(`/saas/invitations/${inviteToken}`),

  acceptInvitation: (data: Record<string, string>) =>
    request<import('@lawfirm/shared').LoginResponse>('/saas/invitations/accept', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getFirmSettings: (token: string) =>
    request<{ ownRefPrefix: string }>('/saas/firm/settings', { token }),

  updateFirmSettings: (token: string, data: { ownRefPrefix?: string }) =>
    request<{ ownRefPrefix: string }>('/saas/firm/settings', {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  getNextOwnRef: (token: string) =>
    request<{ ownRef: string }>('/cases/next-own-ref', { token }),

  getMe: (token: string, options?: { refreshAuth?: boolean }) =>
    request<import('@lawfirm/shared').AuthUser>('/auth/me', { token, ...options }),

  getDashboardStats: (token: string) =>
    request<DashboardStats>('/dashboard/stats', { token }),

  getReportsSummary: (token: string) =>
    request<ReportsSummary>('/reports/summary', { token }),

  getFinanceSummary: (token: string) =>
    request<FinanceSummary>('/finance/summary', { token }),

  getFirmInvoices: (token: string) =>
    request<FirmInvoiceItem[]>('/invoices', { token }),

  markInvoiceSent: (token: string, invoiceId: string, templateId?: string) =>
    request<FirmInvoiceItem>(`/invoices/${invoiceId}/send`, { method: 'PATCH', token, body: JSON.stringify(templateId ? { templateId } : {}) }),

  recordInvoicePayment: (token: string, invoiceId: string, data: RecordInvoicePaymentInput) =>
    request<RecordInvoicePaymentResult>(`/invoices/${invoiceId}/payments`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  getInvoicePayments: (token: string, invoiceId: string) =>
    request<InvoicePaymentItem[]>(`/invoices/${invoiceId}/payments`, { token }),

  clearInvoiceCheque: (token: string, invoiceId: string, paymentId: string, clearedAt: string) =>
    request<{ payment: InvoicePaymentItem; receipt: ReceiptItem; outstanding: number }>(`/invoices/${invoiceId}/payments/${paymentId}/clear`, { method: 'POST', token, body: JSON.stringify({ clearedAt }) }),
  getReceipts: (token: string) => request<ReceiptItem[]>('/receipts', { token }),
  getReceiptPrintData: (token: string, id: string) => request<ReceiptPrintData>(`/receipts/${id}/print`, { token }),
  markReceiptSent: (token: string, id: string) => request<ReceiptItem>(`/receipts/${id}/sent`, { method: 'PATCH', token }),
  reissueReceipt: (token: string, id: string) => request<ReceiptItem>(`/receipts/${id}/reissue`, { method: 'POST', token }),
  voidReceipt: (token: string, id: string, reason: string) => request<ReceiptItem>(`/receipts/${id}/void`, { method: 'POST', token, body: JSON.stringify({ reason }) }),
  getBillingDocumentTemplates: (token: string, docType: 'INVOICE' | 'RECEIPT') => request<DocumentTemplate[]>(`/document-templates?docType=${docType}`, { token }),
  resolveDocumentTemplate: (token: string, docType: 'INVOICE' | 'RECEIPT', customerId?: string, templateId?: string) => request<ResolvedDocumentTemplate>(`/document-templates/resolve?docType=${docType}${customerId ? `&customerId=${encodeURIComponent(customerId)}` : ''}${templateId ? `&templateId=${encodeURIComponent(templateId)}` : ''}`, { token }),
  createBillingDocumentTemplate: (token: string, data: { name: string; docType: 'INVOICE' | 'RECEIPT'; copyFromId?: string }) => request<DocumentTemplate>('/document-templates', { token, method: 'POST', body: JSON.stringify(data) }),
  updateBillingDocumentTemplate: (token: string, id: string, data: { name?: string; layout?: TemplateLayout; isDefault?: boolean }) => request<DocumentTemplate>(`/document-templates/${id}`, { token, method: 'PATCH', body: JSON.stringify(data) }),
  archiveBillingDocumentTemplate: (token: string, id: string) => request<DocumentTemplate>(`/document-templates/${id}/archive`, { token, method: 'POST' }),
  bindBillingDocumentTemplate: (token: string, id: string, data: { invoiceTemplateId?: string | null; receiptTemplateId?: string | null }) => request<ClientItem>(`/clients/${id}/document-templates`, { token, method: 'PUT', body: JSON.stringify(data) }),
  getBillingProfile: (token: string) => request<BillingProfile>('/firm/billing-profile', { token }),
  updateBillingProfile: (token: string, data: Omit<BillingProfile, 'logoKey'>) => request<BillingProfile>('/firm/billing-profile', { method: 'PATCH', token, body: JSON.stringify(data) }),
  uploadBillingLogo: (token: string, file: File) => { const body = new FormData(); body.append('logo', file); return request<{ logoKey: string }>('/firm/billing-profile/logo', { method: 'POST', token, body }); },
  getBillingLogo: (token: string, key: string) => fetchBlob(`/firm/billing-profile/logo?key=${encodeURIComponent(key)}`, { token }),

  getReceivables: (token: string) =>
    request<ReceivablesResult>('/invoices/receivables', { token }),

  /** เงียบ — เรียกทีละใบระหว่างทวงหลายใบพร้อมกัน ให้ toast สรุปรวมทำหน้าที่แจ้งผลแทน */
  remindInvoice: (token: string, invoiceId: string) =>
    request<RemindInvoiceResult>(`/invoices/${invoiceId}/remind`, { method: 'POST', token, silent: true }),

  getCaseProgress: (token: string) => request<CaseProgress[]>('/cases/progress', { token }),

  getCases: (
    token: string,
    params?: {
      status?: string;
      stage?: string;
      search?: string;
      party?: string;
      caseTypeId?: string;
      userId?: string;
      cf?: string;
    },
  ) => {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.stage) query.set('stage', params.stage);
    if (params?.party) query.set('party', params.party);
    if (params?.search) query.set('search', params.search);
    if (params?.caseTypeId) query.set('caseTypeId', params.caseTypeId);
    if (params?.userId) query.set('userId', params.userId);
    if (params?.cf) query.set('cf', params.cf);
    const qs = query.toString();
    return request<CaseListItem[]>(`/cases${qs ? `?${qs}` : ''}`, { token });
  },

  lookupCaseNumber: (token: string, number: string) =>
    request<(Pick<CaseItem, 'id' | 'ownRef' | 'title'> & { courtName: string | null; leadLawyerName: string })[]>(`/cases/lookup-number?number=${encodeURIComponent(number)}`, { token }),

  getCase: (token: string, id: string) =>
    request<CaseDetail>(`/cases/${id}`, { token }),

  getPaperFile: (token: string, caseId: string) =>
    request<PaperFileDetail>(`/cases/${encodeURIComponent(caseId)}/paper-file`, { token }),

  recordPaperFileMovement: (token: string, caseId: string, data: PaperFileActionInput) =>
    request<PaperFileState>(`/cases/${encodeURIComponent(caseId)}/paper-file`, {
      token, method: 'POST', body: JSON.stringify(data),
    }),

  resolvePaperFile: (token: string, folderId: string) =>
    request<{ caseId: string }>(`/paper-files/by-folder/${encodeURIComponent(folderId)}`, { token }),

  getCheckedOutPaperFiles: (token: string, page = 1, pageSize = 20) =>
    request<CheckedOutPaperFiles>(`/paper-files/checked-out?page=${page}&pageSize=${pageSize}`, { token }),

  deleteCase: (token: string, id: string) =>
    request<{ deleted: boolean }>(`/cases/${id}`, { method: 'DELETE', token }),


  createCase: (token: string, data: Record<string, unknown> & { stage?: import('@lawfirm/shared').CaseStage; blackCaseNumberUnknown?: boolean }) =>
    request('/cases', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  updateCase: (token: string, id: string, data: Record<string, unknown>) =>
    request(`/cases/${id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  getCaseCargoClaim: (token: string, id: string) =>
    request<CargoClaimItem | null>(`/cases/${id}/cargo-claim`, { token }),

  enableCaseCargoClaim: (token: string, id: string, data: CargoClaimInput = {}) =>
    request<CargoClaimItem>(`/cases/${id}/cargo-claim`, {
      method: 'POST', token, body: JSON.stringify(data),
    }),

  updateCaseCargoClaim: (token: string, id: string, data: CargoClaimInput) =>
    request<CargoClaimItem>(`/cases/${id}/cargo-claim`, {
      method: 'PATCH', token, body: JSON.stringify(data),
    }),

  updateCaseCargoRequirement: (
    token: string,
    id: string,
    requirementId: string,
    data: Partial<Pick<CargoDocumentRequirementItem, 'required' | 'status' | 'note' | 'documentId'>>,
  ) => request<CargoDocumentRequirementItem>(`/cases/${id}/cargo-claim/requirements/${requirementId}`, {
    method: 'PATCH', token, body: JSON.stringify(data),
  }),

  closeCase: (
    token: string,
    id: string,
    closingSummary: string,
    options: { outcome?: string; acknowledgeOutstanding?: boolean; removeFutureEvents?: boolean } = {},
  ) =>
    request<CaseItem>(`/cases/${id}/close`, {
      method: 'POST',
      token,
      body: JSON.stringify({ closingSummary, ...options }),
    }),

  getCaseOutstanding: (token: string, id: string) =>
    request<CaseOutstandingResult>(`/cases/${id}/outstanding`, { token }),

  archiveCase: (token: string, id: string) =>
    request<CaseItem>(`/cases/${id}/archive`, { method: 'POST', token }),

  /** ค้นชื่อทั่วสำนักงาน — ใช้ทั้ง conflict check และ "คนนี้อยู่คดีไหนบ้าง" */
  conflictSearch: (token: string, terms: string[]) =>
    request<ConflictSearchResult>(
      `/conflict-check/search?${terms.map((t) => `terms=${encodeURIComponent(t)}`).join('&')}`,
      { token },
    ),

  listConflictChecks: (token: string, intakeId?: string, caseId?: string) =>
    request<ConflictCheckRecord[]>(
      `/conflict-check${intakeId ? `?intakeId=${intakeId}` : caseId ? `?caseId=${caseId}` : ''}`,
      { token },
    ),

  recordConflictCheck: (
    token: string,
    data: { terms: string[]; intakeId?: string; caseId?: string; result: string; notes?: string },
  ) =>
    request<ConflictCheckRecord>('/conflict-check', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  updateIntakeStage: (token: string, id: string, stage: string, note?: string) =>
    request<IntakeItem>(`/intake/${id}/stage`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ stage, note }),
    }),

  getCaseDocumentRequests: (token: string, id: string) =>
    request<IntakeDocumentRequestItem[]>(`/cases/${id}/document-requests`, { token }),
  addCaseDocumentRequest: (token: string, id: string, data: { name: string; requestedFrom: string }) =>
    request<IntakeDocumentRequestItem>(`/cases/${id}/document-requests`, { token, method: 'POST', body: JSON.stringify(data) }),
  updateCaseDocumentRequest: (token: string, id: string, requestId: string, status: string) =>
    request<IntakeDocumentRequestItem>(`/cases/${id}/document-requests/${requestId}`, { token, method: 'PATCH', body: JSON.stringify({ status }) }),

  getIntakeDocumentRequests: (token: string, id: string) =>
    request<IntakeDocumentRequestsResult>(`/intake/${id}/document-requests`, { token }),

  addIntakeDocumentRequests: (
    token: string,
    id: string,
    items: Array<{ name: string; required?: boolean; dueDate?: string; note?: string }>,
  ) =>
    request<IntakeDocumentRequestsResult>(`/intake/${id}/document-requests`, {
      method: 'POST',
      token,
      body: JSON.stringify({ items }),
    }),

  updateIntakeDocumentRequest: (
    token: string,
    id: string,
    requestId: string,
    data: { status?: string; note?: string; dueDate?: string; required?: boolean },
  ) =>
    request<IntakeDocumentRequestsResult>(`/intake/${id}/document-requests/${requestId}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  removeIntakeDocumentRequest: (token: string, id: string, requestId: string) =>
    request<IntakeDocumentRequestsResult>(`/intake/${id}/document-requests/${requestId}`, {
      method: 'DELETE',
      token,
    }),

  addIntakeFollowUp: (
    token: string,
    id: string,
    data: { note: string; contacted?: boolean; nextDueAt?: string; nextOwnerId?: string },
  ) =>
    request<IntakeFollowUpItem>(`/intake/${id}/follow-ups`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  listIntakeFollowUps: (token: string, id: string) =>
    request<IntakeFollowUpItem[]>(`/intake/${id}/follow-ups`, { token }),

  markIntakeNoResponse: (token: string, id: string, note?: string) =>
    request<IntakeItem>(`/intake/${id}/no-response`, {
      method: 'POST',
      token,
      body: JSON.stringify({ note }),
    }),

  updateDocumentMetadata: (
    token: string,
    caseId: string,
    documentId: string,
    data: { category?: string; documentDate?: string; tags?: string[] },
  ) =>
    request<DocumentItem>(`/cases/${caseId}/documents/${documentId}/metadata`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  reopenCase: (token: string, id: string) =>
    request<CaseItem>(`/cases/${id}/reopen`, {
      method: 'POST',
      token,
    }),

  getLawyers: (token: string) => request<UserItem[]>('/users/lawyers', { token }),
  getMembers: (token: string) => request<{ id: string; firstName: string; lastName: string }[]>('/users/members', { token }),

  getCalendarFeed: (token: string) => request<CalendarFeedStatus>('/calendar/feed', { token }),
  rotateCalendarFeed: (token: string, scope: CalendarFeedScope) =>
    request<{ url: string; scope: CalendarFeedScope }>('/calendar/feed', {
      method: 'POST', token, silent: true, body: JSON.stringify({ scope }),
    }),
  revokeCalendarFeed: (token: string) =>
    request<void>('/calendar/feed', { method: 'DELETE', token, silent: true }),

  getAvailability: (token: string, data: { userIds: string[]; date: string; excludeEventId?: string }) =>
    request<AvailabilityResult>('/calendar/availability', { token, method: 'POST', body: JSON.stringify(data) }),

  getDailyWorkboard: (token: string, date: string) =>
    request<import('@lawfirm/shared').DailyWorkboard>(`/operations/daily?date=${encodeURIComponent(date)}`, { token }),
  createDailyTask: (token: string, data: Record<string, unknown>) =>
    request<TaskItem>('/operations/tasks', { token, method: 'POST', body: JSON.stringify(data) }),
  getTeamRadar: (token: string, date: string) =>
    request<import('@lawfirm/shared').TeamRadar>(`/operations/radar?date=${encodeURIComponent(date)}`, { token }),
  getPersonWorkload: (token: string, userId: string, from?: string) =>
    request<import('@lawfirm/shared').PersonWorkload>(`/operations/people/${userId}${from ? `?from=${from}` : ''}`, { token }),
  followUpTask: (token: string, id: string) =>
    request<{ followedUpAt: string; alreadySent: boolean }>(`/operations/tasks/${id}/follow-up`, { token, method: 'POST' }),
  assignDailyTask: (token: string, id: string, data: { assigneeId: string; placeFirst: boolean; size?: import('@lawfirm/shared').TaskSize }) =>
    request<TaskItem>(`/operations/tasks/${id}/assign`, { token, method: 'PATCH', body: JSON.stringify(data) }),
  setTaskSize: (token: string, id: string, size: import('@lawfirm/shared').TaskSize) =>
    request<{ id: string; size: import('@lawfirm/shared').TaskSize }>(`/operations/tasks/${id}/size`, { token, method: 'PATCH', body: JSON.stringify({ size }) }),
  moveDailyTask: (token: string, id: string, direction: 'UP' | 'DOWN') =>
    request(`/operations/tasks/${id}/order`, { token, method: 'PATCH', body: JSON.stringify({ direction }) }),
  setMemberWorkTypes: (token: string, id: string, workTypes: import('@lawfirm/shared').TaskWorkType[]) =>
    request(`/operations/members/${id}/work-types`, { token, method: 'PATCH', body: JSON.stringify({ workTypes }) }),
  acknowledgeTask: (token: string, id: string) =>
    request<TaskItem>(`/tasks/${id}/acknowledge`, { token, method: 'POST' }),
  confirmTaskPlan: (token: string, id: string, date: string) =>
    request<TaskItem>(`/tasks/${id}/confirm-plan`, { token, method: 'POST', body: JSON.stringify({ date }) }),
  dailyTaskUpdate: (token: string, id: string, data: import('@lawfirm/shared').DailyTaskUpdateInput) =>
    request<TaskCommentItem>(`/tasks/${id}/daily-update`, { token, method: 'POST', body: JSON.stringify(data) }),

  getWorkloadSummary: (token: string, nearDeadlineDays = 7) =>
    request<WorkloadSummary[]>(`/operations/workload?nearDeadlineDays=${nearDeadlineDays}`, { token }),

  getWorkloadDetail: (token: string, userId: string, nearDeadlineDays = 7) =>
    request<WorkloadDetail>(`/operations/workload/${userId}?nearDeadlineDays=${nearDeadlineDays}`, { token }),

  getPairing: (token: string) => request<PairingEntry[]>('/operations/pairing', { token }),

  getOnHoldTasks: (token: string) =>
    request<OnHoldTaskEntry[]>('/operations/onhold', { token }),

  searchDocuments: (token: string, q?: string, category?: string) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (category) params.set('category', category);
    return request<Array<DocumentItem & { case: { id: string; title: string; ownRef: string } | null }>>(
      `/documents/search?${params.toString()}`,
      { token },
    );
  },

  searchDocumentContent: (token: string, q: string) =>
    request<Array<{
      documentId: string;
      filename: string;
      pageStart: number | null;
      pageEnd: number | null;
      snippet: string;
      score: number;
      caseId: string;
      caseTitle: string;
      caseOwnRef: string;
    }>>(`/documents/search-content?q=${encodeURIComponent(q)}`, { token }),

  getCaseHealth: (token: string) =>
    request<CaseHealth>('/operations/case-health', { token }),

  getSlaConfig: (token: string) => request<SlaConfig>('/operations/sla', { token }),

  updateSlaConfig: (token: string, config: Partial<SlaConfig>) =>
    request<SlaConfig>('/operations/sla', { method: 'PATCH', token, body: JSON.stringify(config) }),

  getTeamPerformance: (token: string, days = 30) =>
    request<TeamPerformanceRow[]>(`/operations/performance?days=${days}`, { token }),

  getWorkflowMetrics: (token: string, days = 30) =>
    request<WorkflowMetrics>(`/operations/workflow-metrics?days=${days}`, { token }),

  getOwnerKpis: (token: string, month?: string) =>
    request<OwnerKpis>(`/operations/owner-kpis${month ? `?month=${month}` : ''}`, { token }),

  getFirmMetrics: (token: string, period: FirmMetricsPeriod) =>
    request<FirmMetrics>(`/reports/firm-metrics?period=${period}`, { token }),

  listSops: (token: string, q?: string) =>
    request<SopItem[]>(`/sops${q ? `?q=${encodeURIComponent(q)}` : ''}`, { token }),

  createSop: (token: string, data: { title: string; content: string; category?: string }) =>
    request<SopItem>('/sops', { method: 'POST', token, body: JSON.stringify(data) }),

  updateSop: (token: string, id: string, data: Partial<{ title: string; content: string; category: string }>) =>
    request<SopItem>(`/sops/${id}`, { method: 'PATCH', token, body: JSON.stringify(data) }),

  deleteSop: (token: string, id: string) =>
    request<{ deleted: boolean }>(`/sops/${id}`, { method: 'DELETE', token }),

  getRequiredDocuments: (token: string, caseId: string) =>
    request<RequiredDocumentsResult>(`/cases/${caseId}/documents/required`, { token }),

  setDocumentConfirmed: (token: string, caseId: string, category: string, confirmed: boolean) =>
    request<RequiredDocumentsResult>(`/cases/${caseId}/documents/required`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ category, confirmed }),
    }),

  updateDocumentCategory: (token: string, caseId: string, documentId: string, category: string | null) =>
    request<{ id: string }>(`/cases/${caseId}/documents/${documentId}/metadata`, {
      method: 'PATCH',
      token,
      // ล้างหมวด = กลับไปเป็น OTHER เพราะคอลัมน์เป็น enum ไม่ใช่ nullable text
      body: JSON.stringify({ category: category ?? 'OTHER' }),
    }),

  getIntakeChecklist: (token: string, intakeId: string) =>
    request<Array<{ label: string; documentId: string | null; confirmedAt: string | null }>>(
      `/intake/${intakeId}/checklist`,
      { token },
    ),

  setIntakeChecklistItem: (token: string, intakeId: string, label: string, documentId: string | null, requestId?: string) =>
    request<{ label: string; documentId: string | null }>(`/intake/${intakeId}/checklist`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ label, documentId, requestId }),
    }),

  startTaskOnHold: (
    token: string,
    caseId: string,
    taskId: string,
    data: { reason: string; category?: string; followerUserId?: string; nextFollowUpAt?: string },
  ) =>
    request<{ id: string }>(`/cases/${caseId}/tasks/${taskId}/hold`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  resumeTaskFromOnHold: (token: string, caseId: string, taskId: string) =>
    request<{ id: string }>(`/cases/${caseId}/tasks/${taskId}/hold/resume`, {
      method: 'POST',
      token,
    }),

  updateCaseAssignments: (token: string, caseId: string, buddyIds: string[]) =>
    request<CaseDetail>(`/cases/${caseId}/assignments`, {
      method: 'PUT',
      token,
      body: JSON.stringify({ buddyIds }),
    }),

  getUsers: (token: string) => request<UserItem[]>('/users', { token }),

  createUser: (token: string, data: Record<string, unknown>) =>
    request('/users', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  getTasks: (token: string, caseId: string) =>
    request<TaskItem[]>(`/cases/${caseId}/tasks`, { token }),

  // Playbook step ที่ผูกกับขั้นตอนคดี — เสนองานให้สร้างตอนย้ายขั้น
  getStageTaskProposals: (token: string, caseId: string, stage: string) =>
    request<StageTaskProposal[]>(`/practice-setup/cases/${caseId}/stage-tasks?stage=${stage}`, { token }),
  createStageTasks: (token: string, caseId: string, stage: string, tasks: StageTaskDraft[]) =>
    request<{ created: number; taskIds: string[] }>(`/practice-setup/cases/${caseId}/stage-tasks`, {
      method: 'POST',
      token,
      body: JSON.stringify({ stage, tasks }),
    }),
  dismissStageTasks: (token: string, caseId: string, stage: string) =>
    request<{ dismissed: true }>(`/practice-setup/cases/${caseId}/stage-tasks/dismiss`, {
      method: 'POST',
      token,
      body: JSON.stringify({ stage }),
    }),

  // งาน/checklist ของเรื่องรับเข้า — เปิดคดีแล้วงานถูกย้ายไปเป็นงานคดีอัตโนมัติ
  getIntakeTasks: (token: string, intakeId: string) =>
    request<TaskItem[]>(`/intake/${intakeId}/tasks`, { token }),
  createIntakeTask: (token: string, intakeId: string, data: Record<string, unknown>) =>
    request(`/intake/${intakeId}/tasks`, { method: 'POST', token, body: JSON.stringify(data) }),
  updateIntakeTask: (token: string, intakeId: string, taskId: string, data: Record<string, unknown>) =>
    request(`/intake/${intakeId}/tasks/${taskId}`, { method: 'PATCH', token, body: JSON.stringify(data) }),
  deleteIntakeTask: (token: string, intakeId: string, taskId: string) =>
    request(`/intake/${intakeId}/tasks/${taskId}`, { method: 'DELETE', token }),

  getTaskInbox: (token: string) => request<Array<TaskItem & { assigneeId: string | null }>>('/dashboard/tasks', { token }),
  getMyTodos: (token: string, view: 'all' | 'review' = 'all') =>
    request<TaskItem[]>(view === 'all' ? '/todos' : `/todos?view=${view}`, { token }),

  getActionQueue: (token: string) => request<import('@/components/agenda/ActionCenter').ActionQueue>('/agenda/actions', { token }),

  getMyDay: (token: string) => request<MyDayResponse>('/agenda/my-day', { token }),

  getMyPreferences: (token: string) =>
    request<NotificationPreferences>('/users/me/preferences', { token }),

  updateMyPreferences: (token: string, data: { dailyDigestEnabled?: boolean; emailSignature?: string }) =>
    request<NotificationPreferences>('/users/me/preferences', {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  getDeadlineRules: (token: string) =>
    request<DeadlineRuleItem[]>('/deadline-rules', { token }),

  createDeadlineRule: (token: string, data: Record<string, unknown>) =>
    request<DeadlineRuleItem>('/deadline-rules', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  updateDeadlineRule: (token: string, id: string, data: Record<string, unknown>) =>
    request<{ updated: boolean }>(`/deadline-rules/${id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  deleteDeadlineRule: (token: string, id: string) =>
    request<{ deleted: boolean }>(`/deadline-rules/${id}`, { method: 'DELETE', token }),

  getPlatformOverview: (token: string) => request<PlatformOverview>('/platform/overview', { token }),
  getPlatformReferrals: (token: string, status?: ReferralStatus) =>
    request<ReferralReviewRow[]>(`/platform/referrals${status ? `?status=${status}` : ''}`, { token }),
  reviewReferral: (token: string, id: string, action: 'approve' | 'reject' | 'recheck') =>
    request<{ id: string; status?: 'APPROVED' | 'REJECTED' }>(`/platform/referrals/${encodeURIComponent(id)}/${action}`, {
      method: 'POST', token, silent: true,
    }),

  getPlatformFirms: (token: string, q?: string) =>
    request<PlatformFirm[]>(`/platform/firms${q ? `?q=${encodeURIComponent(q)}` : ''}`, { token }),

  getPlatformFirmMembers: (token: string, firmId: string) =>
    request<PlatformFirmMember[]>(`/platform/firms/${firmId}/members`, { token }),

  updatePlatformFirm: (token: string, firmId: string, data: PlatformFirmUpdate) =>
    request<unknown>(`/platform/firms/${firmId}`, { method: 'PATCH', token, body: JSON.stringify(data) }),

  getPlatformFirmDeletionPreview: (token: string, firmId: string) =>
    request<PlatformFirmDeletionPreview>(`/platform/firms/${firmId}/deletion-preview`, { token }),

  deletePlatformFirm: (token: string, firmId: string, confirmSlug: string) =>
    request<PlatformFirmDeletionResult>(`/platform/firms/${firmId}`, {
      method: 'DELETE', token, silent: true, body: JSON.stringify({ confirmSlug }),
    }),

  getPlatformUserDeletionPreview: (token: string, userId: string) =>
    request<PlatformUserDeletionPreview>(`/platform/users/${userId}/deletion-preview`, { token }),

  deletePlatformUser: (token: string, userId: string, confirmEmail: string) =>
    request<PlatformUserDeletionResult>(`/platform/users/${userId}`, {
      method: 'DELETE', token, silent: true, body: JSON.stringify({ confirmEmail }),
    }),

  getPublicHolidays: (token: string, year?: number) =>
    request<PublicHolidayItem[]>(`/public-holidays${year ? `?year=${year}` : ''}`, { token }),

  addPublicHoliday: (token: string, data: { date: string; name: string }) =>
    request<{ created: number }>('/public-holidays', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  replacePublicHolidayYear: (
    token: string,
    data: { year: number; holidays: Array<{ date: string; name: string }> },
  ) =>
    request<{ replaced: number }>('/public-holidays', {
      method: 'PUT',
      token,
      body: JSON.stringify(data),
    }),

  recordFiling: (token: string, caseId: string, data: { filedAt: string; blackCaseNumber?: string }) =>
    request<ProceedingActionResult>(`/cases/${caseId}/proceedings/filing`, { method: 'POST', token, body: JSON.stringify(data) }),

  recordService: (token: string, caseId: string, data: { servedAt: string; method: `${ServiceMethod}` }) =>
    request<ProceedingActionResult>(`/cases/${caseId}/proceedings/service`, { method: 'POST', token, body: JSON.stringify(data) }),

  getEnforcement: (token: string, caseId: string) =>
    request<EnforcementView>(`/cases/${caseId}/enforcement`, { token }),

  updateEnforcement: (token: string, caseId: string, data: UpdateEnforcementInput) =>
    request<EnforcementView>(`/cases/${caseId}/enforcement`, { method: 'PATCH', token, body: JSON.stringify(data) }),

  createEnforcementAsset: (token: string, caseId: string, data: CreateEnforcementAssetInput) =>
    request<EnforcementView>(`/cases/${caseId}/enforcement/assets`, { method: 'POST', token, body: JSON.stringify(data) }),

  updateEnforcementAsset: (token: string, caseId: string, id: string, data: Partial<CreateEnforcementAssetInput>) =>
    request<EnforcementView>(`/cases/${caseId}/enforcement/assets/${id}`, { method: 'PATCH', token, body: JSON.stringify(data) }),

  deleteEnforcementAsset: (token: string, caseId: string, id: string) =>
    request<EnforcementView>(`/cases/${caseId}/enforcement/assets/${id}`, { method: 'DELETE', token }),

  createEnforcementRecovery: (token: string, caseId: string, data: CreateEnforcementRecoveryInput) =>
    request<EnforcementView>(`/cases/${caseId}/enforcement/recoveries`, { method: 'POST', token, body: JSON.stringify(data) }),

  voidEnforcementRecovery: (token: string, caseId: string, id: string, reason: string) =>
    request<EnforcementView>(`/cases/${caseId}/enforcement/recoveries/${id}/void`, { method: 'POST', token, body: JSON.stringify({ reason }) }),

  getCourtFollowUps: (token: string, caseId: string) =>
    request<CourtFollowUpItem[]>(`/cases/${caseId}/follow-ups`, { token }),

  recordCourtFollowUp: (token: string, caseId: string, kind: CourtFollowUpItem['kind'], data: { result: string; done: boolean; retryInDays?: number }) =>
    request<CourtFollowUpItem>(`/cases/${caseId}/follow-ups/${kind}/result`, { method: 'POST', token, body: JSON.stringify(data) }),

  getAnswerDeadline: (token: string, caseId: string) =>
    request<AnswerDeadlineItem>(`/cases/${caseId}/answer-deadline`, { token }),

  setAnswerDeadline: (token: string, caseId: string, data: { answerDueAt: string }) =>
    request<AnswerDeadlineItem>(`/cases/${caseId}/answer-deadline`, { method: 'PUT', token, body: JSON.stringify(data) }),

  createAnswerExtension: (token: string, caseId: string, data: { filedAt: string; requestedUntil: string }) =>
    request<AnswerDeadlineItem>(`/cases/${caseId}/answer-extensions`, { method: 'POST', token, body: JSON.stringify(data) }),

  updateAnswerExtension: (token: string, caseId: string, extId: string, data: Pick<AnswerExtensionItem, 'status'> & { grantedUntil?: string }) =>
    request<AnswerDeadlineItem>(`/cases/${caseId}/answer-extensions/${extId}`, { method: 'PATCH', token, body: JSON.stringify(data) }),

  recordJudgment: (
    token: string,
    caseId: string,
    data: { courtLevel: string; judgmentAt: string; outcome: string; amount?: number; redCaseNumber?: string; note?: string },
  ) =>
    request<ProceedingActionResult>(`/cases/${caseId}/proceedings/judgment`, { method: 'POST', token, body: JSON.stringify(data) }),

  recordAppealServed: (token: string, caseId: string, data: { servedAt: string }) =>
    request<ProceedingActionResult>(`/cases/${caseId}/proceedings/appeal-served`, { method: 'POST', token, body: JSON.stringify(data) }),

  updateProceeding: (
    token: string,
    caseId: string,
    courtLevel: string,
    data: { courtName?: string; blackCaseNumber?: string; redCaseNumber?: string },
  ) =>
    request<CaseProceedingItem>(`/cases/${caseId}/proceedings/${courtLevel}`, { method: 'PATCH', token, body: JSON.stringify(data) }),

  applyDeadlineTrigger: (
    token: string,
    caseId: string,
    data: { trigger: DeadlineTriggerValue; triggerDate: string },
  ) =>
    request<{ created: number }>(`/cases/${caseId}/deadlines/apply`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  deletePublicHoliday: (token: string, id: string) =>
    request<{ deleted: boolean }>(`/public-holidays/${id}`, { method: 'DELETE', token }),

  createTodo: (token: string, data: Record<string, unknown>) =>
    request<TaskItem>('/todos', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  updateTodo: (token: string, taskId: string, data: Record<string, unknown>) =>
    request<TaskItem>(`/todos/${taskId}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  handoffTodo: (
    token: string,
    taskId: string,
    data: { reviewerId: string; note: string; stageDueDate?: string },
  ) =>
    request<TaskItem>(`/todos/${taskId}/handoff`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  acceptTodo: (token: string, taskId: string) =>
    request<TaskItem>(`/todos/${taskId}/accept`, {
      method: 'POST',
      token,
    }),

  rejectTodo: (token: string, taskId: string, data: { reason: string }) =>
    request<TaskItem>(`/todos/${taskId}/reject`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  createTask: (token: string, caseId: string, data: Record<string, unknown>) =>
    request<TaskItem>(`/cases/${caseId}/tasks`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  updateTask: (
    token: string,
    caseId: string,
    taskId: string,
    data: Record<string, unknown>,
  ) =>
    request(`/cases/${caseId}/tasks/${taskId}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  handoffTask: (
    token: string,
    caseId: string,
    taskId: string,
    data: { note: string; stageDueDate?: string },
  ) =>
    request<TaskItem>(`/cases/${caseId}/tasks/${taskId}/handoff`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  acceptTask: (token: string, caseId: string, taskId: string) =>
    request<TaskItem>(`/cases/${caseId}/tasks/${taskId}/accept`, {
      method: 'POST',
      token,
    }),

  rejectTask: (token: string, caseId: string, taskId: string, data: { reason: string }) =>
    request<TaskItem>(`/cases/${caseId}/tasks/${taskId}/reject`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  reassignTask: (
    token: string,
    caseId: string,
    taskId: string,
    data: { assigneeId: string; stageDueDate?: string },
  ) =>
    request<TaskItem>(`/cases/${caseId}/tasks/${taskId}/reassign`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  getCourtDay: (token: string, id: string) =>
    request<import('./court-day').CourtDayResponse>(`/calendar/events/${id}/court-day`, { token }),
  saveCourtDay: (token: string, id: string, version: number, state: import('./court-day').CourtDayState) =>
    request<import('./court-day').CourtDayWorkspace>(`/calendar/events/${id}/court-day`, { token, method: 'PATCH', body: JSON.stringify({ version, state }) }),
  completeCourtDay: (token: string, id: string, version: number, eventUpdatedAt: string) =>
    request<import('./court-day').CourtDayWorkspace>(`/calendar/events/${id}/court-day/complete`, { token, method: 'POST', body: JSON.stringify({ version, eventUpdatedAt }) }),

  getCalendarEvents: (
    token: string,
    params?: { from?: string; to?: string },
  ) => {
    const query = new URLSearchParams();
    if (params?.from) query.set('from', params.from);
    if (params?.to) query.set('to', params.to);
    const qs = query.toString();
    return request<CalendarEventItem[]>(`/calendar/events${qs ? `?${qs}` : ''}`, { token });
  },

  getLeaves: (token: string, from: string, to: string) =>
    request<LeaveItem[]>(`/leaves?${new URLSearchParams({ from, to })}`, { token }),
  createLeave: (token: string, data: { type: 'SICK' | 'PERSONAL' | 'VACATION'; startDate: string; endDate: string; period?: 'MORNING' | 'AFTERNOON' | null }) =>
    request<LeaveItem>('/leaves', { token, method: 'POST', body: JSON.stringify(data) }),
  decideLeave: (token: string, id: string, decision: 'APPROVED' | 'REJECTED') =>
    request<LeaveItem>(`/leaves/${id}/decision`, { token, method: 'PATCH', body: JSON.stringify({ decision }) }),
  cancelLeave: (token: string, id: string) =>
    request(`/leaves/${id}`, { token, method: 'DELETE' }),

  getEventResponsibility: (token: string, id: string) => request<import('@/components/calendar/EventResponsibility').Responsibility>(`/calendar/events/${id}/responsibility`, { token }),
  acknowledgeEvent: (token: string, id: string, eventUpdatedAt: string, complete = false) => request(`/calendar/events/${id}/${complete ? 'complete-work' : 'acknowledge'}`, { token, method: 'POST', body: JSON.stringify({ eventUpdatedAt }) }),
  previewEventReschedule: (token: string, id: string, startAt: string) => request<import('@/components/calendar/EventResponsibility').ReschedulePreview>(`/calendar/events/${id}/reschedule-preview`, { token, method: 'POST', body: JSON.stringify({ startAt }) }),
  rescheduleEvent: (token: string, id: string, data: { startAt: string; fingerprint: string; reason: string }) => request(`/calendar/events/${id}/reschedule`, { token, method: 'POST', body: JSON.stringify(data) }),
  getOutlookChanges: (token: string, id: string) => request<OutlookChanges>(`/calendar/events/${id}/outlook-changes`, { token }),
  applyOutlookChange: (token: string, id: string, changeId: string, data: { fingerprint: string; reason: string }) => request<{ ok: true }>(`/calendar/events/${id}/outlook-changes/${changeId}/apply`, { token, method: 'POST', body: JSON.stringify(data) }),
  keepOutlookChange: (token: string, id: string, changeId: string) => request<{ ok: true }>(`/calendar/events/${id}/outlook-changes/${changeId}/keep`, { token, method: 'POST' }),
  restoreOutlookCopy: (token: string, id: string) => request<{ ok: true }>(`/calendar/events/${id}/outlook-copies/restore`, { token, method: 'POST' }),
  getCalendarEvent: (token: string, id: string) =>
    request<CalendarEventItem>(`/calendar/events/${id}`, { token }),

  createCalendarEvent: (token: string, data: Record<string, unknown>) =>
    request<CalendarEventItem>('/calendar/events', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  updateCalendarEvent: (token: string, id: string, data: Record<string, unknown>) =>
    request<CalendarEventItem>(`/calendar/events/${id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  deleteCalendarEvent: (token: string, id: string) =>
    request(`/calendar/events/${id}`, { method: 'DELETE', token }),

  getCaseTypes: (token: string, activeOnly = true) =>
    request<CaseTypeItem[]>(`/case-types?activeOnly=${activeOnly}`, { token }),

  getClients: (token: string, search?: string) => {
    const qs = search ? `?search=${encodeURIComponent(search)}` : '';
    return request<ClientItem[]>(`/clients${qs}`, { token });
  },

  getClient: (token: string, id: string) =>
    request<ClientItem>(`/clients/${id}`, { token }),

  getClient360: (token: string, id: string) =>
    request<Client360Overview>(`/clients/${id}/overview`, { token }),

  logClientContact: (token: string, id: string, data: LogClientContactPayload) =>
    request<{ activityId: string; taskId: string | null }>(`/clients/${id}/contact-logs`, {
      method: 'POST', token, body: JSON.stringify(data),
    }),

  previewClientAnnualReport: (
    token: string,
    clientId: string,
    data: { year: number; audience: 'REPRESENTED' | 'PAYER'; caseIds?: string[] },
  ) => request<{ snapshot: AnnualReportSnapshot; fingerprint: string }>(
    `/clients/${clientId}/annual-reports/preview`,
    { method: 'POST', token, body: JSON.stringify(data), silent: true },
  ),

  publishClientAnnualReport: (
    token: string,
    clientId: string,
    data: {
      year: number; audience: 'REPRESENTED' | 'PAYER'; caseIds: string[];
      contactIds: string[]; fingerprint: string;
    },
  ) => request<AnnualReportListItem>(`/clients/${clientId}/annual-reports`, {
    method: 'POST', token, body: JSON.stringify(data),
  }),

  listClientAnnualReports: (token: string, clientId: string) =>
    request<AnnualReportListItem[]>(`/clients/${clientId}/annual-reports`, { token }),

  revokeClientAnnualReport: (token: string, clientId: string, reportId: string) =>
    request<{ revoked: true }>(`/clients/${clientId}/annual-reports/${reportId}/revoke`, {
      method: 'POST', token,
    }),

  createClient: (token: string, data: Record<string, unknown>) =>
    request<ClientItem>('/clients', { method: 'POST', token, body: JSON.stringify(data) }),

  updateClient: (token: string, id: string, data: Record<string, unknown>) =>
    request<ClientItem>(`/clients/${id}`, { method: 'PATCH', token, body: JSON.stringify(data) }),

  /** Adds one contact; unlike updateClient it never rewrites or deletes the others. */
  addClientContact: (token: string, clientId: string, contact: Omit<ClientContactItem, 'id'>) =>
    request<{ client: ClientItem; contact: ClientContactItem }>(`/clients/${clientId}/contacts`, {
      method: 'POST',
      token,
      body: JSON.stringify(contact),
    }),

  deleteClient: (token: string, id: string) =>
    request<{ deleted: boolean }>(`/clients/${id}`, { method: 'DELETE', token }),

  getContactLineStatus: (token: string, contactId: string) =>
    request<{ connected: boolean; connectedAt: string | null }>(
      `/clients/contacts/${contactId}/line-status`,
      { token },
    ),

  sendPortalInvite: (token: string, clientContactId: string) =>
    request<{
      id: string;
      expiresAt: string;
      inviteUrl: string;
      emailSent: boolean;
      lineSent: boolean;
    }>('/client-portal/invites', {
      method: 'POST',
      token,
      body: JSON.stringify({ clientContactId }),
    }),

  getCourts: (token: string, activeOnly = true) =>
    request<CourtItem[]>(`/courts?activeOnly=${activeOnly}`, { token }),

  getAuditLogs: (token: string, params?: { action?: string; cursor?: string; limit?: number }) => {
    const query = new URLSearchParams();
    if (params?.action) query.set('action', params.action);
    if (params?.cursor) query.set('cursor', params.cursor);
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return request<AuditLogResult>(`/admin/audit-logs${qs ? `?${qs}` : ''}`, { token });
  },

  createCourt: (token: string, data: Record<string, unknown>) =>
    request<CourtItem>('/courts', { method: 'POST', token, body: JSON.stringify(data) }),

  updateCourt: (token: string, id: string, data: Record<string, unknown>) =>
    request<CourtItem>(`/courts/${id}`, { method: 'PATCH', token, body: JSON.stringify(data) }),

  getCaseActivities: (token: string, caseId: string) =>
    request<CaseActivityItem[]>(`/cases/${caseId}/activities`, { token }),

  createCaseActivity: (token: string, caseId: string, data: Record<string, unknown>) =>
    request<CaseActivityItem>(`/cases/${caseId}/activities`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  getCaseMessages: (token: string, caseId: string) =>
    request<CaseMessageEntry[]>(`/cases/${caseId}/messages`, { token }),

  sendCaseMessage: (token: string, caseId: string, body: string, file?: File) => {
    if (file) {
      const form = new FormData();
      form.append('body', body);
      form.append('file', file);
      // ปล่อยให้ browser ใส่ Content-Type เองพร้อม boundary
      return request<CaseMessageEntry>(`/cases/${caseId}/messages`, {
        method: 'POST',
        token,
        body: form,
      });
    }
    return request<CaseMessageEntry>(`/cases/${caseId}/messages`, {
      method: 'POST',
      token,
      body: JSON.stringify({ body }),
    });
  },

  getInsuranceClaim: (token: string, caseId: string) =>
    request<InsuranceClaimItem>(`/cases/${caseId}/insurance-claim`, { token }),

  createInsuranceClaim: (token: string, caseId: string, data: InsuranceClaimFields) =>
    request<InsuranceClaimItem>(`/cases/${caseId}/insurance-claim`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  updateInsuranceClaim: (token: string, caseId: string, data: Partial<InsuranceClaimFields> & {
    denialReason?: string; demandLetterSentAt?: string; demandLetterDeadline?: string;
    oicComplaintNumber?: string; oicComplaintDate?: string; oicOutcome?: string;
  }) =>
    request<InsuranceClaimItem>(`/cases/${caseId}/insurance-claim`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  advanceInsuranceClaimStage: (token: string, caseId: string, stage: string) =>
    request<InsuranceClaimItem>(`/cases/${caseId}/insurance-claim/advance-stage`, {
      method: 'POST',
      token,
      body: JSON.stringify({ stage }),
    }),

  createCaseType: (token: string, data: Record<string, unknown>, silent = false) =>
    request<CaseTypeItem>('/case-types', { method: 'POST', token, body: JSON.stringify(data), silent }),

  updateCaseType: (token: string, id: string, data: Record<string, unknown>, silent = false) =>
    request(`/case-types/${id}`, { method: 'PATCH', token, body: JSON.stringify(data), silent }),

  deleteCaseType: (token: string, id: string) =>
    request<{ deleted: boolean }>(`/case-types/${id}`, { method: 'DELETE', token }),

  getExpenses: (token: string, params?: { status?: string; userId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.userId) qs.set('userId', params.userId);
    const query = qs.toString();
    return request<ExpenseItem[]>(`/expenses${query ? `?${query}` : ''}`, { token });
  },

  createExpense: (token: string, caseId: string, data: CreateExpenseInput) =>
    request(`/cases/${caseId}/billing/expenses`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  getCaseExpenses: (token: string, caseId: string) =>
    request<ExpenseItem[]>(`/cases/${caseId}/billing/expenses`, { token }),

  updateExpenseStatus: (token: string, expenseId: string, status: string) =>
    request(`/expenses/${expenseId}/status`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ status }),
    }),

  submitExpenses: (token: string, expenseIds: string[]) =>
    request<ExpenseClaimSummary>('/expenses/submit', {
      method: 'POST',
      token,
      body: JSON.stringify({ expenseIds }),
    }),

  getExpenseClaims: (token: string, params?: { status?: string; userId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.userId) qs.set('userId', params.userId);
    const query = qs.toString();
    return request<ExpenseClaimSummary[]>(`/expense-claims${query ? `?${query}` : ''}`, { token });
  },

  getExpenseClaim: (token: string, claimId: string) =>
    request<ExpenseClaimSummary>(`/expense-claims/${claimId}`, { token }),

  updateExpenseClaimStatus: (token: string, claimId: string, status: string) =>
    request<ExpenseClaimSummary>(`/expense-claims/${claimId}/status`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ status }),
    }),

  getDocuments: (
    token: string,
    caseId: string,
    filters: { category?: string; tag?: string; search?: string } = {},
  ) => {
    const qs = new URLSearchParams(
      Object.entries(filters).filter(([, v]) => !!v) as [string, string][],
    ).toString();
    return request<DocumentItem[]>(`/cases/${caseId}/documents${qs ? `?${qs}` : ''}`, { token });
  },

  getDocumentCategoryCounts: (token: string, caseId: string) =>
    request<Array<{ category: string; count: number }>>(
      `/cases/${caseId}/documents/category-counts`,
      { token },
    ),

  getTimeEntries: (token: string, caseId: string) =>
    request<TimeEntryItem[]>(`/cases/${caseId}/billing/time-entries`, { token }),

  createTimeEntry: (token: string, caseId: string, body: TimeEntryInput) =>
    request<TimeEntryItem>(`/cases/${caseId}/billing/time-entries`, {
      method: 'POST',
      token,
      body: JSON.stringify(body),
    }),

  updateTimeEntry: (token: string, caseId: string, entryId: string, body: Partial<Omit<TimeEntryInput, 'billable'>>) =>
    request<{ id: string }>(`/cases/${caseId}/billing/time-entries/${entryId}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(body),
    }),

  deleteTimeEntry: (token: string, caseId: string, entryId: string) =>
    request<{ id: string }>(`/cases/${caseId}/billing/time-entries/${entryId}`, { method: 'DELETE', token }),

  getDefaultTimeRate: (token: string) => request<{ rate: number }>('/time-entries/default-rate', { token }),

  getTimeSuggestions: (token: string, date: string) =>
    request<TimeSuggestion[]>(`/time-entries/suggestions?date=${date}`, { token }),

  confirmTimeEntries: (token: string, entries: ConfirmTimeEntryInput[]) =>
    request<{ created: number }>('/time-entries/confirm', {
      method: 'POST',
      token,
      body: JSON.stringify({ entries }),
    }),

  getFirmTimesheet: (token: string, params: { from: string; to: string; userId?: string }) => {
    const qs = new URLSearchParams({ from: params.from, to: params.to });
    if (params.userId) qs.set('userId', params.userId);
    return request<FirmTimesheetResponse>(`/time-entries?${qs.toString()}`, { token });
  },

  getClientMoney: (token: string, caseId: string) =>
    request<ClientMoneyView>(`/cases/${encodeURIComponent(caseId)}/client-money`, { token }),

  createClientMoneyEntry: (token: string, caseId: string, input: CreateClientMoneyEntryInput) =>
    request<ClientMoneyView>(`/cases/${encodeURIComponent(caseId)}/client-money`, {
      token, method: 'POST', body: JSON.stringify(input),
    }),

  voidClientMoneyEntry: (token: string, caseId: string, entryId: string, reason: string) =>
    request<ClientMoneyView>(`/cases/${encodeURIComponent(caseId)}/client-money/${encodeURIComponent(entryId)}/void`, {
      token, method: 'POST', body: JSON.stringify({ reason }),
    }),

  getClientMoneySummary: (token: string) =>
    request<ClientMoneySummary>('/billing/client-money/summary', { token }),

  getInvoices: (token: string, caseId: string) =>
    request<InvoiceItem[]>(`/cases/${caseId}/billing/invoices`, { token }),

  writeOffTimeEntry: (caseId: string, entryId: string, reason: string, token: string) =>
    request<{ id: string }>(`/cases/${caseId}/billing/time-entries/${entryId}/write-off`, {
      token,
      method: 'PATCH',
      body: JSON.stringify({ reason }),
    }),

  undoTimeEntryWriteOff: (caseId: string, entryId: string, token: string) =>
    request<{ id: string }>(`/cases/${caseId}/billing/time-entries/${entryId}/write-off`, {
      token,
      method: 'DELETE',
    }),

  writeOffExpense: (expenseId: string, reason: string, token: string) =>
    request<{ id: string }>(`/expenses/${expenseId}/write-off`, {
      token,
      method: 'PATCH',
      body: JSON.stringify({ reason }),
    }),

  undoExpenseWriteOff: (expenseId: string, token: string) =>
    request<{ id: string }>(`/expenses/${expenseId}/write-off`, { token, method: 'DELETE' }),

  setInvoiceDiscount: (
    invoiceId: string,
    body: { discountAmount: number; discountReason?: string },
    token: string,
  ) =>
    request<unknown>(`/invoices/${invoiceId}/discount`, {
      token,
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  setExpenseBillable: (token: string, expenseId: string, billable: boolean) =>
    request<{ id: string; billable: boolean }>(`/expenses/${expenseId}/billable`, {
      token,
      method: 'PATCH',
      body: JSON.stringify({ billable }),
    }),

  getIntakeInvoices: (token: string, intakeId: string) =>
    request<InvoiceItem[]>(`/intakes/${intakeId}/billing/invoices`, { token }),

  createIntakeInvoice: (token: string, intakeId: string, data: CreateInvoiceInput) =>
    request<InvoiceItem[]>(`/intakes/${intakeId}/billing/invoices`, {
      token,
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getStandaloneInvoices: (token: string) =>
    request<InvoiceItem[]>('/invoices/standalone', { token }),

  getInvoicePrintData: (token: string, invoiceId: string) =>
    request<InvoicePrintData>(`/invoices/${invoiceId}/print-data`, { token }),

  createStandaloneInvoice: (token: string, data: CreateInvoiceInput) =>
    request<InvoiceItem[]>('/invoices', {
      token,
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getInvoiceDraft: (token: string, caseId: string) =>
    request<InvoiceDraft>(`/cases/${caseId}/billing/invoices/draft`, { token }),

  // คืนเป็น array เสมอ: คดีที่มีผู้ว่าจ้างหลายรายได้ใบแจ้งหนี้รายละใบ
  createInvoice: (token: string, caseId: string, data: CreateInvoiceInput) =>
    request<InvoiceItem[]>(`/cases/${caseId}/billing/invoices`, {
      token,
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getExpenseSummary: (token: string, caseId: string) =>
    request<{ totalSpent: number; revenue: number; profit: number }>(
      `/cases/${caseId}/billing/summary`,
      { token },
    ),

  createStandaloneExpense: (token: string, data: CreateExpenseInput, receipt?: File) => {
    if (receipt) {
      const form = new FormData();
      for (const [key, value] of Object.entries(data)) {
        if (value !== undefined && value !== null && value !== '') {
          form.append(key, String(value));
        }
      }
      form.append('receipt', receipt);
      return request('/expenses', { method: 'POST', token, body: form });
    }
    return request('/expenses', { method: 'POST', token, body: JSON.stringify(data) });
  },

  downloadExpenseReceipt: (token: string, expenseId: string) =>
    fetchBlob(`/expenses/${expenseId}/receipt`, { token }),

  getPettyCash: (token: string) =>
    request<{ balance: number }>('/petty-cash', { token }),

  issueCashAdvance: (token: string, userId: string, amount: number, note?: string) =>
    request<CashAdvanceItem>('/cash-advances', {
      method: 'POST',
      token,
      body: JSON.stringify({ userId, amount, note }),
    }),

  listCashAdvances: (token: string, userId?: string) =>
    request<CashAdvanceItem[]>(`/cash-advances${userId ? `?userId=${userId}` : ''}`, { token }),

  listMyCashAdvances: (token: string) =>
    request<CashAdvanceItem[]>('/cash-advances/mine', { token }),

  getCashAdvanceReconciliation: (token: string, status: 'open' | 'settled' = 'open') =>
    request<CashAdvanceReconciliationItem[]>(`/cash-advances/reconciliation?status=${status}`, { token }),

  returnCashAdvance: (token: string, id: string, amount: number, note?: string) =>
    request<CashAdvanceItem>(`/cash-advances/${id}/return`, {
      method: 'POST', token, body: JSON.stringify({ amount, note }),
    }),

  settleCashAdvance: (token: string, id: string, note?: string) =>
    request<CashAdvanceItem>(`/cash-advances/${id}/settle`, {
      method: 'POST', token, body: JSON.stringify({ note }),
    }),

  listCashAdvanceExpenses: (token: string, id: string) =>
    request<CashAdvanceExpenseItem[]>(`/cash-advances/${id}/expenses`, { token }),

  updateExpenseReceiptNo: (token: string, expenseId: string, officialReceiptNo: string | null) =>
    request<Pick<ExpenseItem, 'id' | 'officialReceiptNo'>>(`/expenses/${expenseId}/receipt-no`, {
      method: 'PATCH', token, body: JSON.stringify({ officialReceiptNo }),
    }),

  getCaseKnowledge: (token: string, caseId: string) =>
    request<KnowledgeItem[]>(`/cases/${caseId}/knowledge`, { token }),

  reviewCaseKnowledge: (token: string, caseId: string, id: string, summary?: string) =>
    request<KnowledgeItem>(`/cases/${caseId}/knowledge/${id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(summary !== undefined ? { summary } : {}),
    }),

  getKnowledge: (
    token: string,
    params?: { caseId?: string; category?: string; search?: string },
  ) => {
    const query = new URLSearchParams();
    if (params?.caseId) query.set('caseId', params.caseId);
    if (params?.category) query.set('category', params.category);
    if (params?.search) query.set('search', params.search);
    const qs = query.toString();
    return request<KnowledgeItem[]>(`/knowledge${qs ? `?${qs}` : ''}`, { token });
  },

  askCase: (token: string, caseId: string, question: string, documentIds?: string[]) =>
    request<{
      answer: string;
      sources: Array<{
        documentId: string;
        filename: string;
        pageStart: number | null;
        pageEnd: number | null;
        snippet: string;
        score: number;
      }>;
    }>(`/cases/${caseId}/ai/ask`, {
      method: 'POST',
      token,
      body: JSON.stringify({ question, ...(documentIds?.length ? { documentIds } : {}) }),
    }),

  secretaryChat: (token: string, messages: Array<{ role: 'user' | 'assistant'; content: string }>) =>
    request<{ reply: string; cards: SecretaryCard[]; proposal?: SecretaryProposal; proposalId?: string }>('/ai/secretary', {
      method: 'POST',
      token,
      body: JSON.stringify({ messages }),
    }),

  secretaryHistory: (token: string) =>
    request<Array<{ role: 'user' | 'assistant'; content: string; cards: SecretaryCard[] }>>('/ai/secretary/history', { token }),

  clearSecretaryHistory: (token: string) =>
    request<{ deleted: number }>('/ai/secretary/history', { method: 'DELETE', token }),

  getCaseBrief: (token: string, caseId: string) => request<MatterBrief>(`/cases/${caseId}/brief`, { token }),

  getDailyBrief: (token: string, date?: string) =>
    request<{ date: string; summary: string | null; data: DailyBriefData; createdAt: string }>(
      `/ai/daily-brief${date ? `?date=${date}` : ''}`,
      { token },
    ),

  getDailyBriefDates: (token: string) => request<string[]>('/ai/daily-brief/dates', { token }),

  getAiUsageSummary:(token: string, days = 30) =>
    request<AiUsageSummary>(`/ai-usage/summary?days=${days}`, { token }),

  analyzeDocument: (token: string, caseId: string, file: File, title?: string) => {
    const form = new FormData();
    form.append('file', file);
    const qs = title ? `?title=${encodeURIComponent(title)}` : '';
    return request<KnowledgeItem>(`/cases/${caseId}/documents/analyze${qs}`, {
      method: 'POST',
      token, ai: true,
      body: form,
    });
  },

  extractDates: (token: string, caseId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<DateSuggestionItem[]>(`/cases/${caseId}/documents/extract-dates`, {
      method: 'POST',
      token, ai: true,
      body: form,
    });
  },

  getBatchAnalyses: (token: string, caseId: string) =>
    request<Array<{ id: string; summary: string; createdAt: string }>>(`/cases/${caseId}/documents/batch-analyses`, { token }),

  analyzeSelectedDocuments: (token: string, caseId: string, documentIds: string[]) =>
    request<BatchAnalysisResult>(`/cases/${caseId}/documents/analyze-batch`, {
      method: 'POST', token, ai: true, body: JSON.stringify({ documentIds }),
    }),

  analyzeIntakeDocuments: (token: string, intakeId: string, documentIds: string[]) =>
    request<BatchAnalysisResult>(`/intake/${intakeId}/documents/analyze-batch`, {
      method: 'POST', token, ai: true, body: JSON.stringify({ documentIds }),
    }),

  analyzeDraftFiles: (token: string, files: File[]) => {
    const body = new FormData();
    files.forEach((file) => body.append('files', file));
    return request<BatchAnalysisResult>('/documents/analyze-batch', { method: 'POST', token, ai: true, silent: true, body });
  },

  analyzeExistingDocument: (token: string, caseId: string, documentId: string) =>
    request<KnowledgeItem>(`/cases/${caseId}/documents/${documentId}/analyze`, {
      method: 'POST',
      token, ai: true,
    }),

  extractDatesFromDocument: (token: string, caseId: string, documentId: string) =>
    request<DateSuggestionItem[]>(`/cases/${caseId}/documents/${documentId}/extract-dates`, {
      method: 'POST',
      token, ai: true,
    }),

  // ถาดงาน AI — งานที่ AI เตรียมไว้ให้ (ไม่รัน AI เอง)
  getAiTray: (token: string, caseId?: string) =>
    request<AiTrayCard[]>(`/ai-tray${caseId ? `?caseId=${caseId}` : ''}`, { token }),
  markAiTrayHandled: (token: string, documentIds: string[]) =>
    request<{ handled: number }>('/ai-tray/documents/handled', {
      method: 'POST',
      token,
      body: JSON.stringify({ documentIds }),
    }),

  getDateSuggestions: (token: string, caseId: string, status?: string) => {
    const qs = status ? `?status=${status}` : '';
    return request<DateSuggestionItem[]>(`/cases/${caseId}/date-suggestions${qs}`, { token });
  },

  confirmDateSuggestion: (
    token: string,
    caseId: string,
    id: string,
    overrides: { expectedUpdatedAt?: string; label?: string; date?: string; eventType?: string; assigneeId?: string },
  ) =>
    request<DateSuggestionItem>(`/cases/${caseId}/date-suggestions/${id}/confirm`, {
      method: 'POST',
      token,
      body: JSON.stringify(overrides),
    }),

  dismissDateSuggestion: (token: string, caseId: string, id: string) =>
    request<DateSuggestionItem>(`/cases/${caseId}/date-suggestions/${id}/dismiss`, {
      method: 'POST',
      token,
    }),

  uploadDocument: (
    token: string,
    caseId: string,
    file: File,
    meta?: { category?: string; documentDate?: string; tags?: string[] },
  ) => {
    const form = new FormData();
    form.append('file', file);
    if (meta?.category) form.append('category', meta.category);
    if (meta?.documentDate) form.append('documentDate', meta.documentDate);
    if (meta?.tags?.length) form.append('tags', meta.tags.join(','));
    return request<DocumentItem>(`/cases/${caseId}/documents`, {
      method: 'POST',
      token,
      body: form,
    }).then((document) => {
      announceDocumentUpload('case', caseId, document);
      return document;
    });
  },

  uploadDocumentVersion: (token: string, caseId: string, documentId: string, file: File, notes?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (notes) form.append('notes', notes);
    return request<DocumentItem>(`/cases/${caseId}/documents/${documentId}/versions`, {
      method: 'POST',
      token,
      body: form,
    }).then((document) => {
      announceDocumentUpload('case', caseId, document);
      return document;
    });
  },

  getIntakeDocuments: (token: string, intakeId: string) =>
    request<DocumentItem[]>(`/intake/${intakeId}/documents`, { token }),

  uploadIntakeDocument: (token: string, intakeId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<DocumentItem>(`/intake/${intakeId}/documents`, {
      method: 'POST',
      token,
      body: form,
    }).then((document) => {
      announceDocumentUpload('intake', intakeId, document);
      return document;
    });
  },

  updateIntakeDocumentCategory: (token: string, intakeId: string, documentId: string, category: string) =>
    request<DocumentItem>(`/intake/${intakeId}/documents/${documentId}/metadata`, {
      method: 'PATCH', token, body: JSON.stringify({ category }),
    }),

  classifyIntakeChecklist: (
    token: string,
    intakeId: string,
    documentIds: string[],
    labels: string[],
  ) =>
    request<ChecklistClassificationSuggestion[]>(
      `/intake/${intakeId}/documents/classify-checklist`,
      {
        method: 'POST',
        token, ai: true,
        body: JSON.stringify({ documentIds, labels }),
      },
    ),

  classifyCaseChecklist: (token: string, caseId: string, documentIds: string[], labels: string[]) =>
    request<ChecklistClassificationSuggestion[]>(`/cases/${caseId}/documents/classify-checklist`, {
      method: 'POST',
      token, ai: true,
      body: JSON.stringify({ documentIds, labels }),
    }),

  downloadIntakeDocument: (token: string, intakeId: string, documentId: string, version?: number) => {
    const qs = version ? `?version=${version}` : '';
    return fetchBlob(`/intake/${intakeId}/documents/${documentId}/download${qs}`, { token });
  },

  deleteIntakeDocument: (token: string, intakeId: string, documentId: string) =>
    request(`/intake/${intakeId}/documents/${documentId}`, { method: 'DELETE', token }),

  updateIntakeDocumentVisibility: (token: string, intakeId: string, documentId: string, visibleToClient: boolean) =>
    request<DocumentItem>(`/intake/${intakeId}/documents/${documentId}/visibility`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ visibleToClient }),
    }),

  downloadDocument: (
    token: string,
    caseId: string,
    documentId: string,
    version?: number,
  ) => {
    const qs = version ? `?version=${version}` : '';
    return fetchBlob(`/cases/${caseId}/documents/${documentId}/download${qs}`, { token });
  },

  updateDocumentVisibility: (token: string, caseId: string, documentId: string, visibleToClient: boolean) =>
    request<DocumentItem>(`/cases/${caseId}/documents/${documentId}/visibility`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ visibleToClient }),
    }),

  getDocumentTemplates: (token: string, caseTypeId?: string) => {
    const qs = caseTypeId ? `?caseTypeId=${caseTypeId}` : '';
    return request<DocumentTemplateItem[]>(`/document-templates${qs}`, { token });
  },

  renderTemplate: (token: string, caseId: string, templateId: string) =>
    request<{ name: string; content: string; variables: Record<string, string>; missingFields: string[] }>(
      `/cases/${caseId}/document-templates/${templateId}/render`,
      { token },
    ),

  generateTemplateDocx: (token: string, caseId: string, templateId: string) =>
    request<{ documentId: string; filename: string }>(
      `/cases/${caseId}/document-templates/${templateId}/generate`,
      { method: 'POST', token, silent: true },
    ),

  generatePleadingDraft: (
    token: string,
    caseId: string,
    data: { kind: string; instructions?: string; documentIds?: string[] },
  ) =>
    request<PleadingDraftItem>(`/cases/${caseId}/pleading-drafts`, {
      method: 'POST',
      token, ai: true,
      silent: true,
      body: JSON.stringify(data),
    }),

  getPleadingDrafts: (token: string, caseId: string) =>
    request<PleadingDraftItem[]>(`/cases/${caseId}/pleading-drafts`, { token }),

  updatePleadingDraft: (token: string, caseId: string, draftId: string, bodyText: string) =>
    request<PleadingDraftItem>(`/cases/${caseId}/pleading-drafts/${draftId}`, {
      method: 'PATCH',
      token,
      silent: true,
      body: JSON.stringify({ bodyText }),
    }),

  approvePleadingDraft: (token: string, caseId: string, draftId: string) =>
    request<PleadingDraftItem & { documentId: string }>(
      `/cases/${caseId}/pleading-drafts/${draftId}/approve`,
      { method: 'POST', token, silent: true },
    ),

  calculateTravel: (token: string, destination: string, origin?: string) => {
    const query = new URLSearchParams({ destination });
    if (origin) query.set('origin', origin);
    return request<TravelResult>(`/travel/calculate?${query}`, { token });
  },

  // --- Outlook / Microsoft Graph (self-service mailbox connect) ---
  getM365AdminStatus: (token: string) => request<M365AdminStatus>('/outlook/admin/status', { token }),
  remindM365Reconnect: (token: string, id: string) =>
    request<{ notified: true }>(`/outlook/admin/connections/${id}/remind`, { token, method: 'POST' }),
  getOutlookConnections: (token: string) =>
    request<MailboxConnectionItem[]>('/outlook/connections', { token }),

  getOutlookCalendarItems: (token: string, from: string, to: string) =>
    request<OutlookCalendarItemsResponse>(`/calendar/outlook-items?${new URLSearchParams({ from, to })}`, { token }),
  setOutlookPrimary: (token: string, id: string) =>
    request<MailboxConnectionItem[]>(`/outlook/connections/${id}/primary`, { method: 'POST', token }),

  addinSuggestCases: (token: string, graphMessageId: string) =>
    request<AddinCaseSuggestion[]>('/outlook/addin/suggest', { token, method: 'POST', body: JSON.stringify({ graphMessageId }) }),
  addinFileMessage: (token: string, body: { graphMessageId: string; caseId: string }) =>
    request<{ threadId: string; caseId: string; alreadyLinked: boolean }>('/outlook/addin/file', { token, method: 'POST', body: JSON.stringify(body) }),

  getOutlookConnectUrl: (token: string) =>
    request<{ url: string }>('/outlook/connect', { token, credentials: 'include' }),

  updateOutlookConnection: (token: string, id: string, body: { syncInboxToIntake?: boolean; syncCalendar?: boolean; showCalendar?: boolean }) =>
    request<MailboxConnectionItem>(`/outlook/connections/${id}`, { method: 'PATCH', token, body: JSON.stringify(body) }),

  disconnectOutlook: (token: string, id: string) =>
    request<{ revoked: boolean; caseLinks: number }>(`/outlook/connections/${id}`, { method: 'DELETE', token }),

  syncOutlookNow: (token: string, id: string) =>
    request<{ messagesSynced: number }>(`/outlook/connections/${id}/sync`, { method: 'POST', token }),

  getOutlookConnectionCaseLinks: (token: string, id: string) =>
    request<ConnectionCaseLinkSummary>(`/outlook/connections/${id}/case-links`, { token }),

  // --- OneDrive / SharePoint (M365 ส่วน D) ---
  getCaseDrive: (token: string, caseId: string) =>
    request<CaseDriveListing>(`/cases/${caseId}/drive`, { token }),

  linkCaseDriveFolder: (token: string, caseId: string, driveId: string, itemId: string) =>
    request<{ id: string }>(`/cases/${caseId}/drive-link`, {
      method: 'PUT',
      token,
      body: JSON.stringify({ driveId, itemId }),
    }),

  createCaseDriveFolder: (token: string, caseId: string, driveId: string, parentId: string, name: string) =>
    request<{ id: string }>(`/cases/${caseId}/drive-folder`, {
      method: 'POST',
      token,
      body: JSON.stringify({ driveId, parentId, name }),
    }),

  unlinkCaseDriveFolder: (token: string, caseId: string) =>
    request<{ unlinked: boolean }>(`/cases/${caseId}/drive-link`, { method: 'DELETE', token }),

  openCaseDriveItem: (token: string, caseId: string, itemId: string) =>
    request<{ webUrl: string }>(`/cases/${caseId}/drive/items/${encodeURIComponent(itemId)}/open`, {
      method: 'POST',
      token,
      silent: true,
    }),

  importCaseDriveItem: (token: string, caseId: string, itemId: string) =>
    request<DocumentItem>(`/cases/${caseId}/drive/items/${encodeURIComponent(itemId)}/import`, {
      method: 'POST',
      token,
      silent: true,
    }),

  importCaseDriveFolder: (token: string, caseId: string) =>
    request<{ imported: number; skipped: string[] }>(`/cases/${caseId}/drive/import-all`, {
      method: 'POST',
      token,
      silent: true,
    }),

  getDriveChildren: (token: string, driveId = 'me', itemId = 'root') =>
    request<DrivePickerItem[]>(
      `/outlook/drive/children?driveId=${encodeURIComponent(driveId)}&itemId=${encodeURIComponent(itemId)}`,
      { token },
    ),

  getDriveFolderSuggestions: (token: string, driveId: string, itemId: string) =>
    request<
      Array<{
        folder: DrivePickerItem;
        link: { id: string; caseId: string; ownRef: string; title: string } | null;
        suggestions: CaseMatchSuggestionItem[];
        parsed: ParsedCaseFolder | null;
      }>
    >(
      `/outlook/drive/folder-suggestions?driveId=${encodeURIComponent(driveId)}&itemId=${encodeURIComponent(itemId)}`,
      { token },
    ),

  getDataImportKinds: (token: string) => request<{ kinds: { kind: ImportKind; label: string; allowed: boolean }[] }>('/data-import/kinds', { token }),
  downloadDataImportTemplate: (token: string, kind: ImportKind) => fetchBlob(`/data-import/${kind}/template`, { token }),
  previewDataImport: (token: string, kind: ImportKind, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<ImportPreview>(`/data-import/${kind}/preview`, { method: 'POST', token, body: form, silent: true });
  },
  /** Silent: the page shows the result card or the inline error itself. */
  commitDataImport: (token: string, id: string) => request<{ batchId: string; kind: ImportKind; created: number }>(`/data-import/batches/${encodeURIComponent(id)}/commit`, { method: 'POST', token, silent: true }),
  getDataImportBatches: (token: string) => request<{ batches: ImportBatch[] }>('/data-import/batches', { token }),

  downloadCaseImportTemplate: (token: string) => fetchBlob('/case-import/template', { token }),

  previewCaseImport: (token: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ drafts: ExcelCaseDraft[]; noKeyRows: number }>('/case-import/preview', { method: 'POST', token, body: form });
  },

  createCasesFromExcel: (token: string, rows: CreateExcelCaseRow[]) =>
    request<{ results: ExcelCaseResult[] }>('/case-import', { method: 'POST', token, body: JSON.stringify({ rows }) }),

  importDriveCases: (token: string, body: { driveId: string; rows: ImportCaseRow[] }) =>
    request<{ results: ImportCaseResult[] }>('/outlook/drive/case-import', {
      method: 'POST',
      token,
      body: JSON.stringify(body),
    }),

  getDriveShared: (token: string) => request<DrivePickerItem[]>('/outlook/drive/shared', { token }),

  searchDriveSites: (token: string, q: string) =>
    request<DriveSiteItem[]>(`/outlook/drive/sites?q=${encodeURIComponent(q)}`, { token }),

  getSiteLibraries: (token: string, siteId: string) =>
    request<DriveLibraryItem[]>(`/outlook/drive/sites/${encodeURIComponent(siteId)}/drives`, { token }),

  getOfficeLinks: (token: string, caseId: string) =>
    request<DocumentOfficeLinkView[]>(`/cases/${caseId}/office-links`, { token }),

  openDocumentInOffice: (token: string, caseId: string, documentId: string) =>
    request<{ webUrl: string }>(`/cases/${caseId}/office-links/${documentId}/open`, { method: 'POST', token, silent: true }),

  pullDocumentFromOffice: (token: string, caseId: string, documentId: string) =>
    request<{ updated: boolean; version: number }>(`/cases/${caseId}/office-links/${documentId}/pull`, {
      method: 'POST',
      token,
      silent: true,
    }),

  getCaseEmailComposeOptions: (token: string, caseId: string) =>
    request<CaseEmailComposeOptions>(`/cases/${caseId}/outbound-email/compose-options`, { token }),

  // silent: the composer shows its own success/error text (the generic "บันทึกรายการแล้ว" would be wrong here).
  sendCaseEmail: (token: string, caseId: string, data: SendCaseEmailInput) =>
    request<SendCaseEmailResult>(`/cases/${caseId}/outbound-email/send`, {
      method: 'POST',
      token,
      silent: true,
      body: JSON.stringify(data),
    }),

  getEmailTemplates: (token: string) => request<EmailTemplate[]>('/email-templates', { token }),
  getEmailTemplateVariables: (token: string) => request<EmailTemplateVariable[]>('/email-templates/variables', { token }),
  createEmailTemplate: (token: string, data: EmailTemplateInput) =>
    request<EmailTemplate>('/email-templates', { method: 'POST', token, body: JSON.stringify(data) }),
  updateEmailTemplate: (token: string, id: string, data: Partial<EmailTemplateInput>) =>
    request<EmailTemplate>(`/email-templates/${id}`, { method: 'PATCH', token, body: JSON.stringify(data) }),
  deleteEmailTemplate: (token: string, id: string) =>
    request<{ deleted: boolean }>(`/email-templates/${id}`, { method: 'DELETE', token }),
  renderEmailTemplate: (token: string, caseId: string, id: string) =>
    request<RenderedEmailTemplate>(`/cases/${caseId}/email-templates/${encodeURIComponent(id)}/render`, { token }),

  getLineStatus: (token: string) =>
    request<LineIntegrationStatus>('/integrations/line/status', { token }),

  getLinePersonalStatus: (token: string) =>
    request<LinePersonalStatus>('/integrations/line/me', { token }),

  createLineLinkCode: (token: string) =>
    request<LineLinkCodeResponse>('/integrations/line/me/link-code', {
      method: 'POST',
      token,
    }),

  disconnectLine: (token: string) =>
    request<{ ok: boolean }>('/integrations/line/me', {
      method: 'DELETE',
      token,
    }),

  testLineIntegration: (token: string) =>
    request<{ ok: boolean; mode: 'push' | 'none' }>('/integrations/line/test', {
      method: 'POST',
      token,
    }),

  getParticipants: (token: string, caseId: string) =>
    request<CaseParticipantItem[]>(`/cases/${caseId}/participants`, { token }),

  createParticipant: (token: string, caseId: string, data: Record<string, unknown>) =>
    request<CaseParticipantItem>(`/cases/${caseId}/participants`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  updateParticipant: (token: string, caseId: string, participantId: string, data: Record<string, unknown>) =>
    request<CaseParticipantItem>(`/cases/${caseId}/participants/${participantId}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  deleteParticipant: (token: string, caseId: string, participantId: string) =>
    request(`/cases/${caseId}/participants/${participantId}`, { method: 'DELETE', token }),

  getIntakes: (
    token: string,
    params?: {
      status?: string;
      stage?: string;
      page?: number;
      limit?: number;
      followUpOwnerId?: string;
      followUpOverdue?: boolean;
      stalledDays?: number;
    },
  ) => {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.stage) query.set('stage', params.stage);
    if (params?.followUpOwnerId) query.set('followUpOwnerId', params.followUpOwnerId);
    if (params?.followUpOverdue) query.set('followUpOverdue', 'true');
    if (params?.stalledDays != null) query.set('stalledDays', String(params.stalledDays));
    if (params?.page != null) query.set('page', String(params.page));
    if (params?.limit != null) query.set('limit', String(params.limit));
    const qs = query.toString();
    return request<{ items: IntakeItem[]; total: number; page: number; limit: number }>(
      `/intake${qs ? `?${qs}` : ''}`,
      { token },
    );
  },

  getUnlinkedIntakeCount: (token: string) =>
    request<{ count: number }>('/intake/unlinked/count', { token }),

  convertUnlinkedIntakes: (token: string) =>
    request<{ converted: number; failed: number; remaining: number }>('/intake/convert-unlinked', {
      method: 'POST',
      token,
    }),

  getIntake: (token: string, id: string) =>
    request<IntakeItem>(`/intake/${id}`, { token }),

  createIntake: (token: string, data: Record<string, unknown>) =>
    request<IntakeItem>('/intake', { method: 'POST', token, body: JSON.stringify(data) }),

  updateIntake: (token: string, id: string, data: Record<string, unknown>) =>
    request<IntakeItem>(`/intake/${id}`, { method: 'PATCH', token, body: JSON.stringify(data) }),

  getIntakeCargoClaim: (token: string, id: string) =>
    request<CargoClaimItem | null>(`/intake/${id}/cargo-claim`, { token }),

  enableIntakeCargoClaim: (token: string, id: string, data: CargoClaimInput = {}) =>
    request<CargoClaimItem>(`/intake/${id}/cargo-claim`, {
      method: 'POST', token, body: JSON.stringify(data),
    }),

  updateIntakeCargoClaim: (token: string, id: string, data: CargoClaimInput) =>
    request<CargoClaimItem>(`/intake/${id}/cargo-claim`, {
      method: 'PATCH', token, body: JSON.stringify(data),
    }),

  updateIntakeCargoRequirement: (
    token: string,
    id: string,
    requirementId: string,
    data: Partial<Pick<CargoDocumentRequirementItem, 'required' | 'status' | 'note' | 'documentId'>>,
  ) => request<CargoDocumentRequirementItem>(`/intake/${id}/cargo-claim/requirements/${requirementId}`, {
    method: 'PATCH', token, body: JSON.stringify(data),
  }),

  assessIntake: (token: string, id: string, data: Record<string, unknown>) =>
    request<IntakeItem>(`/intake/${id}/assess`, { method: 'POST', token, body: JSON.stringify(data) }),

  decideIntake: (token: string, id: string, data: {
    decision: `${IntakeDecision}`; clientDecision?: string; decisionNotes?: string;
    title?: string; leadLawyerId?: string; caseTypeId?: string; claimedAmount?: number; conflictOverrideReason?: string;
  }) =>
    request<IntakeItem>(`/intake/${id}/decide`, { method: 'POST', token, body: JSON.stringify(data) }),

  noticeIntake: (token: string, id: string, data: Record<string, unknown>) =>
    request<IntakeItem>(`/intake/${id}/notice`, { method: 'POST', token, body: JSON.stringify(data) }),

  draftNoticeIntake: (token: string, id: string, analysisId?: string) =>
    request<{ content: string }>(`/intake/${id}/notice/draft`, {
      method: 'POST',
      token, ai: true,
      body: JSON.stringify(analysisId ? { analysisId } : {}),
    }),

  convertIntake: (token: string, id: string, data?: Record<string, unknown>) =>
    request<IntakeItem>(`/intake/${id}/convert`, { method: 'POST', token, body: JSON.stringify(data ?? {}) }),

  getAssignees: (token: string) => request<AssigneeLoad[]>('/operations/assignees', { token }),
  leaveCaseTeam: (token: string, id: string) => request<{ left: true }>(`/cases/${encodeURIComponent(id)}/assignments/me`, { token, method: 'DELETE' }),
  getCaseEmailLinkCandidates: (token: string, caseId: string, q = '') => request<LinkCandidates>(`/cases/${encodeURIComponent(caseId)}/email/link-candidates?q=${encodeURIComponent(q)}`, { token }),
  getEmailLinkCandidates: (token: string, clientId: string, q = '') => request<LinkCandidates>(`/email/link-candidates?clientId=${encodeURIComponent(clientId)}&q=${encodeURIComponent(q)}`, { token }),

  // --- Email intake ---
  getEmailThreads: (token: string) => request<EmailThreadListItem[]>('/email-intake/threads', { token }),

  getEmailThread: (token: string, threadId: string) =>
    request<EmailThreadDetail>(`/email-intake/threads/${threadId}`, { token }),

  downloadEmailAttachment: (token: string, attachmentId: string) =>
    fetchBlob(`/email-intake/attachments/${attachmentId}/download`, { token }),

  getThreadCaseSuggestions: (token: string, threadId: string) =>
    request<ThreadCaseSuggestion[]>(`/email-intake/threads/${threadId}/case-suggestions`, { token }),

  linkThreadToCase: (token: string, threadId: string, caseId: string) =>
    request<{ threadId: string; caseId: string }>(`/email-intake/threads/${threadId}/case-link`, {
      method: 'POST',
      token,
      body: JSON.stringify({ caseId }),
    }),

  unlinkThreadFromCase: (token: string, threadId: string) =>
    request<{ unlinked: boolean }>(`/email-intake/threads/${threadId}/case-link`, { method: 'DELETE', token }),

  // --- Case email (Microsoft 365 part B) ---
  getOutlookFolders: (token: string) => request<OutlookFolderRow[]>('/outlook/folders', { token }),

  linkOutlookFolders: (token: string, links: { folderId: string; caseId: string }[]) =>
    request<{ linked: { id: string; caseId: string; externalId: string; displayPath: string }[] }>('/outlook/folder-links', {
      method: 'POST',
      token,
      body: JSON.stringify({ links }),
    }),

  unlinkOutlookFolder: (token: string, linkId: string) =>
    request<{ unlinked: boolean }>(`/outlook/folder-links/${linkId}`, { method: 'DELETE', token }),

  getCaseFolderLinks: (token: string, caseId: string) =>
    request<CaseFolderLinkItem[]>(`/cases/${caseId}/email/folder-links`, { token }),

  syncCaseEmail: (token: string, caseId: string) =>
    request<{ messagesSynced: number; errors: string[] }>(`/cases/${caseId}/email/sync`, { method: 'POST', token }),

  searchEmails: (token: string, q: string) =>
    request<EmailSearchResult[]>(`/email/search?q=${encodeURIComponent(q)}`, { token }),

  getCaseEmailThreads: (token: string, caseId: string) =>
    request<CaseEmailThreadItem[]>(`/cases/${caseId}/email/threads`, { token }),

  dismissEmailReply: (token: string, caseId: string, threadId: string) =>
    request<{ dismissed: boolean }>(`/cases/${caseId}/email/threads/${threadId}/reply-dismiss`, { method: 'POST', token }),

  undoDismissEmailReply: (token: string, caseId: string, threadId: string) =>
    request<{ dismissed: boolean }>(`/cases/${caseId}/email/threads/${threadId}/reply-dismiss`, { method: 'DELETE', token }),

  getCaseEmailThread: (token: string, caseId: string, threadId: string) =>
    request<CaseEmailThreadDetail>(`/cases/${caseId}/email/threads/${threadId}`, { token }),

  getCaseUnknownAddresses: (token: string, caseId: string, threadId: string) =>
    request<CaseUnknownAddressItem[]>(`/cases/${caseId}/email/threads/${threadId}/unknown-addresses`, { token }),
  suggestDatesFromEmailMessage: (token: string, caseId: string, messageId: string) =>
    request<{ created: number; suggestions: DateSuggestionItem[] }>(
      `/cases/${caseId}/email/messages/${messageId}/date-suggestions`,
      { method: 'POST', token, ai: true },
    ),

  createMentionTask: (token: string, caseId: string, messageId: string, body: { assigneeId: string; title: string; dueDate?: string }) =>
    request<{ id: string }>(`/cases/${caseId}/email/messages/${messageId}/mention-tasks`, {
      method: 'POST',
      token,
      body: JSON.stringify(body),
    }),

  saveEmailAttachmentToCase: (token: string, caseId: string, attachmentId: string) =>
    request<{ document: { id: string; filename: string }; alreadySaved: boolean }>(
      `/cases/${caseId}/email/attachments/${attachmentId}/save-to-documents`,
      { method: 'POST', token },
    ),

  getThreadIntakeSuggestions: (token: string, threadId: string) =>
    request<Array<{ id: string; title: string | null; clientName: string | null; status: string; receivedDate: string }>>(
      `/email-intake/threads/${threadId}/intake-suggestions`,
      { token },
    ),

  attachThreadToIntake: (token: string, threadId: string, intakeId: string) =>
    request<{ threadId: string; intakeId: string; caseId: string }>(`/email-intake/threads/${threadId}/intake-link`, {
      method: 'POST',
      token,
      body: JSON.stringify({ intakeId }),
    }),

  linkEmailIntakeClient: (token: string, threadId: string, data: { clientId: string } | { name: string }) =>
    request<{ id: string; name: string }>(`/email-intake/threads/${threadId}/client`, { method: 'POST', token, body: JSON.stringify(data) }),

  aiExtractEmailThread: (token: string, threadId: string) =>
    request<{ proposals: number; cached?: boolean }>(`/email-intake/threads/${threadId}/ai-extract`, { method: 'POST', token, ai: true }),

  acceptEmailThread: (token: string, threadId: string, data?: { clientId?: string; relatedCaseId?: string; leadLawyerId?: string }) =>
    request<IntakeItem & { caseId: string }>(`/email-intake/threads/${threadId}/accept`, {
      method: 'POST',
      token,
      body: JSON.stringify(data ?? {}),
    }),

  mockReplyEmailThread: (token: string, threadId: string, data: { bodyText: string; fromName?: string; fromAddress?: string }) =>
    request<EmailMessageItem>(`/email-intake/threads/${threadId}/mock-reply`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  resolveFieldProposal: (
    token: string,
    intakeId: string,
    proposalId: string,
    data: { action: 'confirm' | 'reject'; overrideValue?: string },
  ) =>
    request<IntakeFieldProposalItem>(`/email-intake/intakes/${intakeId}/field-proposals/${proposalId}`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  // --- Document review rounds ---
  getReviewEligibleMembers: (token: string, caseId: string, documentId: string) =>
    request<{ id: string; firstName: string; lastName: string; email: string }[]>(
      `/cases/${caseId}/documents/${documentId}/review-rounds/eligible-members`,
      { token },
    ),

  getReviewRounds: (token: string, caseId: string, documentId: string) =>
    request<ReviewRoundItem[]>(`/cases/${caseId}/documents/${documentId}/review-rounds`, { token }),

  getReviewRound: (token: string, caseId: string, documentId: string, roundId: string) =>
    request<ReviewRoundItem>(`/cases/${caseId}/documents/${documentId}/review-rounds/${roundId}`, { token }),

  createReviewRound: (
    token: string,
    caseId: string,
    documentId: string,
    data: { documentVersionId: string; reviewerIds: string[]; editorIds?: string[]; approvalRule?: 'ALL' | 'ANY_ONE'; scope?: string; dueAt?: string },
  ) =>
    request<ReviewRoundItem>(`/cases/${caseId}/documents/${documentId}/review-rounds`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  recordReviewDecision: (
    token: string,
    caseId: string,
    documentId: string,
    roundId: string,
    data: { action: 'approve' | 'return'; reason?: string; reviewedDocumentVersionId: string },
  ) =>
    request<ReviewRoundItem>(`/cases/${caseId}/documents/${documentId}/review-rounds/${roundId}/decision`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  uploadIntakeAttachment: (token: string, intakeId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<IntakeAttachmentItem>(`/intake/${intakeId}/attachments`, {
      method: 'POST',
      token,
      body: form,
    });
  },

  deleteIntakeAttachment: (token: string, intakeId: string, attachmentId: string) =>
    request(`/intake/${intakeId}/attachments/${attachmentId}`, { method: 'DELETE', token }),

  getTaskDetail: (token: string, taskId: string) =>
    request<TaskDetail>(`/tasks/${taskId}`, { token }),

  analyzeTask: (token: string, taskId: string) =>
    request<TaskAiInsight>(`/tasks/${taskId}/ai-analysis`, { method: 'POST', token, ai: true, silent: true }),

  createAiFollowUp: (token: string, taskId: string, data: {
    sourceCommentId: string; latestCommentId: string; taskUpdatedAt: string;
    quote: string; title: string; description: string; assigneeId?: string; followUpDate: string;
  }) => request<{ id: string; alreadyCreated: boolean }>(`/tasks/${taskId}/ai-follow-up`, { method: 'POST', token, silent: true, body: JSON.stringify(data) }),

  updateAnyTask: (token: string, task: { id: string; caseId?: string | null }, data: Record<string, unknown>) =>
    request<TaskItem>(taskUpdatePath(task), { method: 'PATCH', token, body: JSON.stringify(data) }),

  deleteAnyTask: (token: string, task: { id: string; caseId?: string | null }) =>
    request<{ deleted: boolean }>(taskUpdatePath(task), { method: 'DELETE', token }),

  createSubtask: (
    token: string,
    taskId: string,
    data: { title: string; assigneeId?: string; dueDate?: string; priority?: string },
  ) => request<TaskItem>(`/tasks/${taskId}/subtasks`, { method: 'POST', token, body: JSON.stringify(data) }),

  uploadTaskAttachment: (token: string, taskId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<TaskAttachmentItem>(`/tasks/${taskId}/attachments`, { method: 'POST', token, body: form });
  },

  deleteTaskAttachment: (token: string, taskId: string, attachmentId: string) =>
    request(`/tasks/${taskId}/attachments/${attachmentId}`, { method: 'DELETE', token }),

  addTaskComment: (token: string, taskId: string, body: string, mentionedUserIds?: string[]) =>
    request<TaskCommentItem>(`/tasks/${taskId}/comments`, { method: 'POST', token, body: JSON.stringify({ body, mentionedUserIds }) }),

  deleteTaskComment: (token: string, taskId: string, commentId: string) =>
    request(`/tasks/${taskId}/comments/${commentId}`, { method: 'DELETE', token }),

  summarizeResearchDocuments: (token: string, attachmentIds: string[], intakeId?: string, caseId?: string) =>
    request<IntakePrecedentAnalysisItem>('/intake/research/summary', { method: 'POST', token, ai: true, body: JSON.stringify({ attachmentIds, intakeId, caseId }) }),
  summarizeCase: (token: string, caseId: string) =>
    request<IntakePrecedentAnalysisItem>(`/intake/research/cases/${caseId}/summary`, { method: 'POST', token, ai: true }),
  research: (token: string, text: string, intakeId?: string, attachmentIds: string[] = [], factsOnly = false, caseId?: string) =>
    request<IntakePrecedentAnalysisItem>(`/intake/research${factsOnly ? '/facts' : ''}`, { method: 'POST', token, ai: true, body: JSON.stringify({ text, intakeId, attachmentIds, caseId }) }),
  listResearch: (token: string) => request<IntakePrecedentAnalysisItem[]>('/intake/research', { token }),
  reviewResearchFact: (token: string, analysisId: string, index: number, fact: ResearchFact, statement: string, status: ResearchFact['status']) =>
    request<IntakePrecedentAnalysisItem>(`/intake/research/${analysisId}/facts/${index}`, { method: 'PATCH', token, body: JSON.stringify({ statement, status, expectedStatement: fact.statement, expectedStatus: fact.status }) }),

  runPrecedentAnalysis: (token: string, intakeId: string, attachmentIds?: string[]) =>
    request<IntakePrecedentAnalysisItem>(`/intake/${intakeId}/precedent-analysis`, {
      method: 'POST',
      token, ai: true,
      body: JSON.stringify({ attachmentIds }),
    }),

  listPrecedentAnalyses: (token: string, intakeId: string) =>
    request<IntakePrecedentAnalysisItem[]>(`/intake/${intakeId}/precedent-analysis`, { token }),

  getPrecedentAnalysis: (token: string, intakeId: string, analysisId: string) =>
    request<IntakePrecedentAnalysisItem>(`/intake/${intakeId}/precedent-analysis/${analysisId}`, { token }),

  listCasePrecedentAnalyses: (token: string, caseId: string) =>
    request<IntakePrecedentAnalysisItem[]>(`/cases/${caseId}/precedent-analysis`, { token }),

  listPortalSubmissions: (token: string) =>
    request<PortalSubmissionStaffEntry[]>('/intake/portal-submissions', { token }),

  convertPortalSubmission: (
    token: string,
    submissionId: string,
    data: { officePlannedDate?: string; conflictOverrideReason?: string } = {},
  ) =>
    request<IntakeItem>(`/intake/portal-submissions/${submissionId}/convert`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  createClosingEmailDraft: (token: string, caseId: string, selectedActivityIds: string[]) =>
    request<ClosingEmailDraft>(`/cases/${caseId}/closing-email-drafts`, {
      method: 'POST',
      token,
      body: JSON.stringify({ selectedActivityIds }),
    }),

  listClosingEmailDrafts: (token: string, caseId: string) =>
    request<ClosingEmailDraft[]>(`/cases/${caseId}/closing-email-drafts`, { token }),

  updateClosingEmailDraft: (
    token: string,
    caseId: string,
    draftId: string,
    data: { subject?: string; bodyText?: string },
  ) =>
    request<ClosingEmailDraft>(`/cases/${caseId}/closing-email-drafts/${draftId}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  approveClosingEmailDraft: (token: string, caseId: string, draftId: string, contactIds: string[]) =>
    request<ClosingEmailDraft>(`/cases/${caseId}/closing-email-drafts/${draftId}/approve`, {
      method: 'POST',
      token,
      body: JSON.stringify({ contactIds }),
    }),

  listContactCaseAccess: (token: string, caseId: string) =>
    request<ContactCaseAccessEntry[]>(`/cases/${caseId}/contact-access`, { token }),

  grantContactCaseAccess: (token: string, caseId: string, clientContactId: string, endDate?: string) =>
    request<ContactCaseAccessEntry>(`/cases/${caseId}/contact-access`, {
      method: 'POST',
      token,
      body: JSON.stringify({ clientContactId, ...(endDate ? { endDate } : {}) }),
    }),

  revokeContactCaseAccess: (token: string, caseId: string, accessId: string) =>
    request(`/cases/${caseId}/contact-access/${accessId}`, { method: 'DELETE', token }),

  listDocumentPublications: (token: string, caseId: string, documentId: string) =>
    request<DocumentPublicationEntry[]>(`/cases/${caseId}/documents/${documentId}/publications`, { token }),

  publishDocument: (
    token: string,
    caseId: string,
    documentId: string,
    data: { title?: string; summary?: string; recipientContacts?: string[] },
  ) =>
    request<DocumentPublicationEntry>(`/cases/${caseId}/documents/${documentId}/publications`, {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  unpublishDocument: (token: string, caseId: string, documentId: string, publicationId: string) =>
    request(`/cases/${caseId}/documents/${documentId}/publications/${publicationId}`, {
      method: 'DELETE',
      token,
    }),

  getCaseComments: (token: string, caseId: string) =>
    request<CaseCommentEntry[]>(`/cases/${caseId}/comments`, { token }),

  createCaseComment: (token: string, caseId: string, body: string, mentionedUserIds?: string[]) =>
    request<CaseCommentEntry>(`/cases/${caseId}/comments`, {
      method: 'POST',
      token,
      body: JSON.stringify({ body, mentionedUserIds }),
    }),

  deleteCaseComment: (token: string, caseId: string, commentId: string) =>
    request(`/cases/${caseId}/comments/${commentId}`, {
      method: 'DELETE',
      token,
    }),

  // ===== Workflows (สายงาน) =====
  getWorkflowTemplates: (token: string) =>
    request<WorkflowTemplate[]>('/workflows/templates', { token }),

  createWorkflowTemplate: (token: string, data: { name: string; description?: string; steps: WorkflowStepDef[] }) =>
    request<WorkflowTemplate>('/workflows/templates', { method: 'POST', token, body: JSON.stringify(data) }),

  updateWorkflowTemplate: (token: string, id: string, data: { name?: string; description?: string; steps?: WorkflowStepDef[]; isDefault?: boolean }) =>
    request<WorkflowTemplate>(`/workflows/templates/${id}`, { method: 'PATCH', token, body: JSON.stringify(data) }),

  deleteWorkflowTemplate: (token: string, id: string) =>
    request(`/workflows/templates/${id}`, { method: 'DELETE', token }),

  getWorkflowAssignees: (token: string, role: WorkflowRole) =>
    request<WorkflowAssignee[]>(`/workflows/assignees?role=${encodeURIComponent(role)}`, { token }),

  getWorkflowRuns: (token: string, status?: 'ACTIVE' | 'DONE' | 'CANCELLED') =>
    request<WorkflowPipelineRun[]>(`/workflows/runs${status ? `?status=${status}` : ''}`, { token }),

  getCaseWorkflows: (token: string, caseId: string) =>
    request<CaseWorkflowRun[]>(`/cases/${caseId}/workflows`, { token }),

  createWorkflowRun: (token: string, caseId: string, data: { templateId?: string; steps?: WorkflowStepDef[]; name: string; promisedAt?: string; assignees?: (string | null)[] }) =>
    request<{ id: string }>(`/cases/${caseId}/workflows`, { method: 'POST', token, body: JSON.stringify(data) }),

  getWorkflowRunFiles: (token: string, runId: string) =>
    request<WorkflowRunFiles[]>(`/workflows/runs/${runId}/files`, { token }),

  sendBackWorkflow: (token: string, runId: string, data: { toStep: number; reason: string }) =>
    request(`/workflows/runs/${runId}/send-back`, { method: 'POST', token, body: JSON.stringify(data) }),

  cancelWorkflow: (token: string, runId: string) =>
    request(`/workflows/runs/${runId}/cancel`, { method: 'POST', token }),

  // Freelancer (EXTERNAL) surface
  getExternalSteps: (token: string) =>
    request<ExternalStep[]>('/external/steps', { token }),

  downloadExternalFile: (token: string, attachmentId: string) =>
    fetchBlob(`/external/files/${attachmentId}`, { token }),

  uploadExternalFile: (token: string, taskId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ id: string; filename: string; size: number }>(`/external/steps/${taskId}/files`, { method: 'POST', token, body: form });
  },

  deleteExternalFile: (token: string, attachmentId: string) =>
    request(`/external/files/${attachmentId}`, { method: 'DELETE', token }),

  completeExternalStep: (token: string, taskId: string) =>
    request(`/external/steps/${taskId}/done`, { method: 'POST', token }),
};

export interface BillingInvoiceItem {
  id: string;
  invoiceNumber: string;
  plan: string;
  amount: number;
  status: string;
  paidAt?: string | null;
  hostedInvoiceUrl?: string | null;
  createdAt: string;
  payments: Array<{ id: string; status: string; amount: number }>;
}

export interface LineIntegrationStatus {
  configured: boolean;
  channelId: string | null;
  hasStaticAccessToken: boolean;
  pushTargetCount: number;
  deliveryMode: 'push' | 'none';
}

export interface LinePersonalStatus {
  connected: boolean;
  connectedAt: string | null;
  pendingLinkCode: string | null;
  pendingLinkExpiresAt: string | null;
  officialAccountUrl: string | null;
}

export interface LineLinkCodeResponse {
  code: string;
  expiresAt: string;
  officialAccountUrl: string | null;
}


/** A case field the document analysis can offer a value for. */
export type SuggestibleField =
  | 'blackCaseNumber'
  | 'redCaseNumber'
  | 'filedAt'
  | 'plaintiffNames'
  | 'defendantNames'
  | 'title'
  | 'opposingParty'
  | 'courtName'
  | 'incidentDate'
  | 'claimedAmount'
  | 'estimatedDamage'
  | 'assuredName'
  | 'shipperName'
  | 'consigneeName'
  | 'contractingCarrierName'
  | 'actualCarrierName'
  | 'origin'
  | 'destination'
  | 'transportMode'
  | 'transportDocumentNumber'
  | 'arrivalDate'
  | 'lossDate'
  | 'goodsDescription'
  | 'movementTerm'
  | 'damageDescription'
  | 'damagedWeight'
  | 'currency';

/**
 * A value read out of the uploaded documents, with the sentence it came from.
 * Never applied on its own — the excerpt is what a lawyer checks it against.
 */
export interface FieldSuggestion {
  field: SuggestibleField;
  /** YYYY-MM-DD for filedAt, ISO instant for other dates, decimal for amounts, newline-separated party names. */
  value: string;
  sourceFilename: string | null;
  sourceExcerpt: string;
}

export interface BatchAnalysisResult {
  summary: string;
  sources: string[];
  truncatedFiles: string[];
  fieldSuggestions?: FieldSuggestion[];
}

export interface TravelResult {
  distanceMeters: number;
  durationSeconds: number;
  mapsUrl: string;
  warning?: string;
  fromCache: boolean;
}

export interface KnowledgeCitationItem {
  id: string;
  documentVersion: number;
  page: number | null;
  statement: string;
  quote: string;
  document: { id: string; filename: string; version: number };
}

export interface AiUsageBucket {
  runs: number;
  inputTokens: number;
  outputTokens: number;
  estimatedUsd: number;
}

export interface AiUsageSummary {
  days: number;
  total: AiUsageBucket;
  errors: number;
  byOperation: Array<AiUsageBucket & { key: string }>;
  byModel: Array<AiUsageBucket & { key: string }>;
  byCase: Array<AiUsageBucket & { caseId: string; ownRef: string | null; title: string | null }>;
}

export interface KnowledgeFlagItem {
  type: 'CONFLICT' | 'MISSING';
  description: string;
}

export interface KnowledgeItem {
  document?: { id: string; filename: string; version: number } | null;
  id: string;
  title: string;
  summary: string;
  category: string;
  createdAt: string;
  case: { id: string; ownRef: string; title: string };
  createdBy: { firstName: string; lastName: string };
  reviewedBy?: { firstName: string; lastName: string } | null;
  reviewedAt?: string | null;
  flags?: KnowledgeFlagItem[] | null;
  citations?: KnowledgeCitationItem[];
}

export interface DateSuggestionItem {
  id: string;
  caseId: string;
  documentId?: string | null;
  label: string;
  suggestedDate: string;
  eventType: 'COURT_DATE' | 'CLIENT_MEETING' | 'DEADLINE' | 'OTHER';
  /** Only DOCUMENT suggestions quote a source; a rule-derived date has none. */
  sourceExcerpt: string | null;
  source: 'DOCUMENT' | 'RULE' | 'EMAIL' | 'MCP';
  emailMessageId?: string | null;
  deadlineRule?: { label: string; trigger: DeadlineTriggerValue } | null;
  status: 'PENDING' | 'CONFIRMED' | 'DISMISSED';
  calendarEventId?: string | null;
  /** RULE only: the due year has fewer than 19 holidays configured — check the date by hand. */
  holidayDataIncomplete?: boolean;
  /** Gregorian year of the due date (Bangkok). */
  dueYear?: number;
  createdAt: string;
  updatedAt: string;
}

export type AiTrayCard =
  | { type: 'UNREAD_DOCUMENTS'; caseId: string; caseTitle: string; caseRef: string | null;
      documents: { id: string; filename: string; createdAt: string }[] }
  | { type: 'PENDING_DATES'; caseId: string; caseTitle: string; caseRef: string | null; count: number };

export type DeadlineTriggerValue = import('@lawfirm/shared').DeadlineTrigger;

export interface DocumentVersionItem {
  id: string;
  version: number;
  filename: string;
  mimeType: string;
  status: 'DRAFT' | 'WAITING_REVIEW' | 'RETURNED_FOR_CHANGES' | 'APPROVED' | 'SUPERSEDED';
  notes: string | null;
  createdById: string | null;
  createdAt: string;
}

export interface EmailTemplateInput {
  name: string;
  subject: string;
  body: string;
}
export interface EmailTemplate extends EmailTemplateInput {
  id: string;
  builtIn: boolean;
}
export interface EmailTemplateVariable {
  key: string;
  label: string;
  example: string;
}
export interface RenderedEmailTemplate {
  subject: string;
  body: string;
  missing: Array<{ key: string; label: string }>;
}

export interface DocumentItem {
  id: string;
  filename: string;
  mimeType: string;
  version: number;
  /** หมวดเอกสาร — ค่าจาก DocumentCategory, ค่าเริ่มต้นคือ OTHER (ไม่ใช่ null) */
  category?: string;
  documentDate?: string | null;
  tags?: string[];
  visibleToClient: boolean;
  createdAt: string;
  uploadedBy?: { firstName: string; lastName: string } | null;
  uploadedByContact?: { name: string } | null;
  versions?: DocumentVersionItem[];
}

export interface DriveItemView {
  id: string;
  name: string;
  isFolder: boolean;
  size: number | null;
  webUrl: string;
  lastModifiedDateTime: string;
  lastModifiedBy: string | null;
  mimeType: string | null;
}

export interface CaseDriveListing {
  state: 'NO_LINK' | 'OK' | 'DISCONNECTED' | 'ERROR';
  message: string | null;
  link: { id: string; displayPath: string; linkedBy: string | null; isMine: boolean } | null;
  items: DriveItemView[];
}

export interface DrivePickerItem {
  id: string;
  driveId: string;
  name: string;
  webUrl: string;
  parentId?: string;
}

export interface DriveSiteItem {
  id: string;
  displayName: string;
  webUrl: string;
}

export interface DriveLibraryItem {
  id: string;
  name: string;
  driveType: string;
  webUrl: string;
}

export interface DocumentOfficeLinkView {
  documentId: string;
  webUrl: string;
  uploadedVersion: number;
  lastModifiedDateTime: string | null;
  hasNewerEdits: boolean;
  error: string | null;
}

export interface ConnectionCaseLinkSummary {
  caseLinks: number;
  caseCount: number;
  officeDocuments: number;
  driveFolders: Array<{ linkId: string; caseId: string; ownRef: string; caseTitle: string; displayPath: string }>;
}

/** AI suggestion that an intake file matches an expected-document checklist label. */
export interface ChecklistClassificationSuggestion {
  documentId: string;
  filename: string;
  label: string;
  source: 'ai';
  sourceExcerpt: string;
}

export interface DocumentPublicationEntry {
  id: string;
  documentId: string;
  publishedAt: string;
  unpublishedAt: string | null;
  title?: string | null;
  summary?: string | null;
  documentVersion: { version: number };
}

export interface DocumentTemplateItem {
  id: string;
  name: string;
  description?: string | null;
}

export interface PleadingCitation {
  n: number;
  documentId: string;
  filename: string;
  pageStart: number | null;
  snippet: string;
}

export interface PleadingDraftItem {
  id: string;
  kind: string;
  instructions: string | null;
  bodyText: string;
  citations: PleadingCitation[];
  unsupportedParagraphs: number[];
  status: 'DRAFT' | 'APPROVED';
  documentId: string | null;
  createdAt: string;
}

export interface TimeEntryItem {
  viaAi?: boolean;
  id: string;
  hours: number;
  rate: number;
  description?: string;
  date: string;
  user: { id: string; firstName: string; lastName: string };
  invoiceId?: string | null;
  billable?: boolean;
  writtenOffAt?: string | null;
  writtenOffBy?: { id: string; firstName: string; lastName: string } | null;
  writeOffReason?: string | null;
}

export interface TimeEntryInput {
  hours: number;
  rate?: number;
  description?: string;
  date?: string;
  billable?: boolean;
}

export interface TimeSuggestion {
  sourceKey: string;
  source: 'event' | 'task' | 'review' | 'messages' | 'email';
  caseId: string;
  caseRef: string | null;
  description: string;
  hours: number | null;
  date: string;
}

export interface ConfirmTimeEntryInput {
  caseId: string;
  hours: number;
  description: string;
  date: string;
  sourceKey?: string;
  billable?: boolean;
}

export interface FirmTimesheetEntry {
  viaAi?: boolean;
  id: string;
  date: string;
  hours: number;
  rate: number;
  description: string | null;
  billable: boolean;
  caseId: string;
  caseRef: string | null;
  userId: string;
  userName: string;
  invoiced: boolean;
  writtenOff: boolean;
}

export interface FirmTimesheetTotal {
  userId: string;
  userName: string;
  hours: number;
  billableHours: number;
}

export interface FirmTimesheetResponse {
  entries: FirmTimesheetEntry[];
  totals: FirmTimesheetTotal[];
}

export interface InvoiceItem {
  id: string;
  invoiceNumber: string;
  status: string;
  /** ยอดสุทธิหลังหักส่วนลดแล้ว */
  /** ยอดค้างหลังหักเงินที่เคลียร์แล้วและหัก ณ ที่จ่าย (มีในรายการใบแจ้งหนี้ของคดี) */
  outstanding?: number;
  totalAmount: number;
  discountAmount?: number;
  discountReason?: string | null;
  /** ลูกค้าที่ถูกวางบิล — ว่างได้ในใบเก่าที่ออกก่อนแยกลูกค้าออกจากลูกความ */
  billToCustomer?: { id: string; name: string } | null;
}

export interface InvoicePrintData {
  templateSnapshot?: { layout: TemplateLayout; logoKey: string | null } | null;
  id: string;
  invoiceNumber: string;
  status: string;
  totalAmount: number;
  discountAmount?: number;
  discountReason?: string | null;
  issuedAt: string | null;
  dueAt: string | null;
  lineItems: { description: string; quantity: number; unitPrice: number; amount: number; taxClass: 'LITIGATION_EXEMPT' | 'ADVISORY_VAT' | 'DISBURSEMENT' }[];
  timeEntries: { description?: string | null; hours: number; rate: number; amount: number }[];
  expenses: { description: string; amount: number }[];
  billToCustomer?: {
    id: string;
    name: string;
    taxId?: string | null;
    branch?: string | null;
    address?: string | null;
    billingEmail?: string | null;
    billingPhone?: string | null;
  } | null;
  case?: { ownRef: string; title: string } | null;
  intake?: { title: string | null } | null;
}

export interface InvoiceDraft {
  timeEntries: {
    id: string;
    date: string;
    description?: string | null;
    hours: number;
    rate: number;
    amount: number;
    userName: string;
  }[];
  expenses: { id: string; date: string; description: string; category?: string | null; amount: number }[];
  /** ค่าจ้างที่ตกลงไว้กับคดี ใช้ตั้งต้นเมื่อยังไม่มีบันทึกเวลา */
  agreedFee: number | null;
}

export interface CreateInvoiceInput {
  milestoneLines?: { id: string; description?: string; sortOrder?: number }[];
  templateId?: string;
  lineItems?: { description: string; quantity: number; unitPrice: number; taxClass?: 'LITIGATION_EXEMPT' | 'ADVISORY_VAT' | 'DISBURSEMENT'; sortOrder?: number }[];
  timeEntryLines?: { id: string; description?: string; taxClass?: 'LITIGATION_EXEMPT' | 'ADVISORY_VAT' | 'DISBURSEMENT'; sortOrder?: number }[];
  expenseLines?: { id: string; description?: string; taxClass?: 'LITIGATION_EXEMPT' | 'ADVISORY_VAT' | 'DISBURSEMENT'; sortOrder?: number }[];
  timeEntryIds?: string[];
  expenseIds?: string[];
  /** ใบที่ออกเปล่าไม่มีงานให้อ้างลูกค้า จึงระบุตรง ๆ */
  billToCustomerId?: string;
  dueAt?: string;
  /** แบ่งบิลหลายราย — ไม่ส่งมาจะใช้ลูกค้าของคดีตามสัดส่วนที่บันทึกไว้ */
  splits?: { customerId: string; sharePercent: number }[];
  /** ส่วนลดทั้งใบ — ใบที่แบ่งผู้จ่ายหลายรายตั้งตอนออกไม่ได้ ต้องตั้งรายใบทีหลัง */
  discountAmount?: number;
  discountReason?: string;
}

export interface PortalSubmissionStaffEntry {
  id: string;
  referenceNumber: string;
  title: string;
  detail: string;
  submittedAt: string;
  urgencyFlag: boolean;
  clientContact: { name: string; email: string | null };
  client: { name: string };
}

export interface ContactCaseAccessEntry {
  id: string;
  caseId: string;
  clientContactId: string;
  grantedAt: string;
  startDate?: string;
  endDate: string | null;
  revokedAt: string | null;
  notes?: string | null;
  clientContact: { name: string; email: string | null };
}

export interface ClosingEmailDraft {
  id: string;
  caseId: string;
  subject: string;
  bodyText: string;
  recipientKind: 'CLIENT' | 'CUSTOMER';
  recipientClientId: string | null;
  recipientClient?: { id: string; name: string; contacts?: { id: string; name: string; email: string | null; isPrimary: boolean }[] } | null;
  selectedActivityIds: string[];
  missingDataNotes: string[];
  status: 'DRAFT' | 'APPROVED';
  sentAt?: string | null;
  sentTo?: string[];
  createdAt: string;
}
