-- Separate a leased-but-not-yet-dispatched attempt from a provider call whose
-- result may be unknown. SMTP has no remote idempotency guarantee; Resend may
-- only be retried inside a deliberately conservative subset of its 24-hour
-- idempotency window.
ALTER TYPE "EmailDeliveryStatus" ADD VALUE IF NOT EXISTS 'DISPATCHING' AFTER 'PENDING';
ALTER TYPE "EmailDeliveryStatus" ADD VALUE IF NOT EXISTS 'UNCERTAIN' AFTER 'DISPATCHING';

ALTER TABLE "EmailDelivery"
ADD COLUMN "dispatchStartedAt" TIMESTAMP(3),
ADD COLUMN "idempotencyExpiresAt" TIMESTAMP(3),
ADD COLUMN "uncertainAt" TIMESTAMP(3),
ADD CONSTRAINT "EmailDelivery_idempotency_window_check"
CHECK (
  "idempotencyExpiresAt" IS NULL
  OR (
    "dispatchStartedAt" IS NOT NULL
    AND "idempotencyExpiresAt" > "dispatchStartedAt"
  )
);

CREATE INDEX "EmailDelivery_status_idempotencyExpiresAt_idx"
ON "EmailDelivery"("status", "idempotencyExpiresAt");
