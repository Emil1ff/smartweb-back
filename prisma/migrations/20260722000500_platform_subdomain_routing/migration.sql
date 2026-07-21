-- CreateEnum
CREATE TYPE "DomainMappingType" AS ENUM ('PLATFORM', 'CUSTOM');

-- CreateEnum
CREATE TYPE "DomainMappingStatus" AS ENUM ('PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED');

-- CreateTable
CREATE TABLE "DomainMapping" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "hostname" TEXT NOT NULL,
    "type" "DomainMappingType" NOT NULL,
    "status" "DomainMappingStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "redirectToPrimary" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "DomainMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DomainMapping_hostname_key" ON "DomainMapping"("hostname");

-- CreateIndex
CREATE INDEX "DomainMapping_applicationId_status_deletedAt_idx" ON "DomainMapping"("applicationId", "status", "deletedAt");

-- CreateIndex
CREATE INDEX "DomainMapping_hostname_status_deletedAt_idx" ON "DomainMapping"("hostname", "status", "deletedAt");

-- AddForeignKey
ALTER TABLE "DomainMapping" ADD CONSTRAINT "DomainMapping_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
