ALTER TABLE "PlatformBillingAccount" ADD COLUMN "key" TEXT;

-- PERSONAL keys are deterministic and make concurrent provisioning a native
-- database upsert. Orphaned accounts retain an immutable, unique ledger key.
UPDATE "PlatformBillingAccount"
SET "key" = CASE
    WHEN "type" = 'PERSONAL' AND "ownerUserId" IS NOT NULL
        THEN 'personal:' || "ownerUserId"::text
    WHEN "type" = 'PERSONAL'
        THEN 'personal-orphan:' || "id"::text
    ELSE 'organization:' || "id"::text
END;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "PlatformBillingAccount" WHERE "key" IS NULL
    ) THEN
        RAISE EXCEPTION 'Cannot backfill key for every PlatformBillingAccount';
    END IF;
END $$;

ALTER TABLE "PlatformBillingAccount" ALTER COLUMN "key" SET NOT NULL;
CREATE UNIQUE INDEX "PlatformBillingAccount_key_key"
    ON "PlatformBillingAccount"("key");
