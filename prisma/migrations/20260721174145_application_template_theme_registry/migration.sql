-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "templateVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "themeKey" TEXT NOT NULL DEFAULT 'smart-light',
ADD COLUMN     "themeVersion" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "ApplicationTemplate" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL DEFAULT 'general',
    "thumbnailUrl" TEXT,
    "definition" JSONB NOT NULL,
    "isFeatured" BOOLEAN NOT NULL DEFAULT false,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" UUID NOT NULL,
    "updatedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationTheme" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "thumbnailUrl" TEXT,
    "tokens" JSONB NOT NULL,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" UUID NOT NULL,
    "updatedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationTheme_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationTemplate_key_key" ON "ApplicationTemplate"("key");

-- CreateIndex
CREATE INDEX "ApplicationTemplate_isActive_isFeatured_category_idx" ON "ApplicationTemplate"("isActive", "isFeatured", "category");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationTheme_key_key" ON "ApplicationTheme"("key");

-- CreateIndex
CREATE INDEX "ApplicationTheme_isActive_name_idx" ON "ApplicationTheme"("isActive", "name");

-- Seed immutable MVP application templates. Definitions are versioned snapshots.
INSERT INTO "ApplicationTemplate" (
    "id", "key", "name", "description", "category", "definition", "isFeatured",
    "isSystem", "createdBy", "updatedBy", "createdAt", "updatedAt"
) VALUES
(
    gen_random_uuid(), 'blank', 'Blank application',
    'System pages and an empty dashboard ready for manual composition.', 'general',
    '{"schemaVersion":1,"models":[],"pages":[]}'::jsonb,
    true, true, '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-0000-0000-000000000000'::uuid, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
),
(
    gen_random_uuid(), 'operations-dashboard', 'Operations dashboard',
    'Customer and task models with ready CRUD and overview pages.', 'business',
    '{
      "schemaVersion": 1,
      "models": [
        {
          "key": "customer", "name": "Customer", "pluralName": "Customers", "ownershipMode": "SHARED",
          "fields": [
            {"key":"name","label":"Name","type":"TEXT","required":true,"searchable":true,"sortable":true},
            {"key":"email","label":"Email","type":"EMAIL","unique":true,"indexed":true,"searchable":true},
            {"key":"status","label":"Status","type":"SELECT","indexed":true,"sortable":true}
          ]
        },
        {
          "key": "task", "name": "Task", "pluralName": "Tasks", "ownershipMode": "ASSIGNED",
          "fields": [
            {"key":"title","label":"Title","type":"TEXT","required":true,"searchable":true},
            {"key":"status","label":"Status","type":"SELECT","indexed":true,"sortable":true},
            {"key":"due_date","label":"Due date","type":"DATE","indexed":true,"sortable":true}
          ]
        }
      ],
      "pages": [
        {"key":"customers","name":"Customers","slug":"customers","type":"DASHBOARD","template":"crud-management","modelKey":"customer"},
        {"key":"tasks","name":"Tasks","slug":"tasks","type":"DASHBOARD","template":"crud-management","modelKey":"task"},
        {"key":"customer_overview","name":"Customer overview","slug":"customer-overview","type":"DASHBOARD","template":"analytics-overview","modelKey":"customer"}
      ]
    }'::jsonb,
    true, true, '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-0000-0000-000000000000'::uuid, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
);

-- Seed immutable design-token themes. Applications store a resolved snapshot.
INSERT INTO "ApplicationTheme" (
    "id", "key", "name", "description", "tokens", "isSystem", "createdBy",
    "updatedBy", "createdAt", "updatedAt"
) VALUES
(
    gen_random_uuid(), 'smart-light', 'Smart Light', 'Accessible neutral light theme.',
    '{"colors":{"primary":"#4F46E5","secondary":"#0891B2","background":"#F8FAFC","surface":"#FFFFFF","text":"#0F172A","muted":"#64748B","danger":"#DC2626","success":"#16A34A"},"typography":{"fontFamily":"Inter, sans-serif","headingFontFamily":"Inter, sans-serif","baseSize":16},"shape":{"radius":10}}'::jsonb,
    true, '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-0000-0000-000000000000'::uuid, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
),
(
    gen_random_uuid(), 'midnight', 'Midnight', 'High-contrast dark dashboard theme.',
    '{"colors":{"primary":"#818CF8","secondary":"#22D3EE","background":"#020617","surface":"#0F172A","text":"#F8FAFC","muted":"#94A3B8","danger":"#F87171","success":"#4ADE80"},"typography":{"fontFamily":"Inter, sans-serif","headingFontFamily":"Inter, sans-serif","baseSize":16},"shape":{"radius":12}}'::jsonb,
    true, '00000000-0000-0000-0000-000000000000'::uuid,
    '00000000-0000-0000-0000-000000000000'::uuid, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
);

-- Previous templateKey values were unvalidated labels and had no materialization behavior.
UPDATE "Application"
SET "templateKey" = 'blank', "templateVersion" = 1
WHERE "templateKey" NOT IN ('blank', 'operations-dashboard');

UPDATE "Application"
SET "theme" = (
    SELECT "tokens" FROM "ApplicationTheme" WHERE "key" = 'smart-light'
)
WHERE "theme" IS NULL;
