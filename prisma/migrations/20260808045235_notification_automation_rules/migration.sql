-- CreateEnum
CREATE TYPE "NotificationAutomationTrigger" AS ENUM ('BILLING_PAST_DUE', 'EMAIL_VERIFICATION_REMINDER', 'WORKSPACE_STORAGE_THRESHOLD', 'OUTBOX_FAILURE');

-- CreateEnum
CREATE TYPE "NotificationAutomationRunStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "NotificationAutomationRule" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "trigger" "NotificationAutomationTrigger" NOT NULL,
    "templateKey" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "sendInApp" BOOLEAN NOT NULL DEFAULT true,
    "sendEmail" BOOLEAN NOT NULL DEFAULT true,
    "intervalMinutes" INTEGER NOT NULL DEFAULT 60,
    "cooldownMinutes" INTEGER NOT NULL DEFAULT 1440,
    "config" JSONB NOT NULL DEFAULT '{}',
    "lastRunAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "lastRunStatus" "NotificationAutomationRunStatus",
    "lastError" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "NotificationAutomationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationAutomationRun" (
    "id" UUID NOT NULL,
    "ruleId" UUID NOT NULL,
    "windowKey" TEXT NOT NULL,
    "status" "NotificationAutomationRunStatus" NOT NULL DEFAULT 'RUNNING',
    "matchedCount" INTEGER NOT NULL DEFAULT 0,
    "recipientCount" INTEGER NOT NULL DEFAULT 0,
    "emailSent" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "NotificationAutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NotificationAutomationRule_isActive_nextRunAt_idx" ON "NotificationAutomationRule"("isActive", "nextRunAt");

-- CreateIndex
CREATE INDEX "NotificationAutomationRule_trigger_deletedAt_idx" ON "NotificationAutomationRule"("trigger", "deletedAt");

-- CreateIndex
CREATE INDEX "NotificationAutomationRule_createdAt_idx" ON "NotificationAutomationRule"("createdAt");

-- CreateIndex
CREATE INDEX "NotificationAutomationRun_ruleId_startedAt_idx" ON "NotificationAutomationRun"("ruleId", "startedAt");

-- CreateIndex
CREATE INDEX "NotificationAutomationRun_status_startedAt_idx" ON "NotificationAutomationRun"("status", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationAutomationRun_ruleId_windowKey_key" ON "NotificationAutomationRun"("ruleId", "windowKey");

-- AddForeignKey
ALTER TABLE "NotificationAutomationRule" ADD CONSTRAINT "NotificationAutomationRule_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationAutomationRun" ADD CONSTRAINT "NotificationAutomationRun_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "NotificationAutomationRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
