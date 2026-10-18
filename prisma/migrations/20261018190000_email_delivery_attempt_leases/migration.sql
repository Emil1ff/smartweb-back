-- Serialize delivery attempts with an expiring compare-and-swap lease. This
-- prevents concurrent workers and late provider outcomes from overwriting one
-- another or regressing a webhook terminal status.
ALTER TYPE "EmailDeliveryStatus" ADD VALUE IF NOT EXISTS 'BLOCKED' AFTER 'PENDING';

ALTER TABLE "EmailDelivery"
-- Version 0 identifies any row created by the short-lived unkeyed SHA-256
-- implementation. It is deliberately not treated as HMAC v1 by the runtime.
ADD COLUMN "hashVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "configurationVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "leaseToken" UUID,
ADD COLUMN "leaseExpiresAt" TIMESTAMP(3),
ADD COLUMN "blockedAt" TIMESTAMP(3),
ADD COLUMN "lifecycleOccurredAt" TIMESTAMP(3),
ADD CONSTRAINT "EmailDelivery_lease_pair_check"
CHECK (("leaseToken" IS NULL) = ("leaseExpiresAt" IS NULL)),
ADD CONSTRAINT "EmailDelivery_hashVersion_nonnegative_check"
CHECK ("hashVersion" >= 0),
ADD CONSTRAINT "EmailDelivery_configurationVersion_nonnegative_check"
CHECK ("configurationVersion" >= 0);

ALTER TABLE "EmailDelivery"
ALTER COLUMN "hashVersion" SET DEFAULT 1;

-- Seed the provider event-time guard for any rows created between the two
-- rollout migrations. ACCEPTED is local state and intentionally has no event
-- timestamp.
UPDATE "EmailDelivery"
SET "lifecycleOccurredAt" = CASE "status"
    WHEN 'SENT' THEN "sentAt"
    WHEN 'DELAYED' THEN "delayedAt"
    WHEN 'DELIVERED' THEN "deliveredAt"
    WHEN 'BOUNCED' THEN "bouncedAt"
    WHEN 'COMPLAINED' THEN "complainedAt"
    WHEN 'SUPPRESSED' THEN "suppressedAt"
    WHEN 'FAILED' THEN "failedAt"
    ELSE NULL
END;

CREATE INDEX "EmailDelivery_status_leaseExpiresAt_idx"
ON "EmailDelivery"("status", "leaseExpiresAt");

-- Reconciliation looks up webhook events that arrived before the provider
-- message id was bound to the delivery ledger row.
CREATE INDEX "EmailDeliveryEvent_provider_providerMessageId_processedAt_occurredAt_idx"
ON "EmailDeliveryEvent"("provider", "providerMessageId", "processedAt", "occurredAt");
