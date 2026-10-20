-- Authority-aware application suspension and causal domain restoration.
-- This migration is additive. Legacy ambiguous suspension state remains
-- fail-closed and requires an explicit operator remediation path.

CREATE TYPE "ApplicationSuspensionSource" AS ENUM (
  'PLATFORM_OPERATOR',
  'SECURITY',
  'BILLING',
  'LEGACY_UNKNOWN'
);

CREATE TYPE "DomainSuspensionSource" AS ENUM (
  'PLATFORM_OPERATOR',
  'SECURITY',
  'BILLING',
  'LEGACY_UNKNOWN'
);

ALTER TABLE "Application"
  ADD COLUMN "deletedBy" UUID,
  ADD COLUMN "suspendedAt" TIMESTAMP(3),
  ADD COLUMN "suspendedBy" UUID,
  ADD COLUMN "suspensionSource" "ApplicationSuspensionSource",
  ADD COLUMN "suspensionReasonCode" TEXT,
  ADD COLUMN "statusBeforeSuspension" "ApplicationStatus",
  ADD COLUMN "statusBeforeDeletion" "ApplicationStatus";

ALTER TABLE "DomainMapping"
  ADD COLUMN "suspensionSource" "DomainSuspensionSource",
  ADD COLUMN "suspensionReasonCode" TEXT,
  ADD COLUMN "statusBeforeSuspension" "DomainMappingStatus";

-- Historical soft deletes did not retain their previous status. ARCHIVED is
-- the only conservative value: restoring one of these applications cannot
-- accidentally expose a published runtime.
UPDATE "Application" AS application
SET
  -- Do not attribute a historical deletion to the creator when the real
  -- actor is unknown. NULL is the explicit legacy/unknown provenance value.
  "deletedBy" = (
    SELECT audit."userId"
    FROM "AuditLog" AS audit
    WHERE audit."resource" = 'Application'
      AND audit."resourceId" = application."id"::text
      AND audit."action" = 'APPLICATION_DELETED'
      AND audit."userId" IS NOT NULL
    ORDER BY audit."createdAt" DESC, audit."id" DESC
    LIMIT 1
  ),
  "statusBeforeDeletion" = 'ARCHIVED'::"ApplicationStatus"
WHERE application."deletedAt" IS NOT NULL;

-- A legacy suspended application has no trustworthy prior state or authority.
-- It remains suspended and neither tenant nor platform-operator reactivation
-- may silently release it.
UPDATE "Application"
SET
  "suspendedAt" = COALESCE("suspendedAt", "updatedAt"),
  "suspensionSource" = 'LEGACY_UNKNOWN'::"ApplicationSuspensionSource",
  "suspensionReasonCode" = 'LEGACY_SUSPENSION',
  "statusBeforeSuspension" = 'DRAFT_ONLY'::"ApplicationStatus"
WHERE "status" = 'SUSPENDED'::"ApplicationStatus";

-- Platform mappings cannot be suspended by the Root domain endpoints. Under
-- the legacy code a PLATFORM mapping below a soft-deleted application was
-- therefore suspended only as a side effect of application deletion. Restore
-- its intrinsic domain state; the deleted parent continues to block routing.
UPDATE "DomainMapping" AS domain
SET
  "status" = 'ACTIVE'::"DomainMappingStatus",
  "suspendedAt" = NULL,
  "suspensionSource" = NULL,
  "suspensionReasonCode" = NULL,
  "statusBeforeSuspension" = NULL,
  "version" = domain."version" + 1
FROM "Application" AS application
WHERE domain."applicationId" = application."id"
  AND application."deletedAt" IS NOT NULL
  AND domain."deletedAt" IS NULL
  AND domain."type" = 'PLATFORM'::"DomainMappingType"
  AND domain."status" = 'SUSPENDED'::"DomainMappingStatus"
  -- The legacy application-delete path changed only status. Any timestamp or
  -- failure reason is evidence that the mapping may have had its own hold and
  -- must therefore remain fail-closed as LEGACY_UNKNOWN.
  AND domain."suspendedAt" IS NULL
  AND NULLIF(domain."failureReasonCode", '') IS NULL;

