-- CreateEnum
CREATE TYPE "PlatformCapabilityPolicyStatus" AS ENUM ('ENABLED', 'DISABLED');

-- CreateTable
CREATE TABLE "PlatformCapabilityPolicy" (
    "id" UUID NOT NULL,
    "capabilityKey" TEXT NOT NULL,
    "status" "PlatformCapabilityPolicyStatus" NOT NULL DEFAULT 'ENABLED',
    "reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformCapabilityPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformCapabilityPolicy_capabilityKey_key" ON "PlatformCapabilityPolicy"("capabilityKey");

-- CreateIndex
CREATE INDEX "PlatformCapabilityPolicy_status_idx" ON "PlatformCapabilityPolicy"("status");
