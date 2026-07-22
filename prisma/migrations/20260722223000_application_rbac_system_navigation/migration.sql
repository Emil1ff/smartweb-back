-- Owner-only system pages must never be exposed by runtime navigation.
UPDATE "BuilderPage"
SET "accessPolicy" = '{"ownerOnly":true}'::jsonb,
    "version" = "version" + 1,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "type" = 'SYSTEM'::"BuilderPageType"
  AND "slug" = 'settings';

-- Restore RBAC management pages that were soft-deleted by a previous mode change.
UPDATE "BuilderPage" page
SET "deletedAt" = NULL,
    "type" = 'SYSTEM'::"BuilderPageType",
    "status" = 'DRAFT'::"BuilderPageStatus",
    "isSystem" = true,
    "accessPolicy" = '{"ownerOnly":true}'::jsonb,
    "presentation" = jsonb_build_object(
      'version', 1,
      'systemBinding', CASE page."slug"
        WHEN 'users' THEN jsonb_build_object(
          'resource', 'application-members',
          'read', 'GET /members',
          'write', 'PATCH /members/:membershipId'
        )
        WHEN 'roles' THEN jsonb_build_object(
          'resource', 'application-rbac',
          'read', 'GET /roles; GET /permissions',
          'write', 'POST /roles; PUT /roles/:roleId/permissions'
        )
      END
    ),
    "version" = page."version" + 1,
    "updatedAt" = CURRENT_TIMESTAMP
FROM "Application" app
WHERE page."applicationId" = app."id"
  AND app."accessMode" = 'RBAC'::"ApplicationAccessMode"
  AND app."deletedAt" IS NULL
  AND page."slug" IN ('users', 'roles');

-- Materialize missing management pages for every panel of existing RBAC apps.
INSERT INTO "BuilderPage" (
  "id", "applicationId", "panelId", "key", "name", "slug", "type",
  "status", "layout", "accessPolicy", "presentation", "order", "isHome",
  "isSystem", "version", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(),
  panel."applicationId",
  panel."id",
  panel."key" || '_system_' || definition.slug,
  definition.name,
  definition.slug,
  'SYSTEM'::"BuilderPageType",
  'DRAFT'::"BuilderPageStatus",
  '{"version":1,"grid":{"columns":12}}'::jsonb,
  '{"ownerOnly":true}'::jsonb,
  jsonb_build_object('version', 1, 'systemBinding', definition.binding),
  COALESCE(existing."maxOrder", -1) + definition.order_offset,
  false,
  true,
  1,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "ApplicationPanel" panel
JOIN "Application" app ON app."id" = panel."applicationId"
CROSS JOIN (
  VALUES
    (
      'users',
      'Users',
      1,
      '{"resource":"application-members","read":"GET /members","write":"PATCH /members/:membershipId"}'::jsonb
    ),
    (
      'roles',
      'Roles and permissions',
      2,
      '{"resource":"application-rbac","read":"GET /roles; GET /permissions","write":"POST /roles; PUT /roles/:roleId/permissions"}'::jsonb
    )
) AS definition(slug, name, order_offset, binding)
LEFT JOIN LATERAL (
  SELECT MAX(page."order") AS "maxOrder"
  FROM "BuilderPage" page
  WHERE page."panelId" = panel."id" AND page."deletedAt" IS NULL
) existing ON true
WHERE app."accessMode" = 'RBAC'::"ApplicationAccessMode"
  AND app."deletedAt" IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "BuilderPage" page
    WHERE page."panelId" = panel."id" AND page."slug" = definition.slug
  );
