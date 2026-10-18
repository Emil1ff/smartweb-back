-- Add Resend as a first-class infrastructure provider while keeping the
-- existing SMTP row intact for rollback and development use.
ALTER TYPE "PlatformIntegrationKind" ADD VALUE IF NOT EXISTS 'RESEND' AFTER 'SMTP';

-- Exactly one integration may own a functional platform slot. The nullable
-- column allows configured standby providers to coexist with the active one.
ALTER TABLE "PlatformIntegration"
ADD COLUMN "activeSlot" VARCHAR(64);

UPDATE "PlatformIntegration"
SET "activeSlot" = 'MAIL_DELIVERY'
WHERE "kind" = 'SMTP'
  AND "status" = 'ACTIVE';

CREATE UNIQUE INDEX "PlatformIntegration_activeSlot_key"
ON "PlatformIntegration"("activeSlot");

-- Provider-neutral delivery lifecycle.
CREATE TYPE "EmailDeliveryProvider" AS ENUM ('SMTP', 'RESEND');

CREATE TYPE "EmailDeliveryStatus" AS ENUM (
    'PENDING',
    'ACCEPTED',
    'SENT',
    'DELAYED',
    'DELIVERED',
    'BOUNCED',
    'COMPLAINED',
    'SUPPRESSED',
    'FAILED'
);

-- Privacy-minimized delivery ledger. Raw recipients, message bodies and
-- authentication tokens are deliberately absent from this table.
CREATE TABLE "EmailDelivery" (
    "id" UUID NOT NULL,
    "provider" "EmailDeliveryProvider" NOT NULL,
    "status" "EmailDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "idempotencyKey" VARCHAR(256) NOT NULL,
    "payloadHash" CHAR(64) NOT NULL,
    "messageType" VARCHAR(100) NOT NULL,
    "recipientHash" CHAR(64) NOT NULL,
    "providerMessageId" VARCHAR(255),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "delayedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "bouncedAt" TIMESTAMP(3),
    "complainedAt" TIMESTAMP(3),
    "suppressedAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "lastErrorCode" VARCHAR(100),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailDelivery_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EmailDelivery_attempts_nonnegative_check" CHECK ("attempts" >= 0),
    CONSTRAINT "EmailDelivery_payloadHash_sha256_check" CHECK ("payloadHash" ~ '^[0-9a-fA-F]{64}$'),
    CONSTRAINT "EmailDelivery_recipientHash_sha256_check" CHECK ("recipientHash" ~ '^[0-9a-fA-F]{64}$')
);

-- Provider webhook events are normalized without retaining raw payloads. The
-- relation is optional so event and delivery retention windows are independent.
CREATE TABLE "EmailDeliveryEvent" (
    "id" UUID NOT NULL,
    "deliveryId" UUID,
    "provider" "EmailDeliveryProvider" NOT NULL,
    "providerEventId" VARCHAR(255) NOT NULL,
    "providerMessageId" VARCHAR(255),
    "eventType" VARCHAR(100) NOT NULL,
    "status" "EmailDeliveryStatus",
    "payloadHash" CHAR(64) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "metadata" JSONB,

    CONSTRAINT "EmailDeliveryEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EmailDeliveryEvent_payloadHash_sha256_check" CHECK ("payloadHash" ~ '^[0-9a-fA-F]{64}$')
);

CREATE UNIQUE INDEX "EmailDelivery_idempotencyKey_key"
ON "EmailDelivery"("idempotencyKey");

CREATE UNIQUE INDEX "EmailDelivery_provider_providerMessageId_key"
ON "EmailDelivery"("provider", "providerMessageId");

CREATE INDEX "EmailDelivery_provider_status_createdAt_idx"
ON "EmailDelivery"("provider", "status", "createdAt");

CREATE INDEX "EmailDelivery_status_updatedAt_idx"
ON "EmailDelivery"("status", "updatedAt");

CREATE INDEX "EmailDelivery_updatedAt_idx"
ON "EmailDelivery"("updatedAt");

CREATE INDEX "EmailDelivery_messageType_createdAt_idx"
ON "EmailDelivery"("messageType", "createdAt");

CREATE INDEX "EmailDelivery_recipientHash_createdAt_idx"
ON "EmailDelivery"("recipientHash", "createdAt");

CREATE UNIQUE INDEX "EmailDeliveryEvent_provider_providerEventId_key"
ON "EmailDeliveryEvent"("provider", "providerEventId");

CREATE INDEX "EmailDeliveryEvent_deliveryId_occurredAt_idx"
ON "EmailDeliveryEvent"("deliveryId", "occurredAt");

CREATE INDEX "EmailDeliveryEvent_provider_providerMessageId_idx"
ON "EmailDeliveryEvent"("provider", "providerMessageId");

CREATE INDEX "EmailDeliveryEvent_eventType_occurredAt_idx"
ON "EmailDeliveryEvent"("eventType", "occurredAt");

CREATE INDEX "EmailDeliveryEvent_status_occurredAt_idx"
ON "EmailDeliveryEvent"("status", "occurredAt");

CREATE INDEX "EmailDeliveryEvent_receivedAt_idx"
ON "EmailDeliveryEvent"("receivedAt");

ALTER TABLE "EmailDeliveryEvent"
ADD CONSTRAINT "EmailDeliveryEvent_deliveryId_fkey"
FOREIGN KEY ("deliveryId") REFERENCES "EmailDelivery"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