-- Every other legacy suspension is ambiguous. Preserve the closed state and
-- add explicit metadata; only a later dedicated remediation can release it.
UPDATE "DomainMapping"
SET
  "suspendedAt" = COALESCE("suspendedAt", "updatedAt"),
  "suspensionSource" = 'LEGACY_UNKNOWN'::"DomainSuspensionSource",
  -- failureReasonCode historically accepted operator free text. Never copy it
  -- into the externally projected stable reason-code field.
  "suspensionReasonCode" = 'LEGACY_SUSPENSION',
  "statusBeforeSuspension" = CASE
    WHEN "verifiedAt" IS NOT NULL THEN 'ACTIVE'::"DomainMappingStatus"
    ELSE 'PENDING_VERIFICATION'::"DomainMappingStatus"
  END
WHERE "status" = 'SUSPENDED'::"DomainMappingStatus";

-- Legacy application restore changed only the status and could leave an old
-- suspendedAt timestamp behind. Non-suspended rows have no active suspension.
UPDATE "DomainMapping"
SET "suspendedAt" = NULL
WHERE "status" <> 'SUSPENDED'::"DomainMappingStatus"
  AND "suspendedAt" IS NOT NULL;

ALTER TABLE "Application"
  ADD CONSTRAINT "Application_suspension_metadata_check"
  CHECK (
    (
      "status" = 'SUSPENDED'::"ApplicationStatus"
      AND "suspendedAt" IS NOT NULL
      AND "suspensionSource" IS NOT NULL
      AND "suspensionReasonCode" IS NOT NULL
      AND "statusBeforeSuspension" IS NOT NULL
      AND "statusBeforeSuspension" IN (
        'DRAFT_ONLY'::"ApplicationStatus",
        'ACTIVE'::"ApplicationStatus",
        'MAINTENANCE'::"ApplicationStatus",
        'ARCHIVED'::"ApplicationStatus"
      )
      AND (
        "suspensionSource" <> 'PLATFORM_OPERATOR'::"ApplicationSuspensionSource"
        OR "suspendedBy" IS NOT NULL
      )
    )
    OR
    (
      "status" <> 'SUSPENDED'::"ApplicationStatus"
      AND "suspendedAt" IS NULL
      AND "suspendedBy" IS NULL
      AND "suspensionSource" IS NULL
      AND "suspensionReasonCode" IS NULL
      AND "statusBeforeSuspension" IS NULL
    )
  ),
  ADD CONSTRAINT "Application_deletion_metadata_check"
  CHECK (
    (
      "deletedAt" IS NULL
      AND "deletedBy" IS NULL
      AND "statusBeforeDeletion" IS NULL
    )
    OR
    (
      "deletedAt" IS NOT NULL
      AND "statusBeforeDeletion" IS NOT NULL
      AND "statusBeforeDeletion" IN (
        'DRAFT_ONLY'::"ApplicationStatus",
        'ACTIVE'::"ApplicationStatus",
        'MAINTENANCE'::"ApplicationStatus",
        'SUSPENDED'::"ApplicationStatus",
        'ARCHIVED'::"ApplicationStatus"
      )
    )
  );

ALTER TABLE "DomainMapping"
  ADD CONSTRAINT "DomainMapping_suspension_metadata_check"
  CHECK (
    (
      "status" = 'SUSPENDED'::"DomainMappingStatus"
      AND "suspendedAt" IS NOT NULL
      AND "suspensionSource" IS NOT NULL
      AND "suspensionReasonCode" IS NOT NULL
      AND "statusBeforeSuspension" IS NOT NULL
      AND "statusBeforeSuspension" IN (
        'PENDING_VERIFICATION'::"DomainMappingStatus",
        'VERIFIED'::"DomainMappingStatus",
        'ACTIVE'::"DomainMappingStatus",
        'VERIFICATION_FAILED'::"DomainMappingStatus"
      )
    )
    OR
    (
      "status" <> 'SUSPENDED'::"DomainMappingStatus"
      AND "suspendedAt" IS NULL
      AND "suspensionSource" IS NULL
      AND "suspensionReasonCode" IS NULL
      AND "statusBeforeSuspension" IS NULL
    )
  );

CREATE INDEX "Application_suspensionSource_status_idx"
  ON "Application"("suspensionSource", "status");

CREATE INDEX "DomainMapping_suspensionSource_status_idx"
  ON "DomainMapping"("suspensionSource", "status");
