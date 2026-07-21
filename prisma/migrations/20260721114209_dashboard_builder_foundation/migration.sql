-- CreateEnum
CREATE TYPE "ApplicationType" AS ENUM ('DASHBOARD', 'LANDING_PAGE');

-- CreateEnum
CREATE TYPE "ApplicationStatus" AS ENUM ('DRAFT_ONLY', 'ACTIVE', 'MAINTENANCE', 'SUSPENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ApplicationVisibility" AS ENUM ('PRIVATE', 'PUBLIC');

-- CreateEnum
CREATE TYPE "ApplicationAccessMode" AS ENUM ('SIMPLE', 'RBAC');

-- CreateEnum
CREATE TYPE "ApplicationPanelMode" AS ENUM ('SINGLE', 'MULTIPLE');

-- CreateEnum
CREATE TYPE "ApplicationRegistrationMode" AS ENUM ('CLOSED', 'INVITE_ONLY', 'PUBLIC');

-- CreateEnum
CREATE TYPE "PanelLayoutType" AS ENUM ('SIDEBAR', 'TOPBAR', 'HYBRID');

-- CreateEnum
CREATE TYPE "BuilderPageType" AS ENUM ('CUSTOM', 'DATA_TABLE', 'FORM', 'DETAIL', 'DASHBOARD', 'SYSTEM');

-- CreateEnum
CREATE TYPE "BuilderPageStatus" AS ENUM ('DRAFT', 'ACTIVE', 'HIDDEN');

-- CreateEnum
CREATE TYPE "DataModelStatus" AS ENUM ('DRAFT', 'ACTIVE', 'DEPRECATED');

-- CreateEnum
CREATE TYPE "DataOwnershipMode" AS ENUM ('SHARED', 'OWNER', 'ASSIGNED');

-- CreateEnum
CREATE TYPE "DataFieldType" AS ENUM ('TEXT', 'LONG_TEXT', 'RICH_TEXT', 'INTEGER', 'DECIMAL', 'CURRENCY', 'PERCENT', 'BOOLEAN', 'DATE', 'DATETIME', 'TIME', 'EMAIL', 'PHONE', 'URL', 'SELECT', 'MULTI_SELECT', 'IMAGE', 'FILE', 'MULTIPLE_FILES', 'RELATION');

-- CreateEnum
CREATE TYPE "DataRelationType" AS ENUM ('ONE_TO_ONE', 'ONE_TO_MANY', 'MANY_TO_MANY');

-- CreateEnum
CREATE TYPE "RelationDeleteBehavior" AS ENUM ('RESTRICT', 'SET_NULL', 'CASCADE');

-- CreateTable
CREATE TABLE "Application" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "type" "ApplicationType" NOT NULL DEFAULT 'DASHBOARD',
    "status" "ApplicationStatus" NOT NULL DEFAULT 'DRAFT_ONLY',
    "visibility" "ApplicationVisibility" NOT NULL DEFAULT 'PRIVATE',
    "accessMode" "ApplicationAccessMode" NOT NULL DEFAULT 'SIMPLE',
    "panelMode" "ApplicationPanelMode" NOT NULL DEFAULT 'SINGLE',
    "registrationMode" "ApplicationRegistrationMode" NOT NULL DEFAULT 'CLOSED',
    "defaultLanguage" TEXT NOT NULL DEFAULT 'az',
    "templateKey" TEXT NOT NULL DEFAULT 'blank',
    "theme" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "publishedVersion" INTEGER NOT NULL DEFAULT 0,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Application_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationPanel" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "layoutType" "PanelLayoutType" NOT NULL DEFAULT 'SIDEBAR',
    "order" INTEGER NOT NULL DEFAULT 0,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "themeOverride" JSONB,
    "accessPolicy" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationPanel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuilderPage" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "panelId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "icon" TEXT,
    "type" "BuilderPageType" NOT NULL DEFAULT 'CUSTOM',
    "status" "BuilderPageStatus" NOT NULL DEFAULT 'DRAFT',
    "layout" JSONB NOT NULL,
    "dataBindings" JSONB,
    "accessPolicy" JSONB,
    "presentation" JSONB,
    "order" INTEGER NOT NULL DEFAULT 0,
    "isHome" BOOLEAN NOT NULL DEFAULT false,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "BuilderPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataModel" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "pluralName" TEXT NOT NULL,
    "description" TEXT,
    "status" "DataModelStatus" NOT NULL DEFAULT 'DRAFT',
    "ownershipMode" "DataOwnershipMode" NOT NULL DEFAULT 'SHARED',
    "icon" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "DataModel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataField" (
    "id" UUID NOT NULL,
    "modelId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" "DataFieldType" NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "unique" BOOLEAN NOT NULL DEFAULT false,
    "indexed" BOOLEAN NOT NULL DEFAULT false,
    "searchable" BOOLEAN NOT NULL DEFAULT false,
    "sortable" BOOLEAN NOT NULL DEFAULT false,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isDeprecated" BOOLEAN NOT NULL DEFAULT false,
    "defaultValue" JSONB,
    "validation" JSONB,
    "presentation" JSONB,
    "order" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DataField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataRelation" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "sourceModelId" UUID NOT NULL,
    "targetModelId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "targetKey" TEXT NOT NULL,
    "type" "DataRelationType" NOT NULL,
    "onDelete" "RelationDeleteBehavior" NOT NULL DEFAULT 'RESTRICT',
    "required" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "DataRelation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationDraft" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "lastValidation" JSONB,
    "lastValidatedAt" TIMESTAMP(3),
    "lastValidationValid" BOOLEAN,
    "updatedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublishedVersion" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "draftRevision" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "publishedBy" UUID NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublishedVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Application_workspaceId_status_deletedAt_idx" ON "Application"("workspaceId", "status", "deletedAt");

-- CreateIndex
CREATE INDEX "Application_createdBy_idx" ON "Application"("createdBy");

-- CreateIndex
CREATE UNIQUE INDEX "Application_workspaceId_slug_key" ON "Application"("workspaceId", "slug");

-- CreateIndex
CREATE INDEX "ApplicationPanel_applicationId_order_idx" ON "ApplicationPanel"("applicationId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationPanel_applicationId_key_key" ON "ApplicationPanel"("applicationId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationPanel_applicationId_slug_key" ON "ApplicationPanel"("applicationId", "slug");

-- CreateIndex
CREATE INDEX "BuilderPage_applicationId_panelId_order_idx" ON "BuilderPage"("applicationId", "panelId", "order");

-- CreateIndex
CREATE INDEX "BuilderPage_deletedAt_idx" ON "BuilderPage"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "BuilderPage_applicationId_key_key" ON "BuilderPage"("applicationId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "BuilderPage_panelId_slug_key" ON "BuilderPage"("panelId", "slug");

-- CreateIndex
CREATE INDEX "DataModel_applicationId_status_deletedAt_idx" ON "DataModel"("applicationId", "status", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "DataModel_applicationId_key_key" ON "DataModel"("applicationId", "key");

-- CreateIndex
CREATE INDEX "DataField_modelId_order_idx" ON "DataField"("modelId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "DataField_modelId_key_key" ON "DataField"("modelId", "key");

-- CreateIndex
CREATE INDEX "DataRelation_applicationId_deletedAt_idx" ON "DataRelation"("applicationId", "deletedAt");

-- CreateIndex
CREATE INDEX "DataRelation_sourceModelId_idx" ON "DataRelation"("sourceModelId");

-- CreateIndex
CREATE INDEX "DataRelation_targetModelId_idx" ON "DataRelation"("targetModelId");

-- CreateIndex
CREATE UNIQUE INDEX "DataRelation_applicationId_sourceKey_key" ON "DataRelation"("applicationId", "sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationDraft_applicationId_key" ON "ApplicationDraft"("applicationId");

-- CreateIndex
CREATE INDEX "PublishedVersion_applicationId_publishedAt_idx" ON "PublishedVersion"("applicationId", "publishedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PublishedVersion_applicationId_version_key" ON "PublishedVersion"("applicationId", "version");

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Application" ADD CONSTRAINT "Application_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationPanel" ADD CONSTRAINT "ApplicationPanel_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuilderPage" ADD CONSTRAINT "BuilderPage_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuilderPage" ADD CONSTRAINT "BuilderPage_panelId_fkey" FOREIGN KEY ("panelId") REFERENCES "ApplicationPanel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataModel" ADD CONSTRAINT "DataModel_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataField" ADD CONSTRAINT "DataField_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "DataModel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataRelation" ADD CONSTRAINT "DataRelation_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataRelation" ADD CONSTRAINT "DataRelation_sourceModelId_fkey" FOREIGN KEY ("sourceModelId") REFERENCES "DataModel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataRelation" ADD CONSTRAINT "DataRelation_targetModelId_fkey" FOREIGN KEY ("targetModelId") REFERENCES "DataModel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationDraft" ADD CONSTRAINT "ApplicationDraft_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishedVersion" ADD CONSTRAINT "PublishedVersion_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
