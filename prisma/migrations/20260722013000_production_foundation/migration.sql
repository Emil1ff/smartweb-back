ALTER TABLE "OutboxEvent"
ADD COLUMN "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "lockedAt" TIMESTAMP(3),
ADD COLUMN "lockedBy" TEXT,
ADD COLUMN "deadLetteredAt" TIMESTAMP(3);

DROP INDEX IF EXISTS "OutboxEvent_publishedAt_occurredAt_idx";
CREATE INDEX "OutboxEvent_publishedAt_deadLetteredAt_availableAt_occurred_idx"
ON "OutboxEvent"("publishedAt", "deadLetteredAt", "availableAt", "occurredAt");
CREATE INDEX "OutboxEvent_lockedAt_idx" ON "OutboxEvent"("lockedAt");
