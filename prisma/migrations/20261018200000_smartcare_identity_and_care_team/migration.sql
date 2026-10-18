-- SmartCare identity is deliberately application-scoped. The composite keys
-- below prevent a membership/profile identifier from being paired with a
-- different tenant even if an application bug supplies mismatched UUIDs.

CREATE TYPE "SmartCareProfileStatus" AS ENUM ('ACTIVE', 'SUSPENDED');
CREATE TYPE "CareTeamAssignmentRole" AS ENUM ('PRIMARY', 'CONSULTING', 'COVERING');
CREATE TYPE "CareTeamAssignmentStatus" AS ENUM ('ACTIVE', 'ENDED');

CREATE UNIQUE INDEX "ApplicationMembership_applicationId_id_key"
ON "ApplicationMembership"("applicationId", "id");

CREATE TABLE "PatientProfile" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "medicalRecordNumber" TEXT NOT NULL,
    "status" "SmartCareProfileStatus" NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" UUID NOT NULL,
    "updatedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PatientProfile_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PatientProfile_version_check" CHECK ("version" >= 1),
    CONSTRAINT "PatientProfile_medicalRecordNumber_check"
      CHECK (length(btrim("medicalRecordNumber")) BETWEEN 2 AND 64)
);

CREATE TABLE "PractitionerProfile" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "practitionerNumber" TEXT NOT NULL,
    "licenseNumber" TEXT,
    "specialty" TEXT,
    "status" "SmartCareProfileStatus" NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" UUID NOT NULL,
    "updatedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PractitionerProfile_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PractitionerProfile_version_check" CHECK ("version" >= 1),
    CONSTRAINT "PractitionerProfile_practitionerNumber_check"
      CHECK (length(btrim("practitionerNumber")) BETWEEN 2 AND 64),
    CONSTRAINT "PractitionerProfile_licenseNumber_check"
      CHECK ("licenseNumber" IS NULL OR length(btrim("licenseNumber")) BETWEEN 2 AND 64),
    CONSTRAINT "PractitionerProfile_specialty_check"
      CHECK ("specialty" IS NULL OR length(btrim("specialty")) BETWEEN 2 AND 120)
);

CREATE TABLE "CareTeamAssignment" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "patientProfileId" UUID NOT NULL,
    "practitionerProfileId" UUID NOT NULL,
    "role" "CareTeamAssignmentRole" NOT NULL DEFAULT 'PRIMARY',
    "status" "CareTeamAssignmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" UUID NOT NULL,
    "updatedBy" UUID NOT NULL,
    "endedBy" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CareTeamAssignment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CareTeamAssignment_version_check" CHECK ("version" >= 1),
    CONSTRAINT "CareTeamAssignment_state_check" CHECK (
      ("status" = 'ACTIVE' AND "endedAt" IS NULL) OR
      ("status" = 'ENDED' AND "endedAt" IS NOT NULL)
    ),
    CONSTRAINT "CareTeamAssignment_interval_check"
      CHECK ("endedAt" IS NULL OR "endedAt" >= "startsAt"),
    CONSTRAINT "CareTeamAssignment_endReason_check"
      CHECK ("endReason" IS NULL OR length(btrim("endReason")) BETWEEN 2 AND 500)
);

CREATE INDEX "PatientProfile_applicationId_status_idx"
ON "PatientProfile"("applicationId", "status");
CREATE UNIQUE INDEX "PatientProfile_applicationId_id_key"
ON "PatientProfile"("applicationId", "id");
CREATE UNIQUE INDEX "PatientProfile_applicationId_membershipId_key"
ON "PatientProfile"("applicationId", "membershipId");
CREATE UNIQUE INDEX "PatientProfile_applicationId_membershipId_id_key"
ON "PatientProfile"("applicationId", "membershipId", "id");
CREATE UNIQUE INDEX "PatientProfile_applicationId_medicalRecordNumber_key"
ON "PatientProfile"("applicationId", "medicalRecordNumber");

