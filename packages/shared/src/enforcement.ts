export const ENFORCEMENT_ASSET_KINDS = ['LAND', 'CONDO', 'VEHICLE', 'BANK_ACCOUNT', 'SALARY', 'SHARES', 'OTHER'] as const;
export type EnforcementAssetKind = (typeof ENFORCEMENT_ASSET_KINDS)[number];
export const ENFORCEMENT_ASSET_KIND_LABELS: Record<EnforcementAssetKind, string> = {
  LAND: 'ที่ดิน',
  CONDO: 'ห้องชุด',
  VEHICLE: 'รถยนต์',
  BANK_ACCOUNT: 'บัญชีเงินฝาก',
  SALARY: 'เงินเดือน',
  SHARES: 'หุ้น',
  OTHER: 'ทรัพย์อื่น',
};

export const ENFORCEMENT_ASSET_STATUSES = ['FOUND', 'REQUESTED', 'SEIZED', 'SOLD', 'RELEASED'] as const;
export type EnforcementAssetStatus = (typeof ENFORCEMENT_ASSET_STATUSES)[number];
export const ENFORCEMENT_ASSET_STATUS_LABELS: Record<EnforcementAssetStatus, string> = {
  FOUND: 'พบแล้ว',
  REQUESTED: 'ยื่นคำขอแล้ว',
  SEIZED: 'ยึดหรืออายัดแล้ว',
  SOLD: 'ขายแล้ว',
  RELEASED: 'ถอนแล้ว',
};

/** All dates are YYYY-MM-DD. */
export interface EnforcementAssetView {
  id: string;
  kind: EnforcementAssetKind;
  description: string;
  estimatedValue: number | null;
  status: EnforcementAssetStatus;
  nextAt: string | null;
  note: string | null;
}

export interface EnforcementRecoveryView {
  id: string;
  amount: number;
  receivedAt: string;
  assetId: string | null;
  note: string | null;
  createdByName: string;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface EnforcementView {
  /** Stage is ENFORCEMENT, or a judgment amount is recorded, and we do not act for the defendant. */
  visible: boolean;
  /** Amount from the highest court level that has one; null when none is recorded. */
  judgmentAmount: number | null;
  recovered: number;
  /** null when judgmentAmount is null; never below zero. Excludes interest and costs. */
  remaining: number | null;
  decreeAt: string | null;
  writAt: string | null;
  officeFiledAt: string | null;
  officeName: string | null;
  officeFileNo: string | null;
  nextSearchAt: string | null;
  assets: EnforcementAssetView[];
  /** Newest first. */
  recoveries: EnforcementRecoveryView[];
}
