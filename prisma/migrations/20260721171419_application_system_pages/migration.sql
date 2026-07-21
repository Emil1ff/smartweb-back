-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "applicationId" UUID;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "applicationId" UUID;

-- CreateTable
CREATE TABLE "ApplicationMemberProfile" (
    "id" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "displayName" TEXT,
    "jobTitle" TEXT,
    "avatar" TEXT,
    "bio" TEXT,
    "metadata" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationMemberProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationMemberPreference" (
    "id" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "locale" TEXT,
    "timezone" TEXT,
    "notificationsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "emailNotifications" BOOLEAN NOT NULL DEFAULT true,
    "pushNotifications" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationMemberPreference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationSystemSetting" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "supportEmail" TEXT,
    "defaultTimezone" TEXT,
    "dateFormat" TEXT,
    "timeFormat" TEXT,
    "currency" TEXT,
    "allowMemberProfileEditing" BOOLEAN NOT NULL DEFAULT true,
    "notificationRetentionDays" INTEGER NOT NULL DEFAULT 90,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationSystemSetting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationMemberProfile_membershipId_key" ON "ApplicationMemberProfile"("membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationMemberPreference_membershipId_key" ON "ApplicationMemberPreference"("membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationSystemSetting_applicationId_key" ON "ApplicationSystemSetting"("applicationId");

-- CreateIndex
CREATE INDEX "AuditLog_applicationId_createdAt_idx" ON "AuditLog"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_applicationId_createdAt_idx" ON "Notification"("applicationId", "createdAt");

-- Backfill one settings row for every existing application after the unique index exists.
INSERT INTO "ApplicationSystemSetting" (
    "id", "applicationId", "updatedBy", "createdAt", "updatedAt"
)
SELECT gen_random_uuid(), app."id", app."createdBy", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Application" app
ON CONFLICT ("applicationId") DO NOTHING;

-- Seed the application audit permission for existing RBAC applications.
INSERT INTO "ApplicationPermission" (
    "id", "applicationId", "code", "name", "description", "isSystem", "isActive", "version", "createdAt", "updatedAt"
)
SELECT
    gen_random_uuid(), app."id", 'system.audit.View', 'View application audit',
    'View audit events created by other application members.', true, true, 1,
    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Application" app
WHERE app."accessMode" = 'RBAC'::"ApplicationAccessMode" AND app."deletedAt" IS NULL
ON CONFLICT ("applicationId", "code") DO NOTHING;

-- Preserve direct historical application audit events where the aggregate id is the application id.
UPDATE "AuditLog" log
SET "applicationId" = app."id"
FROM "Application" app
WHERE log."applicationId" IS NULL
  AND log."resource" = 'Application'
  AND log."resourceId" = app."id"::text;

-- Bind existing immutable system pages to their runtime application resources.
UPDATE "BuilderPage"
SET "presentation" = jsonb_build_object(
    'version', 1,
    'systemBinding', CASE "slug"
        WHEN 'profile' THEN jsonb_build_object('resource', 'application-member-profile', 'read', 'GET /system/profile', 'write', 'PATCH /system/profile')
        WHEN 'notifications' THEN jsonb_build_object('resource', 'application-notifications', 'read', 'GET /system/notifications', 'write', 'POST /system/notifications/read-all')
        WHEN 'audit' THEN jsonb_build_object('resource', 'application-audit', 'read', 'GET /system/audit')
        WHEN 'settings' THEN jsonb_build_object('resource', 'application-settings', 'read', 'GET /system/settings', 'write', 'PATCH /system/settings')
    END
)
WHERE "type" = 'SYSTEM'::"BuilderPageType"
  AND "slug" IN ('profile', 'notifications', 'audit', 'settings');

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationMemberProfile" ADD CONSTRAINT "ApplicationMemberProfile_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "ApplicationMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationMemberPreference" ADD CONSTRAINT "ApplicationMemberPreference_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "ApplicationMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationSystemSetting" ADD CONSTRAINT "ApplicationSystemSetting_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE SET NULL ON UPDATE CASCADE;
