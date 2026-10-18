-- Release-safe, resumable field constraint/index migrations.
-- This migration is additive: existing draft and published schemas remain valid.
CREATE TYPE "SchemaChangePlanStatus" AS ENUM (
  'PROPOSED',
  'VALIDATED',
  'BACKFILLING',
  'READY',
  'ACTIVE',
  'FAILED'
);

-- Composite parent keys make cross-tenant/model references impossible at the
-- database boundary without changing any existing foreign key.
CREATE UNIQUE INDEX "DataModel_applicationId_id_key"
  ON "DataModel"("applicationId", "id");
CREATE UNIQUE INDEX "DataField_modelId_id_key"
  ON "DataField"("modelId", "id");
CREATE UNIQUE INDEX "PublishedVersion_applicationId_id_key"
  ON "PublishedVersion"("applicationId", "id");

CREATE TABLE "SchemaChangePlan" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "modelId" UUID NOT NULL,
  "fieldId" UUID NOT NULL,
  "status" "SchemaChangePlanStatus" NOT NULL DEFAULT 'PROPOSED',
  "sourcePublishedVersion" INTEGER NOT NULL,
  "sourceDraftRevision" INTEGER NOT NULL,
  "targetDraftRevision" INTEGER,
  "sourceModelVersion" INTEGER NOT NULL,
  "targetModelVersion" INTEGER,
  "sourceFieldVersion" INTEGER NOT NULL,
  "targetFieldVersion" INTEGER,
  "sourceConstraints" JSONB NOT NULL,
  "targetConstraints" JSONB NOT NULL,
  "impact" JSONB NOT NULL DEFAULT '{}',
  "backfill" JSONB NOT NULL DEFAULT '{}',
  "cursorRecordId" UUID,
  "totalRecords" INTEGER NOT NULL DEFAULT 0,
  "processedRecords" INTEGER NOT NULL DEFAULT 0,
  "lastErrorCode" TEXT,
  "lastErrorMessage" TEXT,
  "lastErrorMetadata" JSONB,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdBy" UUID NOT NULL,
  "updatedBy" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "validatedAt" TIMESTAMP(3),
  "backfillStartedAt" TIMESTAMP(3),
  "readyAt" TIMESTAMP(3),
  "activatedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "rolledBackAt" TIMESTAMP(3),
  "rolledBackBy" UUID,
  "activatedVersionId" UUID,

  CONSTRAINT "SchemaChangePlan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SchemaChangePlan_version_check" CHECK ("version" >= 1),
  CONSTRAINT "SchemaChangePlan_published_version_check" CHECK ("sourcePublishedVersion" >= 0),
  CONSTRAINT "SchemaChangePlan_revision_check" CHECK (
    "sourceDraftRevision" >= 1 AND
    ("targetDraftRevision" IS NULL OR "targetDraftRevision" >= "sourceDraftRevision")
  ),
  CONSTRAINT "SchemaChangePlan_model_versions_check" CHECK (
    "sourceModelVersion" >= 1 AND
    ("targetModelVersion" IS NULL OR "targetModelVersion" >= 1)
  ),
  CONSTRAINT "SchemaChangePlan_field_versions_check" CHECK (
    "sourceFieldVersion" >= 1 AND
    ("targetFieldVersion" IS NULL OR "targetFieldVersion" >= 1)
  ),
  CONSTRAINT "SchemaChangePlan_counters_check" CHECK (
    "totalRecords" >= 0 AND
    "processedRecords" >= 0 AND
    "processedRecords" <= "totalRecords"
  ),
  CONSTRAINT "SchemaChangePlan_json_objects_check" CHECK (
    jsonb_typeof("sourceConstraints") = 'object' AND
    jsonb_typeof("targetConstraints") = 'object' AND
    jsonb_typeof("impact") = 'object' AND
    jsonb_typeof("backfill") = 'object'
  ),
  CONSTRAINT "SchemaChangePlan_status_timestamps_check" CHECK (
    ("status" <> 'VALIDATED' OR "validatedAt" IS NOT NULL) AND
    ("status" NOT IN ('BACKFILLING', 'READY', 'ACTIVE') OR
      ("validatedAt" IS NOT NULL AND "backfillStartedAt" IS NOT NULL)) AND
    ("status" NOT IN ('READY', 'ACTIVE') OR
      ("readyAt" IS NOT NULL AND "targetDraftRevision" IS NOT NULL AND
       "targetModelVersion" IS NOT NULL AND "targetFieldVersion" IS NOT NULL AND
       "processedRecords" = "totalRecords")) AND
    (("status" = 'ACTIVE' AND "activatedAt" IS NOT NULL AND "activatedVersionId" IS NOT NULL) OR
      ("status" <> 'ACTIVE' AND "activatedAt" IS NULL AND "activatedVersionId" IS NULL)) AND
    ("status" <> 'FAILED' OR "failedAt" IS NOT NULL) AND
    (("rolledBackAt" IS NULL AND "rolledBackBy" IS NULL) OR
      ("rolledBackAt" IS NOT NULL AND "rolledBackBy" IS NOT NULL AND "status" = 'FAILED')) AND
    ("status" NOT IN ('PROPOSED', 'VALIDATED', 'BACKFILLING') OR
      ("targetDraftRevision" IS NULL AND "targetModelVersion" IS NULL AND "targetFieldVersion" IS NULL)) AND
    ("status" <> 'FAILED' OR
      (("targetDraftRevision" IS NULL AND "targetModelVersion" IS NULL AND "targetFieldVersion" IS NULL) OR
       ("targetDraftRevision" IS NOT NULL AND "targetModelVersion" IS NOT NULL AND "targetFieldVersion" IS NOT NULL)))
  )
);

