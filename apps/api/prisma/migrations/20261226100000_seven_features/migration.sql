-- CreateEnum
CREATE TYPE "CalendarFeedScope" AS ENUM ('MINE', 'TEAM');

-- CreateEnum
CREATE TYPE "ReferralStatus" AS ENUM ('SIGNED_UP', 'PAID', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ClientMoneyKind" AS ENUM ('DEPOSIT', 'EXPENSE', 'INVOICE', 'REFUND');

-- CreateEnum
CREATE TYPE "EnforcementAssetKind" AS ENUM ('LAND', 'CONDO', 'VEHICLE', 'BANK_ACCOUNT', 'SALARY', 'SHARES', 'OTHER');

-- CreateEnum
CREATE TYPE "EnforcementAssetStatus" AS ENUM ('FOUND', 'REQUESTED', 'SEIZED', 'SOLD', 'RELEASED');

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'CLIENT_MONEY';

-- AlterTable
ALTER TABLE "Firm" ADD COLUMN     "referralCode" TEXT;

-- AlterTable
ALTER TABLE "CalendarEvent" ADD COLUMN     "outcomeAskedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "clientMoneyEntryId" TEXT;

-- CreateTable
CREATE TABLE "CalendarFeed" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "firmId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "scope" "CalendarFeedScope" NOT NULL DEFAULT 'MINE',
    "lastFetchedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CalendarFeed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Referral" (
    "id" TEXT NOT NULL,
    "referrerFirmId" TEXT NOT NULL,
    "referredFirmId" TEXT NOT NULL,
    "status" "ReferralStatus" NOT NULL DEFAULT 'SIGNED_UP',
    "paidAt" TIMESTAMP(3),
    "referredRewardAt" TIMESTAMP(3),
    "referrerRewardAt" TIMESTAMP(3),
    "referredCreditId" TEXT,
    "referrerCreditId" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Referral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientMoneyEntry" (
    "id" TEXT NOT NULL,
    "firmId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "kind" "ClientMoneyKind" NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "occurredAt" DATE NOT NULL,
    "method" "PaymentMethod",
    "note" TEXT,
    "invoicePaymentId" TEXT,
    "createRequestId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "ClientMoneyEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Enforcement" (
    "caseId" TEXT NOT NULL,
    "decreeAt" DATE,
    "writAt" DATE,
    "officeFiledAt" DATE,
    "officeName" TEXT,
    "officeFileNo" TEXT,
    "nextSearchAt" DATE,
    "searchEventId" TEXT,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Enforcement_pkey" PRIMARY KEY ("caseId")
);

-- CreateTable
CREATE TABLE "EnforcementAsset" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "kind" "EnforcementAssetKind" NOT NULL,
    "description" TEXT NOT NULL,
    "estimatedValue" DECIMAL(15,2),
    "status" "EnforcementAssetStatus" NOT NULL DEFAULT 'FOUND',
    "nextAt" DATE,
    "calendarEventId" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EnforcementAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnforcementRecovery" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "assetId" TEXT,
    "amount" DECIMAL(15,2) NOT NULL,
    "receivedAt" DATE NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "EnforcementRecovery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CalendarFeed_tokenHash_key" ON "CalendarFeed"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarFeed_userId_firmId_key" ON "CalendarFeed"("userId", "firmId");

-- CreateIndex
CREATE UNIQUE INDEX "Referral_referredFirmId_key" ON "Referral"("referredFirmId");

-- CreateIndex
CREATE INDEX "Referral_referrerFirmId_idx" ON "Referral"("referrerFirmId");

-- CreateIndex
CREATE INDEX "Referral_status_idx" ON "Referral"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ClientMoneyEntry_invoicePaymentId_key" ON "ClientMoneyEntry"("invoicePaymentId");

-- CreateIndex
CREATE INDEX "ClientMoneyEntry_caseId_occurredAt_idx" ON "ClientMoneyEntry"("caseId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClientMoneyEntry_firmId_createRequestId_key" ON "ClientMoneyEntry"("firmId", "createRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "Enforcement_searchEventId_key" ON "Enforcement"("searchEventId");

-- CreateIndex
CREATE UNIQUE INDEX "EnforcementAsset_calendarEventId_key" ON "EnforcementAsset"("calendarEventId");

-- CreateIndex
CREATE INDEX "EnforcementAsset_caseId_idx" ON "EnforcementAsset"("caseId");

-- CreateIndex
CREATE INDEX "EnforcementRecovery_caseId_idx" ON "EnforcementRecovery"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "Firm_referralCode_key" ON "Firm"("referralCode");

-- CreateIndex
CREATE UNIQUE INDEX "Expense_clientMoneyEntryId_key" ON "Expense"("clientMoneyEntryId");

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_clientMoneyEntryId_fkey" FOREIGN KEY ("clientMoneyEntryId") REFERENCES "ClientMoneyEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarFeed" ADD CONSTRAINT "CalendarFeed_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarFeed" ADD CONSTRAINT "CalendarFeed_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_referrerFirmId_fkey" FOREIGN KEY ("referrerFirmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_referredFirmId_fkey" FOREIGN KEY ("referredFirmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientMoneyEntry" ADD CONSTRAINT "ClientMoneyEntry_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientMoneyEntry" ADD CONSTRAINT "ClientMoneyEntry_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientMoneyEntry" ADD CONSTRAINT "ClientMoneyEntry_invoicePaymentId_fkey" FOREIGN KEY ("invoicePaymentId") REFERENCES "InvoicePayment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientMoneyEntry" ADD CONSTRAINT "ClientMoneyEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientMoneyEntry" ADD CONSTRAINT "ClientMoneyEntry_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enforcement" ADD CONSTRAINT "Enforcement_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnforcementAsset" ADD CONSTRAINT "EnforcementAsset_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnforcementRecovery" ADD CONSTRAINT "EnforcementRecovery_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnforcementRecovery" ADD CONSTRAINT "EnforcementRecovery_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "EnforcementAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnforcementRecovery" ADD CONSTRAINT "EnforcementRecovery_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Amounts are stored positive; direction comes from kind.
ALTER TABLE "ClientMoneyEntry" ADD CONSTRAINT "ClientMoneyEntry_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "EnforcementRecovery" ADD CONSTRAINT "EnforcementRecovery_amount_positive" CHECK ("amount" > 0);
