-- CreateEnum
CREATE TYPE "ApplicationMemberRole" AS ENUM ('OWNER', 'USER');

-- CreateEnum
CREATE TYPE "ApplicationMembershipStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "ApplicationInvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED');

-- CreateTable
CREATE TABLE "ApplicationMembership" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "ApplicationMemberRole" NOT NULL DEFAULT 'USER',
    "status" "ApplicationMembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "invitedBy" UUID,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ApplicationMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationInvitation" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "status" "ApplicationInvitationStatus" NOT NULL DEFAULT 'PENDING',
    "invitedBy" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedBy" UUID,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationRole" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "description" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isOwner" BOOLEAN NOT NULL DEFAULT false,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ApplicationRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationPermission" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationPermission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationRolePermission" (
    "roleId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,
    "grantedBy" UUID NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationRolePermission_pkey" PRIMARY KEY ("roleId","permissionId")
);

-- CreateTable
CREATE TABLE "ApplicationRoleAssignment" (
    "membershipId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "assignedBy" UUID NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationRoleAssignment_pkey" PRIMARY KEY ("membershipId","roleId")
);

-- CreateTable
CREATE TABLE "ApplicationInvitationRole" (
    "invitationId" UUID NOT NULL,
    "roleId" UUID NOT NULL,

    CONSTRAINT "ApplicationInvitationRole_pkey" PRIMARY KEY ("invitationId","roleId")
);

-- CreateIndex
CREATE INDEX "ApplicationMembership_userId_status_deletedAt_idx" ON "ApplicationMembership"("userId", "status", "deletedAt");

-- CreateIndex
CREATE INDEX "ApplicationMembership_applicationId_role_status_deletedAt_idx" ON "ApplicationMembership"("applicationId", "role", "status", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationMembership_applicationId_userId_key" ON "ApplicationMembership"("applicationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationInvitation_tokenHash_key" ON "ApplicationInvitation"("tokenHash");

-- CreateIndex
CREATE INDEX "ApplicationInvitation_applicationId_email_status_expiresAt_idx" ON "ApplicationInvitation"("applicationId", "email", "status", "expiresAt");

-- CreateIndex
CREATE INDEX "ApplicationInvitation_invitedBy_createdAt_idx" ON "ApplicationInvitation"("invitedBy", "createdAt");

-- CreateIndex
CREATE INDEX "ApplicationRole_applicationId_isActive_deletedAt_idx" ON "ApplicationRole"("applicationId", "isActive", "deletedAt");

-- CreateIndex
CREATE INDEX "ApplicationRole_applicationId_isDefault_isOwner_idx" ON "ApplicationRole"("applicationId", "isDefault", "isOwner");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationRole_applicationId_normalizedName_key" ON "ApplicationRole"("applicationId", "normalizedName");

-- CreateIndex
CREATE INDEX "ApplicationPermission_applicationId_isActive_idx" ON "ApplicationPermission"("applicationId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationPermission_applicationId_code_key" ON "ApplicationPermission"("applicationId", "code");

-- CreateIndex
CREATE INDEX "ApplicationRolePermission_permissionId_idx" ON "ApplicationRolePermission"("permissionId");

-- CreateIndex
CREATE INDEX "ApplicationRoleAssignment_roleId_idx" ON "ApplicationRoleAssignment"("roleId");

-- CreateIndex
CREATE INDEX "ApplicationInvitationRole_roleId_idx" ON "ApplicationInvitationRole"("roleId");

-- AddForeignKey
ALTER TABLE "ApplicationMembership" ADD CONSTRAINT "ApplicationMembership_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationMembership" ADD CONSTRAINT "ApplicationMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationInvitation" ADD CONSTRAINT "ApplicationInvitation_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationInvitation" ADD CONSTRAINT "ApplicationInvitation_acceptedBy_fkey" FOREIGN KEY ("acceptedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationRole" ADD CONSTRAINT "ApplicationRole_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationPermission" ADD CONSTRAINT "ApplicationPermission_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationRolePermission" ADD CONSTRAINT "ApplicationRolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "ApplicationRole"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationRolePermission" ADD CONSTRAINT "ApplicationRolePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "ApplicationPermission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationRoleAssignment" ADD CONSTRAINT "ApplicationRoleAssignment_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "ApplicationMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationRoleAssignment" ADD CONSTRAINT "ApplicationRoleAssignment_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "ApplicationRole"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationInvitationRole" ADD CONSTRAINT "ApplicationInvitationRole_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "ApplicationInvitation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationInvitationRole" ADD CONSTRAINT "ApplicationInvitationRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "ApplicationRole"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill the creator as the initial application owner for applications
-- created before application-scoped memberships existed.
INSERT INTO "ApplicationMembership" (
    "id", "applicationId", "userId", "role", "status", "joinedAt", "updatedAt"
)
SELECT
    gen_random_uuid(), "id", "createdBy", 'OWNER'::"ApplicationMemberRole",
    'ACTIVE'::"ApplicationMembershipStatus", "createdAt", CURRENT_TIMESTAMP
FROM "Application"
ON CONFLICT ("applicationId", "userId") DO NOTHING;

-- RBAC applications receive immutable owner/default system roles. Owner access
-- remains virtual and is not represented by wildcard permission rows.
INSERT INTO "ApplicationRole" (
    "id", "applicationId", "name", "normalizedName", "description", "priority",
    "isSystem", "isOwner", "isDefault", "isActive", "createdAt", "updatedAt"
)
SELECT
    gen_random_uuid(), "id", 'Application Owner', 'APPLICATION_OWNER',
    'Virtual owner role with application-wide access.', 1000,
    true, true, false, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Application"
WHERE "accessMode" = 'RBAC'
ON CONFLICT ("applicationId", "normalizedName") DO NOTHING;

INSERT INTO "ApplicationRole" (
    "id", "applicationId", "name", "normalizedName", "description", "priority",
    "isSystem", "isOwner", "isDefault", "isActive", "createdAt", "updatedAt"
)
SELECT
    gen_random_uuid(), "id", 'Application User', 'APPLICATION_USER',
    'Default role assigned to application users.', 0,
    true, false, true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Application"
WHERE "accessMode" = 'RBAC'
ON CONFLICT ("applicationId", "normalizedName") DO NOTHING;
