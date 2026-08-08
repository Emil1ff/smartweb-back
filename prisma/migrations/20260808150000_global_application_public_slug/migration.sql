-- Public application URLs use a globally unique, human-readable slug.
DROP INDEX IF EXISTS "Application_workspaceId_slug_key";

WITH candidates AS (
  SELECT
    "id",
    COALESCE(
      NULLIF(regexp_replace("slug", '-[a-z0-9]{6,10}$', ''), ''),
      "slug"
    ) AS base_slug
  FROM "Application"
),
ranked AS (
  SELECT
    "id",
    base_slug,
    row_number() OVER (PARTITION BY base_slug ORDER BY "id") AS position
  FROM candidates
)
UPDATE "Application" AS application
SET "slug" = CASE
  WHEN ranked.position = 1 THEN ranked.base_slug
  ELSE ranked.base_slug || '-' || left(replace(application."id"::text, '-', ''), 8)
END
FROM ranked
WHERE ranked."id" = application."id";

-- Keep the immutable platform mapping label aligned with the new public slug.
UPDATE "DomainMapping" AS domain
SET "hostname" = application."slug" || substring(domain."hostname" FROM position('.' IN domain."hostname"))
FROM "Application" AS application
WHERE domain."applicationId" = application."id"
  AND domain."type" = 'PLATFORM'
  AND position('.' IN domain."hostname") > 0;

CREATE UNIQUE INDEX "Application_slug_key" ON "Application"("slug");
