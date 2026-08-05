-- CreateEnum
CREATE TYPE "AiBuilderSessionStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AiBuilderMessageRole" AS ENUM ('USER', 'ASSISTANT');

-- CreateEnum
CREATE TYPE "AiBuilderPlanStatus" AS ENUM ('DRAFT', 'APPLIED', 'SUPERSEDED', 'REJECTED');

-- CreateTable
CREATE TABLE "AiBuilderSession" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "createdBy" UUID NOT NULL,
    "status" "AiBuilderSessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "title" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiBuilderSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiBuilderMessage" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "role" "AiBuilderMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiBuilderMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiBuilderPlan" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "status" "AiBuilderPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "requirementsSummary" TEXT,
    "plan" JSONB NOT NULL,
    "validationIssues" JSONB,
    "baseDraftRevision" INTEGER NOT NULL,
    "appliedDraftRevision" INTEGER,
    "appliedBy" UUID,
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiBuilderPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiBuilderSession_applicationId_status_updatedAt_idx" ON "AiBuilderSession"("applicationId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "AiBuilderSession_workspaceId_createdBy_updatedAt_idx" ON "AiBuilderSession"("workspaceId", "createdBy", "updatedAt");

-- CreateIndex
CREATE INDEX "AiBuilderMessage_sessionId_createdAt_idx" ON "AiBuilderMessage"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "AiBuilderPlan_sessionId_status_createdAt_idx" ON "AiBuilderPlan"("sessionId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "AiBuilderSession" ADD CONSTRAINT "AiBuilderSession_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiBuilderMessage" ADD CONSTRAINT "AiBuilderMessage_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AiBuilderSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiBuilderPlan" ADD CONSTRAINT "AiBuilderPlan_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AiBuilderSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
