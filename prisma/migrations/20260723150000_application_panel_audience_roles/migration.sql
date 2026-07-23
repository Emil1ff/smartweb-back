-- Panel visibility is an explicit application-role relation. Existing RBAC
-- multi-panel applications are migrated fail-closed: a dedicated role is
-- created per panel and owners must assign members deliberately.
CREATE TABLE "ApplicationPanelRole" (
    "panelId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "assignedBy" UUID NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationPanelRole_pkey" PRIMARY KEY ("panelId","roleId")
);

CREATE INDEX "ApplicationPanelRole_roleId_idx" ON "ApplicationPanelRole"("roleId");

ALTER TABLE "ApplicationPanelRole"
ADD CONSTRAINT "ApplicationPanelRole_panelId_fkey"
FOREIGN KEY ("panelId") REFERENCES "ApplicationPanel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ApplicationPanelRole"
ADD CONSTRAINT "ApplicationPanelRole_roleId_fkey"
FOREIGN KEY ("roleId") REFERENCES "ApplicationRole"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "ApplicationRole" (
  "id", "applicationId", "name", "normalizedName", "description",
  "priority", "isSystem", "isOwner", "isDefault", "isActive",
  "version", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(), p."applicationId", p."name", 'PANEL_' || upper(p."key"),
  'Automatically created audience role for panel ' || p."name" || '.',
  100, false, false, false, true, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "ApplicationPanel" p
JOIN "Application" a ON a."id" = p."applicationId"
WHERE a."accessMode" = 'RBAC'::"ApplicationAccessMode"
  AND a."panelMode" = 'MULTIPLE'::"ApplicationPanelMode"
  AND a."deletedAt" IS NULL
ON CONFLICT ("applicationId", "normalizedName") DO NOTHING;

INSERT INTO "ApplicationPanelRole" ("panelId", "roleId", "assignedBy")
SELECT p."id", r."id", a."createdBy"
FROM "ApplicationPanel" p
JOIN "Application" a ON a."id" = p."applicationId"
JOIN "ApplicationRole" r
  ON r."applicationId" = p."applicationId"
 AND r."normalizedName" = 'PANEL_' || upper(p."key")
WHERE a."accessMode" = 'RBAC'::"ApplicationAccessMode"
  AND a."panelMode" = 'MULTIPLE'::"ApplicationPanelMode"
ON CONFLICT DO NOTHING;

-- Single-panel RBAC applications preserve their existing default member role.
INSERT INTO "ApplicationPanelRole" ("panelId", "roleId", "assignedBy")
SELECT p."id", r."id", a."createdBy"
FROM "ApplicationPanel" p
JOIN "Application" a ON a."id" = p."applicationId"
JOIN "ApplicationRole" r
  ON r."applicationId" = p."applicationId"
 AND r."isDefault" = true
 AND r."deletedAt" IS NULL
WHERE a."accessMode" = 'RBAC'::"ApplicationAccessMode"
  AND a."panelMode" = 'SINGLE'::"ApplicationPanelMode"
ON CONFLICT DO NOTHING;
