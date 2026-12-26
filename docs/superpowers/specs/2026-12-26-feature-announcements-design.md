# ป๊อปอัปประกาศฟีเจอร์ใหม่ (web + mobile)

**Status:** approved 2026-12-26, including the mockup in `docs/design/2026-12-26-feature-announcements/`.

## Intent
Firms that already use Samnuan should notice new features and try them. The operator writes an announcement once, in the superadmin console, and it appears on web and mobile without a deploy.

**Goals:** self-service authoring (text, image, start date); one content set for both platforms; each person sees an announcement once across devices.

**Non-goals:** archive page of past announcements, click statistics, per-firm targeting, push/LINE/email, automatic AI copy.

**Failure looks like:** a popup during court work or form filling, the same popup twice, or a button leading to a screen the person cannot open.

## Approaches
1. Content in code: least work, but every wording fix needs a deploy.
2. **Superadmin + database (picked by the owner):** needs a table, image upload and an editor; no deploy per announcement.
3. Third-party tool: rejected, sends user data out and adds a subscription.

## Behaviour
- Web: centred dialog. Mobile: bottom sheet. Image (optional), "ใหม่", title, 1-2 lines, "ปิด" and "ลองใช้เลย".
- The secondary button says "ปิด", not "ไว้ทีหลัง": the popup does not come back.
- Appears only on the home screen (web `/dashboard` and `/my-day`, mobile first tab), after a short settle delay, never over another dialog, tour, walkthrough or feedback prompt. The feedback prompt stays quiet for that visit.
- At most one announcement per person per Bangkok day, oldest start date first.
- Not shown to: EXTERNAL members, roles outside the chosen audience, people whose account was created after the start date, mobile apps below the minimum version.
- Seen is recorded when the popup is displayed. A failed request never blocks the page: no popup.
- No price or renewal wording in mobile announcements (App Store anti-steering); the editor says so.

## Data
`Announcement`: id, title (max 60), body (max 160), imagePath?, imageMime?, webPath?, mobilePath?, showWeb, showMobile, minMobileVersion?, roles FirmRole[] (empty = all staff), startsOn, endsOn (inclusive Bangkok days, default start + 30 days), publishedAt? (null = draft), createdById, createdAt, updatedAt.

`AnnouncementSeen`: announcementId + userId (primary key), seenAt; both cascade on delete.

Status is derived: ร่าง / ตั้งเวลาไว้ / กำลังแสดง / จบแล้ว.

## API contract
| Route | Who | Result |
|---|---|---|
| `GET /announcements/next?platform=web\|ios\|android&appVersion=` | signed-in staff | `{ announcement: { id, title, body, imageUrl, path } \| null }` |
| `POST /announcements/:id/seen` | signed-in staff | 204, idempotent; only for an announcement this person is eligible for |
| `GET /announcements/:id/image` | public; the id is an unguessable UUID, so drafts are served too and the editor can preview them | image, `nosniff` |
| `GET/POST /platform/announcements`, `PATCH/DELETE /platform/announcements/:id` | platform admin | list, create, edit, delete |
| `POST/DELETE /platform/announcements/:id/image` | platform admin | PNG/JPEG/WebP, max 2 MB, checked by content |

Paths must be in-app paths: start with a single `/`, no scheme or host. The server enforces every eligibility rule; clients only decide the moment. All routes work for read-only (expired) firms.

## Builder's calls
- The edit screen adds "หยุดแสดง" (back to draft) and "ลบประกาศ" (asks first), which the mockup lacks.
- Types and validation live in `packages/shared/src/announcement.ts`, used by the API, web and mobile.
- Images go through `FileStorageService` without a firm owner, so they use no firm's quota.
- Superadmin gets one more tab, "ประกาศ", in its own component. Another open branch also edits `superadmin/page.tsx` and `schema.prisma` (referral review): keep our changes there minimal and merge as a union.
- Mobile needs one app update to gain the popup.

## Checks
API unit tests for each eligibility rule, once-per-day, seen idempotency, path validation, image type and admin guard; web and mobile tests for display timing; click-through on web; visual comparison with the approved mockup.
