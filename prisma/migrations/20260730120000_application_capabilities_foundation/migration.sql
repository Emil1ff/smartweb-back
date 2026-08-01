CREATE TYPE "ApplicationCapabilityStatus" AS ENUM (
  'DRAFT',
  'ACTIVE',
  'SUSPENDED',
  'UNINSTALLED'
);

CREATE TYPE "CapabilityAudienceScope" AS ENUM (
  'ACCESS',
  'INITIATOR',
  'PARTICIPANT',
  'MODERATOR'
);

-- This redundant unique key allows every capability-to-role relation to carry
-- applicationId in its foreign key. The database, not only the service layer,
-- therefore guarantees that a role belongs to the same application.
CREATE UNIQUE INDEX "ApplicationRole_applicationId_id_key"
ON "ApplicationRole"("applicationId", "id");

CREATE TABLE "ApplicationCapability" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "capabilityKey" TEXT NOT NULL,
    "manifestVersion" INTEGER NOT NULL DEFAULT 1,
    "displayName" TEXT,
    "status" "ApplicationCapabilityStatus" NOT NULL DEFAULT 'DRAFT',
    "config" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "installedBy" UUID NOT NULL,
    "updatedBy" UUID NOT NULL,
    "installedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "activatedAt" TIMESTAMP(3),
    "suspendedAt" TIMESTAMP(3),
    "uninstalledAt" TIMESTAMP(3),
    "uninstalledBy" UUID,
    "statusReason" TEXT,
    "lastValidation" JSONB,
    "lastValidatedAt" TIMESTAMP(3),
    "lastValidationValid" BOOLEAN,

    CONSTRAINT "ApplicationCapability_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ApplicationCapability_applicationId_fkey"
      FOREIGN KEY ("applicationId") REFERENCES "Application"("id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ApplicationCapability_applicationId_capabilityKey_key"
ON "ApplicationCapability"("applicationId", "capabilityKey");

CREATE UNIQUE INDEX "ApplicationCapability_applicationId_id_key"
ON "ApplicationCapability"("applicationId", "id");

CREATE INDEX "ApplicationCapability_applicationId_status_idx"
ON "ApplicationCapability"("applicationId", "status");

CREATE INDEX "ApplicationCapability_capabilityKey_status_idx"
ON "ApplicationCapability"("capabilityKey", "status");

CREATE TABLE "ApplicationCapabilityPanel" (
    "applicationId" UUID NOT NULL,
    "capabilityId" UUID NOT NULL,
    "panelId" UUID NOT NULL,
    "config" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "assignedBy" UUID NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationCapabilityPanel_pkey"
      PRIMARY KEY ("capabilityId", "panelId"),
    CONSTRAINT "ApplicationCapabilityPanel_applicationId_capabilityId_fkey"
      FOREIGN KEY ("applicationId", "capabilityId")
      REFERENCES "ApplicationCapability"("applicationId", "id")
      ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ApplicationCapabilityPanel_applicationId_panelId_fkey"
      FOREIGN KEY ("applicationId", "panelId")
      REFERENCES "ApplicationPanel"("applicationId", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ApplicationCapabilityPanel_applicationId_panelId_idx"
ON "ApplicationCapabilityPanel"("applicationId", "panelId");

CREATE TABLE "ApplicationCapabilityRole" (
    "applicationId" UUID NOT NULL,
    "capabilityId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "scope" "CapabilityAudienceScope" NOT NULL DEFAULT 'ACCESS',
    "assignedBy" UUID NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationCapabilityRole_pkey"
      PRIMARY KEY ("capabilityId", "roleId", "scope"),
    CONSTRAINT "ApplicationCapabilityRole_applicationId_capabilityId_fkey"
      FOREIGN KEY ("applicationId", "capabilityId")
      REFERENCES "ApplicationCapability"("applicationId", "id")
      ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ApplicationCapabilityRole_applicationId_roleId_fkey"
      FOREIGN KEY ("applicationId", "roleId")
      REFERENCES "ApplicationRole"("applicationId", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ApplicationCapabilityRole_applicationId_roleId_scope_idx"
ON "ApplicationCapabilityRole"("applicationId", "roleId", "scope");
