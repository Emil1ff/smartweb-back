-- CreateEnum
CREATE TYPE "DomainVerificationMethod" AS ENUM ('DNS_TXT');

-- CreateEnum
CREATE TYPE "DomainTlsStatus" AS ENUM ('NOT_REQUESTED', 'PENDING', 'ACTIVE', 'FAILED');

-- CreateEnum
CREATE TYPE "PaymentProviderMode" AS ENUM ('TEST', 'LIVE');

-- CreateEnum
CREATE TYPE "PaymentProviderStatus" AS ENUM ('DRAFT', 'ACTIVE', 'DISABLED', 'ERROR');

-- CreateEnum
CREATE TYPE "BillingPlanStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "WorkspaceSubscriptionStatus" AS ENUM ('INCOMPLETE', 'TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "BillingInvoiceStatus" AS ENUM ('DRAFT', 'OPEN', 'PAID', 'VOID', 'UNCOLLECTIBLE');

-- CreateEnum
CREATE TYPE "PaymentTransactionStatus" AS ENUM ('PENDING', 'REQUIRES_ACTION', 'SUCCEEDED', 'FAILED', 'CANCELED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PaymentWebhookStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DomainMappingStatus" ADD VALUE 'VERIFIED';
ALTER TYPE "DomainMappingStatus" ADD VALUE 'VERIFICATION_FAILED';

-- AlterTable
ALTER TABLE "DomainMapping" ADD COLUMN     "activatedAt" TIMESTAMP(3),
ADD COLUMN     "createdBy" UUID,
ADD COLUMN     "failureReasonCode" TEXT,
ADD COLUMN     "lastCheckedAt" TIMESTAMP(3),
ADD COLUMN     "nextCheckAt" TIMESTAMP(3),
ADD COLUMN     "suspendedAt" TIMESTAMP(3),
ADD COLUMN     "tlsStatus" "DomainTlsStatus" NOT NULL DEFAULT 'NOT_REQUESTED',
ADD COLUMN     "verificationAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "verificationMethod" "DomainVerificationMethod",
ADD COLUMN     "verificationRecordName" TEXT,
ADD COLUMN     "verificationTokenHash" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

UPDATE "DomainMapping"
SET "tlsStatus" = 'ACTIVE',
    "activatedAt" = COALESCE("verifiedAt", "createdAt")
WHERE "type" = 'PLATFORM' AND "status" = 'ACTIVE';

-- CreateTable
CREATE TABLE "PlatformPaymentProvider" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "mode" "PaymentProviderMode" NOT NULL DEFAULT 'TEST',
    "status" "PaymentProviderStatus" NOT NULL DEFAULT 'DRAFT',
    "publicConfig" JSONB,
    "credentialsCiphertext" TEXT,
    "credentialsIv" TEXT,
    "credentialsAuthTag" TEXT,
    "credentialFingerprint" TEXT,
    "credentialMask" TEXT,
    "credentialVersion" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 1,
    "lastValidatedAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "createdBy" UUID,
    "updatedBy" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformPaymentProvider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingPlan" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'AZN',
    "interval" "BillingInterval" NOT NULL DEFAULT 'MONTHLY',
    "trialDays" INTEGER NOT NULL DEFAULT 0,
    "status" "BillingPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "entitlements" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" UUID,
    "updatedBy" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceSubscription" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "providerId" UUID,
    "status" "WorkspaceSubscriptionStatus" NOT NULL DEFAULT 'INCOMPLETE',
    "externalCustomerId" TEXT,
    "externalSubscriptionId" TEXT,
    "currentPeriodStart" TIMESTAMP(3),
    "currentPeriodEnd" TIMESTAMP(3),
    "trialEndsAt" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingInvoice" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "subscriptionId" UUID,
    "planId" UUID NOT NULL,
    "providerId" UUID,
    "number" TEXT NOT NULL,
    "status" "BillingInvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" TEXT NOT NULL DEFAULT 'AZN',
    "subtotalMinor" INTEGER NOT NULL,
    "discountMinor" INTEGER NOT NULL DEFAULT 0,
    "taxMinor" INTEGER NOT NULL DEFAULT 0,
    "totalMinor" INTEGER NOT NULL,
    "description" TEXT,
    "externalInvoiceId" TEXT,
    "hostedUrl" TEXT,
    "dueAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentTransaction" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "invoiceId" UUID,
    "providerId" UUID NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "externalPaymentId" TEXT,
    "status" "PaymentTransactionStatus" NOT NULL DEFAULT 'PENDING',
    "amountMinor" INTEGER NOT NULL,
    "refundedAmountMinor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'AZN',
    "checkoutUrl" TEXT,
    "lastErrorCode" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "succeededAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentWebhookEvent" (
    "id" UUID NOT NULL,
    "providerId" UUID NOT NULL,
    "externalEventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "status" "PaymentWebhookStatus" NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformPaymentProvider_key_key" ON "PlatformPaymentProvider"("key");

DROP INDEX "DomainMapping_hostname_key";

CREATE UNIQUE INDEX "DomainMapping_active_hostname_key"
ON "DomainMapping"(LOWER("hostname"))
WHERE "deletedAt" IS NULL;

CREATE INDEX "DomainMapping_hostname_idx" ON "DomainMapping"("hostname");

CREATE UNIQUE INDEX "DomainMapping_one_active_primary_per_application_key"
ON "DomainMapping"("applicationId")
WHERE "isPrimary" = true AND "deletedAt" IS NULL;

ALTER TABLE "BillingPlan"
ADD CONSTRAINT "BillingPlan_amountMinor_nonnegative_check" CHECK ("amountMinor" >= 0),
ADD CONSTRAINT "BillingPlan_trialDays_nonnegative_check" CHECK ("trialDays" >= 0);

ALTER TABLE "BillingInvoice"
ADD CONSTRAINT "BillingInvoice_amounts_nonnegative_check" CHECK (
  "subtotalMinor" >= 0 AND "discountMinor" >= 0 AND "taxMinor" >= 0 AND "totalMinor" >= 0
);

ALTER TABLE "PaymentTransaction"
ADD CONSTRAINT "PaymentTransaction_amounts_nonnegative_check" CHECK (
  "amountMinor" >= 0 AND "refundedAmountMinor" >= 0 AND "refundedAmountMinor" <= "amountMinor"
);

-- CreateIndex
CREATE INDEX "PlatformPaymentProvider_status_mode_idx" ON "PlatformPaymentProvider"("status", "mode");

-- CreateIndex
CREATE UNIQUE INDEX "BillingPlan_code_key" ON "BillingPlan"("code");

-- CreateIndex
CREATE INDEX "BillingPlan_status_isPublic_idx" ON "BillingPlan"("status", "isPublic");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceSubscription_workspaceId_key" ON "WorkspaceSubscription"("workspaceId");

-- CreateIndex
CREATE INDEX "WorkspaceSubscription_planId_status_idx" ON "WorkspaceSubscription"("planId", "status");

-- CreateIndex
CREATE INDEX "WorkspaceSubscription_currentPeriodEnd_idx" ON "WorkspaceSubscription"("currentPeriodEnd");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceSubscription_providerId_externalSubscriptionId_key" ON "WorkspaceSubscription"("providerId", "externalSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "BillingInvoice_number_key" ON "BillingInvoice"("number");

-- CreateIndex
CREATE INDEX "BillingInvoice_workspaceId_status_createdAt_idx" ON "BillingInvoice"("workspaceId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "BillingInvoice_subscriptionId_idx" ON "BillingInvoice"("subscriptionId");

-- CreateIndex
CREATE INDEX "BillingInvoice_planId_idx" ON "BillingInvoice"("planId");

-- CreateIndex
CREATE UNIQUE INDEX "BillingInvoice_providerId_externalInvoiceId_key" ON "BillingInvoice"("providerId", "externalInvoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentTransaction_idempotencyKey_key" ON "PaymentTransaction"("idempotencyKey");

-- CreateIndex
CREATE INDEX "PaymentTransaction_workspaceId_status_createdAt_idx" ON "PaymentTransaction"("workspaceId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentTransaction_invoiceId_idx" ON "PaymentTransaction"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentTransaction_providerId_externalPaymentId_key" ON "PaymentTransaction"("providerId", "externalPaymentId");

-- CreateIndex
CREATE INDEX "PaymentWebhookEvent_status_receivedAt_idx" ON "PaymentWebhookEvent"("status", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentWebhookEvent_providerId_externalEventId_key" ON "PaymentWebhookEvent"("providerId", "externalEventId");

-- CreateIndex
CREATE INDEX "Application_workspaceId_type_isCanonical_deletedAt_idx" ON "Application"("workspaceId", "type", "isCanonical", "deletedAt");

-- RenameForeignKey
ALTER TABLE "CapabilityAppointmentAvailability" RENAME CONSTRAINT "CapabilityAppointmentAvailability_applicationId_capabilityId_fk" TO "CapabilityAppointmentAvailability_applicationId_capability_fkey";

-- AddForeignKey
ALTER TABLE "WorkspaceSubscription" ADD CONSTRAINT "WorkspaceSubscription_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceSubscription" ADD CONSTRAINT "WorkspaceSubscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BillingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceSubscription" ADD CONSTRAINT "WorkspaceSubscription_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "PlatformPaymentProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingInvoice" ADD CONSTRAINT "BillingInvoice_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingInvoice" ADD CONSTRAINT "BillingInvoice_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "WorkspaceSubscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingInvoice" ADD CONSTRAINT "BillingInvoice_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BillingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingInvoice" ADD CONSTRAINT "BillingInvoice_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "PlatformPaymentProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "BillingInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "PlatformPaymentProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentWebhookEvent" ADD CONSTRAINT "PaymentWebhookEvent_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "PlatformPaymentProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "CapabilityAppointment_applicationId_customerMembershipId_startA" RENAME TO "CapabilityAppointment_applicationId_customerMembershipId_st_idx";

-- RenameIndex
ALTER INDEX "CapabilityAppointment_applicationId_providerMembershipId_startA" RENAME TO "CapabilityAppointment_applicationId_providerMembershipId_st_idx";

-- RenameIndex
ALTER INDEX "CapabilityAppointmentAvailability_applicationId_providerMembers" RENAME TO "CapabilityAppointmentAvailability_applicationId_providerMem_idx";

-- RenameIndex
ALTER INDEX "CapabilityAppointmentAvailability_capabilityId_providerMembersh" RENAME TO "CapabilityAppointmentAvailability_capabilityId_providerMemb_key";

-- RenameIndex
ALTER INDEX "LandingMetricDaily_applicationId_day_pageKey_componentKey_actio" RENAME TO "LandingMetricDaily_applicationId_day_pageKey_componentKey_a_key";
