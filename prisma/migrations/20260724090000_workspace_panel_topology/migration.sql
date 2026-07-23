ALTER TABLE "Workspace"
ADD COLUMN "panelMode" "ApplicationPanelMode" NOT NULL DEFAULT 'SINGLE';

ALTER TABLE "Application"
ADD COLUMN "isCanonical" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Workspace" AS workspace
SET "panelMode" = 'MULTIPLE'
WHERE EXISTS (
  SELECT 1
  FROM "Application" AS application
  WHERE application."workspaceId" = workspace."id"
    AND application."deletedAt" IS NULL
    AND application."panelMode" = 'MULTIPLE'
);

-- Existing databases may contain several dashboard applications because the
-- topology was previously chosen per application. Preserve every row, but
-- nominate one canonical application per workspace/type. For multi-panel
-- workspaces prefer the already multi-panel aggregate, then the oldest row.
WITH ranked AS (
  SELECT
    application."id",
    ROW_NUMBER() OVER (
      PARTITION BY application."workspaceId", application."type"
      ORDER BY
        CASE
          WHEN application."panelMode" = 'MULTIPLE' THEN 0
          ELSE 1
        END,
        application."createdAt" ASC,
        application."id" ASC
    ) AS row_number
  FROM "Application" AS application
  WHERE application."deletedAt" IS NULL
)
UPDATE "Application" AS application
SET "isCanonical" = true
FROM ranked
WHERE ranked."id" = application."id"
  AND ranked.row_number = 1;

-- The canonical dashboard is the workspace aggregate. Keep its persisted
-- compatibility snapshot aligned with the immutable workspace topology.
UPDATE "Application" AS application
SET
  "panelMode" = workspace."panelMode",
  "accessMode" = CASE
    WHEN workspace."panelMode" = 'MULTIPLE'
      THEN 'RBAC'::"ApplicationAccessMode"
    ELSE application."accessMode"
  END
FROM "Workspace" AS workspace
WHERE application."workspaceId" = workspace."id"
  AND application."type" = 'DASHBOARD'
  AND application."isCanonical" = true
  AND application."deletedAt" IS NULL;

ALTER TABLE "Application"
ALTER COLUMN "isCanonical" SET DEFAULT true;

-- Prisma does not express partial unique indexes in schema.prisma. This index
-- is the database-level concurrency guard: one active canonical aggregate per
-- workspace and application surface (DASHBOARD now; LANDING_PAGE later).
CREATE UNIQUE INDEX "Application_one_active_canonical_per_type"
ON "Application" ("workspaceId", "type")
WHERE "isCanonical" = true AND "deletedAt" IS NULL;
