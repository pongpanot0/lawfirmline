# Seven Features Implementation Plan

> **For agentic workers:** implement only the task named in your brief. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Build features 1, 2, 4, 5, 6, 7 and 8 of the approved spec in one branch and one PR.

**Architecture:** One additive migration and shared types come first. Each feature then extends the service that already owns its rule (CourtDayService, CalendarService, CollectionsService, SubscriptionService, document intelligence). Web screens match the approved mockups.

**Tech Stack:** NestJS + Prisma 6 (`apps/api`), Next.js (`apps/web`), `packages/shared`, LINE Messaging API, Stripe, OpenAI vision. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-26-seven-features-design.md` (Thai). Mockups: `docs/design/2026-12-26-seven-features/`.

## Global Constraints

- AI runs only after the user presses a button. Nothing AI reads is saved before the user confirms it.
- Every query is scoped by `firmId`; case data goes through `CaseAccessService.getCaseFilterForUser` or `CaseAccessGuard`.
- Any balance or managed-event write runs in one transaction that locks the parent `Case` row first. Lock order: `Case`, then `Invoice`.
- User-facing text is Thai, short and plain. LINE uses ครับ, the web does not.
- LINE messages with case data go to 1:1 chats only.
- Schema, migration and `packages/shared` are owned by the coordinator. Workers report a needed change; they do not make it.
- Times shown to people are Asia/Bangkok; years are Buddhist in Thai text.

## Review Focus

1. The LINE platform delivers the same webhook twice: one hearing, one result, no second AI charge.
2. A lawyer loses access to a case between the prompt and the tap: the tap is refused and leaks no case detail.
3. A calendar feed whose owner left the firm or was deactivated: 404, same body as an unknown token.
4. Back-dated client money that would make the balance negative on that date: refused with a clear message.
5. A notice with a Buddhist year, Thai digits or no time: right date, and no invented time.

## Task 1: Schema and contracts — [Claude]

Files: `schema.prisma`, `migrations/20261226100000_seven_features`, `packages/shared/src/{client-money,enforcement,referral}.ts`.
- [x] Migration applies on an empty database. Shared package builds.

## Task 2: LINE photo to hearing (1) and result after court (4) — [Sol]

**Create** in `apps/api/src`:
- `intelligence/hearing-notice-extraction.service.ts` + spec: `extract(image: { buffer: Buffer; contentType: string }): Promise<HearingNotice | null>` exactly as in the spec. Follow `receipt-extraction.service.ts`.
- `notifications/line-conversation/flows/line-date-photo-flow.service.ts` + spec
- `notifications/line-conversation/flows/line-court-result-flow.service.ts` + spec
- `calendar/court-outcome-prompt.scheduler.ts` + spec

**Modify:** `line-bot-router.service.ts`, the conversation types and store, `date-parse.util.ts` only if Thai digits fail, the owning modules, and existing specs of touched files.

**Rules beyond the spec**
- Case number matching normalises Thai digits, spaces and dots, and compares prefix, running number and year. One accessible match is proposed; more are listed; none asks for a search.
- A stale tap never writes: the session's `messageId` or `eventId` must match the postback or the button does nothing except reply that the step has expired.
- The scheduler claims with `updateMany({ where: { id, outcomeAskedAt: null } })` before pushing and releases the claim only when the push fails. Cron `0 16 * * 1-5`, `Asia/Bangkok`; skip Thai public holidays with the existing helper; those events are asked on the next working day, within the 4-day window.
- Only people with a linked LINE account are asked. If nobody responsible has one, leave `outcomeAskedAt` null.
- Saving uses `CourtDayService.get`, `save`, `get`, `complete`; a version conflict restarts the confirm step.

**Tests must prove:** no AI call before the tap; group photo stays silent; receipt step still wins; no credit left gives a clear reply and no AI call; พ.ศ. 2570 becomes 2027; missing time asks; duplicate hearing is not created; user without access cannot open the flow; two overlapping scheduler runs push once; existing court-day state survives; a client draft is made and nothing is sent to a client.

## Task 3: Calendar feed (2) — [Sol]

**Create** `apps/api/src/calendar/calendar-feed.{controller,service}.ts` + specs. Endpoints and fields exactly as in the spec, types from `packages/shared/src/referral.ts` (`CalendarFeedStatus`). **Modify** `common/**/error-capture.ts` to redact the token from any `/calendar-feed/<token>` path.
- `TEAM` needs a plan that sells team dates: `PLAN_CONFIG[plan].maxUsers > 1`, or no plan on record. POST with `TEAM` below that is refused with `PLAN_FEATURE_LOCKED`.
- ICS text escapes `\ ; ,` and newlines, folds lines at 75 octets without splitting a UTF-8 character, uses CRLF, `DTSTART`/`DTEND` in UTC and `UID:<eventId>@samnuan`.
- `lastFetchedAt` is written at most once per 5 minutes.

## Task 4: Referral (5) — [Claude]

`apps/api/src/saas/referral.service.ts` + spec, referral routes on the existing subscription and platform-admin controllers, `ref` on `RegisterDto`, `settle(firmId)` after every paid Stripe event.

## Task 5: Client money (6) — [Claude]

`apps/api/src/billing/client-money.{controller,service}.ts` + spec, `recordPaymentInTransaction` extracted in `collections.service.ts`, `unbilledExpenseWhere` gains `clientMoneyEntryId: null`.

## Task 6: Enforcement (7) and e-Filing fields (8) — [Sol]

**Create** `apps/api/src/cases/enforcement.{controller,service}.ts`, DTO and specs. Response type `EnforcementView`. Follow `court-workflow.service.ts` for the case lock, access and `caseFeed.log`.
- Managed event titles: `สืบทรัพย์รอบถัดไป` and `ติดตามทรัพย์: <ชนิด> <รายละเอียด ย่อ 60 ตัว>`. Clearing a date, or a status of `SOLD` or `RELEASED`, removes the event. Deleting an asset removes its event and keeps recoveries.

**Modify** `intelligence/document-intelligence.service.ts` (+ specs): suggestible fields `blackCaseNumber`, `redCaseNumber`, `filedAt`, `plaintiffNames`, `defendantNames`. Names are one string joined by newline. Dates normalise to `YYYY-MM-DD` from Buddhist or Thai-digit text; a value that does not appear in its quoted source is dropped.
- `GET /cases/lookup-number?number=` returns `{ id, ownRef, title }[]`, accessible cases only, same normalisation as Task 2.

## Task 7: Screens — [Astra], one run each, mockup is the 1:1 target

8 e-Filing card on `/cases/new`; 6 client money card, dialogs and print statement; 7 enforcement card and dialogs; 2 calendar card in settings; 5 referral card, register line and superadmin list.

## Task 8: Integrate — [Claude]

API and web tests, typecheck, production builds, security review of 2, 5 and 6, Terra click-through per page, one PR.
