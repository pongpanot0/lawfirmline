# Feature announcements (2026-12-26)

A popup that tells existing users about new features, written once in superadmin (tab ประกาศ) and shown on web and mobile.

- Spec, plan, approved mockups: `docs/superpowers/specs/2026-12-26-feature-announcements-design.md`, `docs/superpowers/plans/2026-12-26-feature-announcements.md`, `docs/design/2026-12-26-feature-announcements/`
- Shared contract and validation: `packages/shared/src/announcement.ts`
- API: `apps/api/src/announcements/`, migration `20261226100000_announcements`
- Web: `apps/web/src/components/announcements/`, `apps/web/src/components/superadmin/Announcement{sPanel,Editor}.tsx`
- Mobile: `apps/mobile/src/components/announcements/`, `apps/mobile/src/lib/prompt-slot.ts`

Rules: home page only, one announcement per person per Bangkok day, never the same one twice, not for accounts created on or after the start day, not for EXTERNAL. The mobile text must not mention prices or renewals (App Store).

To go live: the API and web need a `prod-*` tag (the migration runs on boot). Mobile users see it only after an app update that contains this code.
