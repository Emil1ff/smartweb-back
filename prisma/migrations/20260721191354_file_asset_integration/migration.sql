-- CreateEnum
CREATE TYPE "FileAssetStatus" AS ENUM ('PENDING', 'READY', 'QUARANTINED', 'DELETED');

-- CreateEnum
CREATE TYPE "FileAssetAccess" AS ENUM ('PRIVATE', 'APPLICATION_PUBLIC');

-- CreateTable
CREATE TABLE "FileAsset" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "checksum" TEXT NOT NULL,
    "status" "FileAssetStatus" NOT NULL DEFAULT 'PENDING',
    "access" "FileAssetAccess" NOT NULL DEFAULT 'PRIVATE',
    "scanProvider" TEXT,
    "scanResult" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "lastReferencedAt" TIMESTAMP(3),

    CONSTRAINT "FileAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileAssetReference" (
    "id" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "recordId" UUID NOT NULL,
    "fieldId" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FileAssetReference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FileAsset_storageKey_key" ON "FileAsset"("storageKey");

-- CreateIndex
CREATE INDEX "FileAsset_applicationId_status_deletedAt_createdAt_idx" ON "FileAsset"("applicationId", "status", "deletedAt", "createdAt");

-- CreateIndex
CREATE INDEX "FileAsset_workspaceId_createdAt_idx" ON "FileAsset"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "FileAsset_checksum_idx" ON "FileAsset"("checksum");

-- CreateIndex
CREATE INDEX "FileAssetReference_assetId_idx" ON "FileAssetReference"("assetId");

-- CreateIndex
CREATE INDEX "FileAssetReference_recordId_idx" ON "FileAssetReference"("recordId");

-- CreateIndex
CREATE UNIQUE INDEX "FileAssetReference_recordId_fieldId_position_key" ON "FileAssetReference"("recordId", "fieldId", "position");

-- AddForeignKey
ALTER TABLE "FileAsset" ADD CONSTRAINT "FileAsset_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileAsset" ADD CONSTRAINT "FileAsset_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileAsset" ADD CONSTRAINT "FileAsset_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileAssetReference" ADD CONSTRAINT "FileAssetReference_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "FileAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileAssetReference" ADD CONSTRAINT "FileAssetReference_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "ApplicationRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileAssetReference" ADD CONSTRAINT "FileAssetReference_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "DataField"("id") ON DELETE CASCADE ON UPDATE CASCADE;