CREATE INDEX "PractitionerProfile_applicationId_status_idx"
ON "PractitionerProfile"("applicationId", "status");
CREATE UNIQUE INDEX "PractitionerProfile_applicationId_id_key"
ON "PractitionerProfile"("applicationId", "id");
CREATE UNIQUE INDEX "PractitionerProfile_applicationId_membershipId_key"
ON "PractitionerProfile"("applicationId", "membershipId");
CREATE UNIQUE INDEX "PractitionerProfile_applicationId_membershipId_id_key"
ON "PractitionerProfile"("applicationId", "membershipId", "id");
CREATE UNIQUE INDEX "PractitionerProfile_applicationId_practitionerNumber_key"
ON "PractitionerProfile"("applicationId", "practitionerNumber");
CREATE UNIQUE INDEX "PractitionerProfile_applicationId_licenseNumber_key"
ON "PractitionerProfile"("applicationId", "licenseNumber");

CREATE UNIQUE INDEX "CareTeamAssignment_applicationId_id_key"
ON "CareTeamAssignment"("applicationId", "id");
CREATE INDEX "CareTeamAssignment_applicationId_patientProfileId_status_st_idx"
ON "CareTeamAssignment"("applicationId", "patientProfileId", "status", "startsAt");
CREATE INDEX "CareTeamAssignment_applicationId_practitionerProfileId_stat_idx"
ON "CareTeamAssignment"("applicationId", "practitionerProfileId", "status", "startsAt");
CREATE UNIQUE INDEX "CareTeamAssignment_active_pair_key"
ON "CareTeamAssignment"("applicationId", "patientProfileId", "practitionerProfileId")
WHERE "status" = 'ACTIVE' AND "endedAt" IS NULL;

ALTER TABLE "PatientProfile"
ADD CONSTRAINT "PatientProfile_applicationId_fkey"
FOREIGN KEY ("applicationId") REFERENCES "Application"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PatientProfile"
ADD CONSTRAINT "PatientProfile_applicationId_membershipId_fkey"
FOREIGN KEY ("applicationId", "membershipId")
REFERENCES "ApplicationMembership"("applicationId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PractitionerProfile"
ADD CONSTRAINT "PractitionerProfile_applicationId_fkey"
FOREIGN KEY ("applicationId") REFERENCES "Application"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PractitionerProfile"
ADD CONSTRAINT "PractitionerProfile_applicationId_membershipId_fkey"
FOREIGN KEY ("applicationId", "membershipId")
REFERENCES "ApplicationMembership"("applicationId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CareTeamAssignment"
ADD CONSTRAINT "CareTeamAssignment_applicationId_fkey"
FOREIGN KEY ("applicationId") REFERENCES "Application"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CareTeamAssignment"
ADD CONSTRAINT "CareTeamAssignment_applicationId_patientProfileId_fkey"
FOREIGN KEY ("applicationId", "patientProfileId")
REFERENCES "PatientProfile"("applicationId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CareTeamAssignment"
ADD CONSTRAINT "CareTeamAssignment_applicationId_practitionerProfileId_fkey"
FOREIGN KEY ("applicationId", "practitionerProfileId")
REFERENCES "PractitionerProfile"("applicationId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CapabilityAppointment"
ADD COLUMN "practitionerProfileId" UUID,
ADD COLUMN "patientProfileId" UUID;

CREATE INDEX "CapabilityAppointment_applicationId_practitionerProfileId_s_idx"
ON "CapabilityAppointment"("applicationId", "practitionerProfileId", "startAt");
CREATE INDEX "CapabilityAppointment_applicationId_patientProfileId_startA_idx"
ON "CapabilityAppointment"("applicationId", "patientProfileId", "startAt");

ALTER TABLE "CapabilityAppointment"
ADD CONSTRAINT "CapabilityAppointment_applicationId_providerMembershipId_p_fkey"
FOREIGN KEY ("applicationId", "providerMembershipId", "practitionerProfileId")
REFERENCES "PractitionerProfile"("applicationId", "membershipId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CapabilityAppointment"
ADD CONSTRAINT "CapabilityAppointment_applicationId_customerMembershipId_p_fkey"
FOREIGN KEY ("applicationId", "customerMembershipId", "patientProfileId")
REFERENCES "PatientProfile"("applicationId", "membershipId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;