ALTER TABLE "SchemaChangePlan"
  ADD CONSTRAINT "SchemaChangePlan_applicationId_fkey"
  FOREIGN KEY ("applicationId") REFERENCES "Application"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchemaChangePlan"
  ADD CONSTRAINT "SchemaChangePlan_applicationId_modelId_fkey"
  FOREIGN KEY ("applicationId", "modelId")
  REFERENCES "DataModel"("applicationId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchemaChangePlan"
  ADD CONSTRAINT "SchemaChangePlan_modelId_fieldId_fkey"
  FOREIGN KEY ("modelId", "fieldId")
  REFERENCES "DataField"("modelId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchemaChangePlan"
  ADD CONSTRAINT "SchemaChangePlan_applicationId_activatedVersionId_fkey"
  FOREIGN KEY ("applicationId", "activatedVersionId")
  REFERENCES "PublishedVersion"("applicationId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "SchemaChangePlan_applicationId_status_createdAt_idx"
  ON "SchemaChangePlan"("applicationId", "status", "createdAt");
CREATE INDEX "SchemaChangePlan_modelId_status_idx"
  ON "SchemaChangePlan"("modelId", "status");
CREATE INDEX "SchemaChangePlan_fieldId_status_idx"
  ON "SchemaChangePlan"("fieldId", "status");
CREATE INDEX "SchemaChangePlan_activatedVersionId_idx"
  ON "SchemaChangePlan"("activatedVersionId");

-- PostgreSQL partial uniqueness gives one in-flight plan per model while
-- preserving immutable ACTIVE history. An unresolved FAILED attempt keeps the
-- slot until it is retried or explicitly rolled back.
CREATE UNIQUE INDEX "SchemaChangePlan_one_nonterminal_per_model"
  ON "SchemaChangePlan"("modelId")
  WHERE "status" IN ('PROPOSED', 'VALIDATED', 'BACKFILLING', 'READY', 'FAILED')
    AND "rolledBackAt" IS NULL;

CREATE FUNCTION "guard_schema_change_plan_insert"()
RETURNS trigger AS $$
BEGIN
  IF NEW."status" <> 'PROPOSED' OR
     NEW."version" <> 1 OR
     NEW."targetDraftRevision" IS NOT NULL OR
     NEW."targetModelVersion" IS NOT NULL OR
     NEW."targetFieldVersion" IS NOT NULL OR
     NEW."cursorRecordId" IS NOT NULL OR
     NEW."totalRecords" <> 0 OR
     NEW."processedRecords" <> 0 OR
     NEW."lastErrorCode" IS NOT NULL OR
     NEW."lastErrorMessage" IS NOT NULL OR
     NEW."lastErrorMetadata" IS NOT NULL OR
     NEW."validatedAt" IS NOT NULL OR
     NEW."backfillStartedAt" IS NOT NULL OR
     NEW."readyAt" IS NOT NULL OR
     NEW."activatedAt" IS NOT NULL OR
     NEW."failedAt" IS NOT NULL OR
     NEW."rolledBackAt" IS NOT NULL OR
     NEW."rolledBackBy" IS NOT NULL OR
     NEW."activatedVersionId" IS NOT NULL THEN
    RAISE EXCEPTION 'SchemaChangePlan inserts must use the canonical PROPOSED lifecycle state'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SchemaChangePlan_guard_insert"
BEFORE INSERT ON "SchemaChangePlan"
FOR EACH ROW EXECUTE FUNCTION "guard_schema_change_plan_insert"();

CREATE OR REPLACE FUNCTION "guard_schema_change_plan_update"()
RETURNS trigger AS $$
BEGIN
  IF OLD."rolledBackAt" IS NOT NULL THEN
    RAISE EXCEPTION 'A rolled-back SchemaChangePlan is terminal and immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'ACTIVE' THEN
    RAISE EXCEPTION 'An ACTIVE SchemaChangePlan is immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'READY' AND NEW."status" = 'READY' THEN
    RAISE EXCEPTION 'A READY SchemaChangePlan may only activate or roll back'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."targetDraftRevision" IS NOT NULL AND ROW(
    NEW."targetDraftRevision", NEW."targetModelVersion", NEW."targetFieldVersion", NEW."readyAt"
  ) IS DISTINCT FROM ROW(
    OLD."targetDraftRevision", OLD."targetModelVersion", OLD."targetFieldVersion", OLD."readyAt"
  ) THEN
    RAISE EXCEPTION 'SchemaChangePlan target bindings are immutable after READY'
      USING ERRCODE = 'check_violation';
  END IF;
  IF ROW(
    NEW."applicationId", NEW."modelId", NEW."fieldId",
    NEW."sourcePublishedVersion", NEW."sourceDraftRevision",
    NEW."sourceModelVersion", NEW."sourceFieldVersion",
    NEW."sourceConstraints", NEW."targetConstraints", NEW."backfill", NEW."createdBy", NEW."createdAt"
  ) IS DISTINCT FROM ROW(
    OLD."applicationId", OLD."modelId", OLD."fieldId",
    OLD."sourcePublishedVersion", OLD."sourceDraftRevision",
    OLD."sourceModelVersion", OLD."sourceFieldVersion",
    OLD."sourceConstraints", OLD."targetConstraints", OLD."backfill", OLD."createdBy", OLD."createdAt"
  ) THEN
    RAISE EXCEPTION 'SchemaChangePlan identity and snapshots are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NOT (
    NEW."status" = OLD."status" OR
    (OLD."status" = 'PROPOSED' AND NEW."status" IN ('VALIDATED', 'FAILED')) OR
    (OLD."status" = 'VALIDATED' AND NEW."status" IN ('BACKFILLING', 'FAILED')) OR
    (OLD."status" = 'BACKFILLING' AND NEW."status" IN ('READY', 'FAILED')) OR
    (OLD."status" = 'READY' AND NEW."status" IN ('ACTIVE', 'FAILED')) OR
    (OLD."status" = 'FAILED' AND NEW."status" IN ('PROPOSED', 'VALIDATED', 'BACKFILLING'))
  ) THEN
    RAISE EXCEPTION 'Invalid SchemaChangePlan status transition: % -> %', OLD."status", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."rolledBackAt" IS NOT NULL AND NEW."status" <> 'FAILED' THEN
    RAISE EXCEPTION 'Only FAILED SchemaChangePlan rows may be rolled back'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'ACTIVE' AND (NEW."activatedAt" IS NULL OR NEW."activatedVersionId" IS NULL) THEN
    RAISE EXCEPTION 'ACTIVE SchemaChangePlan requires release activation metadata'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SchemaChangePlan_guard_update"
BEFORE UPDATE ON "SchemaChangePlan"
FOR EACH ROW EXECUTE FUNCTION "guard_schema_change_plan_update"();

-- Plan history is append/update-only while its parent application exists.
-- Parent Application cascades run after that row becomes invisible, so the
-- full application lifecycle can still remove plans and activated releases.
CREATE FUNCTION "prevent_schema_change_plan_direct_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "Application"
    WHERE "id" = OLD."applicationId"
  ) THEN
    RAISE EXCEPTION 'SchemaChangePlan history is immutable; delete the parent application instead'
      USING ERRCODE = '55000';
  END IF;

  RETURN OLD;
END;
$$;

CREATE TRIGGER "SchemaChangePlan_immutable_delete"
BEFORE DELETE ON "SchemaChangePlan"
FOR EACH ROW
EXECUTE FUNCTION "prevent_schema_change_plan_direct_delete"();
