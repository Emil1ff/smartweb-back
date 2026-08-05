-- CreateEnum
CREATE TYPE "PlatformIntegrationKind" AS ENUM ('OPENAI', 'SMTP', 'GOOGLE_OAUTH');

-- CreateEnum
CREATE TYPE "PlatformIntegrationStatus" AS ENUM ('DRAFT', 'ACTIVE', 'DISABLED', 'ERROR');

-- CreateTable
CREATE TABLE "PlatformIntegration" (
    "id" UUID NOT NULL,
    "kind" "PlatformIntegrationKind" NOT NULL,
    "displayName" TEXT NOT NULL,
    "status" "PlatformIntegrationStatus" NOT NULL DEFAULT 'DRAFT',
    "publicConfig" JSONB,
    "credentialsCiphertext" TEXT,
    "credentialsIv" TEXT,
    "credentialsAuthTag" TEXT,
    "credentialFingerprint" TEXT,
    "credentialMask" TEXT,
    "credentialVersion" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 1,
    "lastValidatedAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "createdBy" UUID,
    "updatedBy" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformIntegration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformIntegration_kind_key" ON "PlatformIntegration"("kind");

-- CreateIndex
CREATE INDEX "PlatformIntegration_status_kind_idx" ON "PlatformIntegration"("status", "kind");
