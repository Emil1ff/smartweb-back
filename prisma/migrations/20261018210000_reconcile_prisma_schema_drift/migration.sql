-- Forward-only reconciliation for defaults and an index name left by older
-- hand-written migrations. Prisma generates UUIDs and @updatedAt values in the
-- client for these models, matching the rest of the schema.

ALTER TABLE "PlatformAccountPayment"
ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updatedAt" DROP DEFAULT;

ALTER TABLE "PlatformAccountSubscription"
ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updatedAt" DROP DEFAULT;

ALTER TABLE "PlatformBillingAccount"
ALTER COLUMN "id" DROP DEFAULT;

ALTER INDEX "EmailDeliveryEvent_provider_providerMessageId_processedAt_occurredAt_idx"
RENAME TO "EmailDeliveryEvent_provider_providerMessageId_processedAt_o_idx";
