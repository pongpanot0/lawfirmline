export const REFERRAL_REWARD_MONTHS = 2;

export const REFERRAL_STATUSES = ['SIGNED_UP', 'PAID', 'APPROVED', 'REJECTED'] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

/** What the referring firm's owner sees. */
export interface ReferralOverview {
  code: string;
  url: string;
  items: {
    id: string;
    firmName: string;
    status: ReferralStatus;
    createdAt: string;
    /** When the referring firm actually received its months. */
    rewardedAt: string | null;
  }[];
}

/** One row in the platform admin's review list. */
export interface ReferralReviewRow {
  id: string;
  status: ReferralStatus;
  paidAt: string | null;
  createdAt: string;
  referrer: { firmId: string; firmName: string; ownerEmail: string | null; rewardedAt: string | null };
  referred: { firmId: string; firmName: string; ownerEmail: string | null; rewardedAt: string | null };
  /** A card credit was reserved but Stripe never confirmed it. */
  needsCheck: boolean;
}

export const CALENDAR_FEED_SCOPES = ['MINE', 'TEAM'] as const;
export type CalendarFeedScope = (typeof CALENDAR_FEED_SCOPES)[number];

export interface CalendarFeedStatus {
  active: boolean;
  scope: CalendarFeedScope;
  createdAt: string | null;
  lastFetchedAt: string | null;
  teamAllowed: boolean;
}
