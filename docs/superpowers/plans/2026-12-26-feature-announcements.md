# Feature announcements Implementation Plan

**Goal:** a superadmin writes one announcement and each eligible member sees it once, on web or mobile.

**Architecture:** shared types and validation (`packages/shared/src/announcement.ts`, done), a NestJS `announcements` module, a web popup plus a superadmin tab, and a mobile bottom sheet. The server decides who may see what; clients only pick the moment.

**Tech Stack:** NestJS + Prisma + jest, Next.js 15 + node:test, Expo + node:test.

**Spec:** `docs/superpowers/specs/2026-12-26-feature-announcements-design.md`
**UI target:** `docs/design/2026-12-26-feature-announcements/` (match exactly).

## Global Constraints
- Seen once per person across devices; at most one per Bangkok day; oldest `startsOn` first.
- Title max 60, body max 160, image PNG/JPEG/WebP max 2 MB.
- Buttons are "ปิด" and "ลองใช้เลย". Labels stay on one line, targets at least 44px, Lucide icons only.
- Never `prisma migrate dev` and never a shadow database. No new dependencies.

## Review Focus
- Two devices open at once: a second `seen` must not fail (Task 1).
- Image upload fails after the draft is saved: the text stays and nothing goes live (Task 2).
- Slow network: the popup must not land on a dialog, a form or another page (Tasks 2, 3).
- Logout or account switch while a request is in flight: nothing appears for the wrong person (Tasks 2, 3).
- Broken image: the popup still shows text and both buttons (Tasks 2, 3).

### Task 1 [Sol]: API
**Files:** create `apps/api/src/announcements/{announcements.module,announcements.controller,announcements.service,announcements.service.spec,announcements.controller.spec}.ts`, `dto/announcement.dto.ts`, `apps/api/prisma/migrations/20261226100000_announcements/migration.sql`; modify `apps/api/prisma/schema.prisma`, `apps/api/src/app.module.ts`.
**Produces:** the spec's routes, returning `NextAnnouncementResponse`, `AdminAnnouncement`, `AdminAnnouncement[]`; validation failure is 400 `{ message, errors: AnnouncementErrors }`.
- [ ] Failing tests: each eligibility rule, one per Bangkok day, order, idempotent seen, seen refused (404) for an ineligible or unpublished id, guards, validation, image content check, storage cleanup.
- [ ] Implement; tests pass; migration equals the schema-to-schema diff.

### Task 2 [Astra]: web
**Files:** create `apps/web/src/components/announcements/{AnnouncementDialog,AnnouncementPopup}.tsx`, `announcement-logic.ts` + test, `apps/web/src/components/superadmin/{AnnouncementsPanel,AnnouncementEditor}.tsx`; modify `apps/web/src/lib/api.ts`, `AppShell.tsx`, `superadmin/page.tsx`, `lib/i18n/dashboard.ts`.
- [ ] Failing tests for `isAnnouncementHome(pathname)` and `canShowAnnouncement(...)`; implement; match the four web scenes.

### Task 3 [Astra]: mobile
**Files:** create `apps/mobile/src/api/announcements.ts`, `src/components/announcements/{AnnouncementHost,AnnouncementSheet}.tsx`, `src/lib/prompt-slot.ts` + `prompt-slot.test.mjs`; modify `app/_layout.tsx`, `src/components/feedback/PageFeedbackHost.tsx`, `package.json` (test list only).
**Produces:** `claimPrompt(owner: string): boolean`, `releasePrompt(owner: string): void`, so only one prompt is ever up.
- [ ] Failing slot tests; implement; match `mobile-popup-390.png`.

### Task 4 [Claude, Terra, Cursor]
- [ ] Integrate, wider tests, typecheck, builds, click-through against the mockups, independent review.
