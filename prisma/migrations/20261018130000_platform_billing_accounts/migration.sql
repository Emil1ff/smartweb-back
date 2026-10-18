CREATE TYPE "PlatformBillingAccountType" AS ENUM ('PERSONAL', 'ORGANIZATION');

CREATE TABLE "PlatformBillingAccount" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "type" "PlatformBillingAccountType" NOT NULL DEFAULT 'PERSONAL',
    "name" TEXT NOT NULL,
    "ownerUserId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PlatformBillingAccount_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlatformBillingAccount_ownerUserId_type_idx"
    ON "PlatformBillingAccount"("ownerUserId", "type");

-- PostgreSQL partial uniqueness expresses the PERSONAL-account invariant while
-- still allowing one user to own multiple future ORGANIZATION accounts.
CREATE UNIQUE INDEX "PlatformBillingAccount_personal_owner_key"
    ON "PlatformBillingAccount"("ownerUserId")
    WHERE "type" = 'PERSONAL' AND "ownerUserId" IS NOT NULL;

ALTER TABLE "Workspace" ADD COLUMN "billingAccountId" UUID;
ALTER TABLE "PlatformAccountSubscription" ADD COLUMN "billingAccountId" UUID;
ALTER TABLE "PlatformAccountPayment" RENAME COLUMN "userId" TO "initiatedByUserId";
ALTER TABLE "PlatformAccountPayment" ALTER COLUMN "initiatedByUserId" DROP NOT NULL;
ALTER TABLE "PlatformAccountPayment" ADD COLUMN "billingAccountId" UUID;

INSERT INTO "PlatformBillingAccount" (
    "id",
    "type",
    "name",
    "ownerUserId",
    "createdAt",
    "updatedAt"
)
SELECT
    gen_random_uuid(),
    'PERSONAL'::"PlatformBillingAccountType",
    COALESCE(NULLIF("username", ''), "email") || ' personal',
    "id",
    "createdAt",
    CURRENT_TIMESTAMP
FROM "User";

UPDATE "PlatformAccountSubscription" AS subscription
SET "billingAccountId" = account."id"
FROM "PlatformBillingAccount" AS account
WHERE account."type" = 'PERSONAL'
  AND account."ownerUserId" = subscription."userId";

UPDATE "PlatformAccountPayment" AS payment
SET "billingAccountId" = subscription."billingAccountId"
FROM "PlatformAccountSubscription" AS subscription
WHERE subscription."id" = payment."subscriptionId";

-- Existing workspaces receive one deterministic authority during migration.
-- Runtime code never repeats this owner inference after billingAccountId exists.
UPDATE "Workspace" AS workspace
SET "billingAccountId" = account."id"
FROM "PlatformBillingAccount" AS account
WHERE account."type" = 'PERSONAL'
  AND account."ownerUserId" = COALESCE(
      workspace."personalOwnerId",
      (
          SELECT membership."userId"
          FROM "WorkspaceMembership" AS membership
          WHERE membership."workspaceId" = workspace."id"
            AND membership."role" = 'OWNER'
            AND membership."isActive" = true
          ORDER BY membership."joinedAt" ASC, membership."id" ASC
          LIMIT 1
      ),
      workspace."createdBy"
  );

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "Workspace" WHERE "billingAccountId" IS NULL
    ) THEN
        RAISE EXCEPTION 'Cannot backfill billingAccountId for every Workspace';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM "PlatformAccountSubscription"
        WHERE "billingAccountId" IS NULL
    ) THEN
        RAISE EXCEPTION 'Cannot backfill billingAccountId for every PlatformAccountSubscription';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM "PlatformAccountPayment"
        WHERE "billingAccountId" IS NULL
    ) THEN
        RAISE EXCEPTION 'Cannot backfill billingAccountId for every PlatformAccountPayment';
    END IF;
END $$;

ALTER TABLE "Workspace" ALTER COLUMN "billingAccountId" SET NOT NULL;
ALTER TABLE "PlatformAccountSubscription" ALTER COLUMN "billingAccountId" SET NOT NULL;
ALTER TABLE "PlatformAccountPayment" ALTER COLUMN "billingAccountId" SET NOT NULL;

ALTER TABLE "PlatformAccountSubscription"
    DROP CONSTRAINT "PlatformAccountSubscription_userId_fkey";
DROP INDEX "PlatformAccountSubscription_userId_key";
ALTER TABLE "PlatformAccountSubscription" DROP COLUMN "userId";

ALTER TABLE "PlatformAccountPayment"
    DROP CONSTRAINT "PlatformAccountPayment_userId_fkey";
DROP INDEX "PlatformAccountPayment_userId_status_createdAt_idx";

CREATE UNIQUE INDEX "PlatformAccountSubscription_billingAccountId_key"
    ON "PlatformAccountSubscription"("billingAccountId");
CREATE INDEX "PlatformAccountPayment_billingAccountId_status_createdAt_idx"
    ON "PlatformAccountPayment"("billingAccountId", "status", "createdAt");
CREATE INDEX "PlatformAccountPayment_initiatedByUserId_createdAt_idx"
    ON "PlatformAccountPayment"("initiatedByUserId", "createdAt");
CREATE INDEX "Workspace_billingAccountId_deletedAt_idx"
    ON "Workspace"("billingAccountId", "deletedAt");

ALTER TABLE "PlatformBillingAccount"
    ADD CONSTRAINT "PlatformBillingAccount_ownerUserId_fkey"
    FOREIGN KEY ("ownerUserId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Workspace"
    ADD CONSTRAINT "Workspace_billingAccountId_fkey"
    FOREIGN KEY ("billingAccountId") REFERENCES "PlatformBillingAccount"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PlatformAccountSubscription"
    ADD CONSTRAINT "PlatformAccountSubscription_billingAccountId_fkey"
    FOREIGN KEY ("billingAccountId") REFERENCES "PlatformBillingAccount"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PlatformAccountPayment"
    ADD CONSTRAINT "PlatformAccountPayment_billingAccountId_fkey"
    FOREIGN KEY ("billingAccountId") REFERENCES "PlatformBillingAccount"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PlatformAccountPayment"
    ADD CONSTRAINT "PlatformAccountPayment_initiatedByUserId_fkey"
    FOREIGN KEY ("initiatedByUserId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PlatformAccountPayment"
    DROP CONSTRAINT "PlatformAccountPayment_subscriptionId_fkey";
ALTER TABLE "PlatformAccountPayment"
    ADD CONSTRAINT "PlatformAccountPayment_subscriptionId_fkey"
    FOREIGN KEY ("subscriptionId") REFERENCES "PlatformAccountSubscription"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
