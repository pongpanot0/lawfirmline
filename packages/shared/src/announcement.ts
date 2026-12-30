import { FirmRole } from './firm-role';

export const ANNOUNCEMENT_TITLE_MAX = 60;
export const ANNOUNCEMENT_BODY_MAX = 160;
export const ANNOUNCEMENT_PATH_MAX = 200;
export const ANNOUNCEMENT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
/** Default run: the start day and the 30 days after it. */
export const ANNOUNCEMENT_DEFAULT_DAYS = 30;
/** EXTERNAL never sees announcements, so it is not offered as an audience. */
export const ANNOUNCEMENT_ROLES = [
  FirmRole.OWNER, FirmRole.SENIOR_LAWYER, FirmRole.OFFICE_MANAGER, FirmRole.LAWYER, FirmRole.ASSISTANT,
] as const;

export type AnnouncementPlatform = 'web' | 'ios' | 'android';
export type AnnouncementStatus = 'DRAFT' | 'SCHEDULED' | 'LIVE' | 'ENDED';

/** What the superadmin editor sends. Days are Bangkok calendar days, `YYYY-MM-DD`, both inclusive. */
export interface AnnouncementInput {
  title: string;
  body: string;
  showWeb: boolean;
  showMobile: boolean;
  webPath: string | null;
  mobilePath: string | null;
  minMobileVersion: string | null;
  /** Empty = everyone in the firm except EXTERNAL. */
  roles: FirmRole[];
  startsOn: string;
  endsOn: string;
  /** false saves a draft, and takes a live announcement down. */
  publish: boolean;
}

export interface AdminAnnouncement extends Omit<AnnouncementInput, 'publish'> {
  id: string;
  status: AnnouncementStatus;
  /** API-relative, e.g. `/announcements/<id>/image?v=<n>`. */
  imageUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What a signed-in member's popup needs. */
export interface AnnouncementPopupData {
  id: string;
  title: string;
  body: string;
  imageUrl: string | null;
  path: string;
}
export interface NextAnnouncementResponse {
  announcement: AnnouncementPopupData | null;
}

export type AnnouncementErrors = Partial<Record<keyof AnnouncementInput, string>>;

/** An in-app route: one leading slash, no scheme, host, backslash or whitespace. */
export function isAppPath(value: string): boolean {
  return value.length <= ANNOUNCEMENT_PATH_MAX && /^\/(?!\/)[^\s\\]*$/.test(value);
}

const VERSION = /^\d{1,5}(\.\d{1,5}){0,2}$/;
export function isAppVersion(value: string): boolean {
  return VERSION.test(value);
}

/** True when `version` is at least `minimum`. An unreadable version never qualifies. */
export function meetsMinVersion(version: string | null | undefined, minimum: string | null): boolean {
  if (!minimum) return true;
  if (!version || !isAppVersion(version) || !isAppVersion(minimum)) return false;
  const have = version.split('.').map(Number);
  const need = minimum.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const diff = (have[i] ?? 0) - (need[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return true;
}

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** `today` is a Bangkok day. */
export function announcementStatus(
  row: { published: boolean; startsOn: string; endsOn: string },
  today: string,
): AnnouncementStatus {
  if (!row.published) return 'DRAFT';
  if (today < row.startsOn) return 'SCHEDULED';
  return today > row.endsOn ? 'ENDED' : 'LIVE';
}

/** One rule set for the editor and the API. Drafts may be incomplete; anything filled in must still be valid. */
export function validateAnnouncement(input: AnnouncementInput): AnnouncementErrors {
  const errors: AnnouncementErrors = {};
  const { publish } = input;
  if (input.title.trim().length > ANNOUNCEMENT_TITLE_MAX) errors.title = `ชื่อประกาศต้องไม่เกิน ${ANNOUNCEMENT_TITLE_MAX} ตัวอักษร`;
  else if (publish && !input.title.trim()) errors.title = 'กรอกชื่อประกาศก่อนเผยแพร่';
  if (input.body.trim().length > ANNOUNCEMENT_BODY_MAX) errors.body = `รายละเอียดต้องไม่เกิน ${ANNOUNCEMENT_BODY_MAX} ตัวอักษร`;
  else if (publish && !input.body.trim()) errors.body = 'กรอกรายละเอียดก่อนเผยแพร่';
  if (publish && !input.showWeb && !input.showMobile) errors.showWeb = 'เลือกอย่างน้อยหนึ่งที่ก่อนเผยแพร่';
  for (const [shown, key] of [[input.showWeb, 'webPath'], [input.showMobile, 'mobilePath']] as const) {
    const path = input[key];
    if (path && !isAppPath(path)) errors[key] = 'ใส่เฉพาะที่อยู่หน้าในแอป ขึ้นต้นด้วย / เช่น /team-week';
    else if (publish && shown && !path) errors[key] = 'ใส่หน้าที่จะเปิดก่อนเผยแพร่';
  }
  if (input.minMobileVersion && !isAppVersion(input.minMobileVersion)) errors.minMobileVersion = 'ใส่เลขรุ่น เช่น 0.1.4';
  if (input.roles.some((role) => !(ANNOUNCEMENT_ROLES as readonly FirmRole[]).includes(role))) errors.roles = 'เลือกตำแหน่งจากรายการ';
  if (!isDay(input.startsOn)) errors.startsOn = 'เลือกวันเริ่ม';
  if (!isDay(input.endsOn)) errors.endsOn = 'เลือกวันสิ้นสุด';
  else if (!errors.startsOn && input.endsOn < input.startsOn) errors.endsOn = 'วันสิ้นสุดต้องไม่อยู่ก่อนวันเริ่ม';
  return errors;
}
