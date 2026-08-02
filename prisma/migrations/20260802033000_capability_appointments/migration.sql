CREATE TYPE "AppointmentStatus" AS ENUM (
  'PENDING',
  'CONFIRMED',
  'CANCELLED',
  'COMPLETED',
  'NO_SHOW'
);

CREATE TABLE "CapabilityAppointmentAvailability" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "capabilityId" UUID NOT NULL,
  "providerMembershipId" UUID NOT NULL,
  "weekday" INTEGER NOT NULL,
  "startMinute" INTEGER NOT NULL,
  "endMinute" INTEGER NOT NULL,
  "timezone" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdBy" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "CapabilityAppointmentAvailability_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CapabilityAppointmentAvailability_weekday_check" CHECK ("weekday" BETWEEN 0 AND 6),
  CONSTRAINT "CapabilityAppointmentAvailability_minutes_check" CHECK (
    "startMinute" >= 0 AND "startMinute" < 1440 AND
    "endMinute" > 0 AND "endMinute" <= 1440 AND
    "startMinute" < "endMinute"
  )
);

CREATE TABLE "CapabilityAppointment" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "capabilityId" UUID NOT NULL,
  "providerMembershipId" UUID NOT NULL,
  "customerMembershipId" UUID NOT NULL,
  "startAt" TIMESTAMP(3) NOT NULL,
  "endAt" TIMESTAMP(3) NOT NULL,
  "timezone" TEXT NOT NULL,
  "status" "AppointmentStatus" NOT NULL DEFAULT 'PENDING',
  "reason" TEXT,
  "notes" TEXT,
  "cancellationReason" TEXT,
  "cancelledBy" UUID,
  "cancelledAt" TIMESTAMP(3),
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdBy" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "CapabilityAppointment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CapabilityAppointment_time_check" CHECK ("startAt" < "endAt"),
  CONSTRAINT "CapabilityAppointment_participants_check" CHECK ("providerMembershipId" <> "customerMembershipId")
);

CREATE UNIQUE INDEX "CapabilityAppointmentAvailability_capabilityId_providerMembershipId_weekday_startMinute_endMinute_key"
ON "CapabilityAppointmentAvailability"("capabilityId", "providerMembershipId", "weekday", "startMinute", "endMinute");

CREATE INDEX "CapabilityAppointmentAvailability_applicationId_providerMembershipId_weekday_isActive_idx"
ON "CapabilityAppointmentAvailability"("applicationId", "providerMembershipId", "weekday", "isActive");

CREATE INDEX "CapabilityAppointment_applicationId_providerMembershipId_startAt_endAt_status_idx"
ON "CapabilityAppointment"("applicationId", "providerMembershipId", "startAt", "endAt", "status");

CREATE INDEX "CapabilityAppointment_applicationId_customerMembershipId_startAt_endAt_status_idx"
ON "CapabilityAppointment"("applicationId", "customerMembershipId", "startAt", "endAt", "status");

CREATE INDEX "CapabilityAppointment_capabilityId_status_startAt_idx"
ON "CapabilityAppointment"("capabilityId", "status", "startAt");

ALTER TABLE "CapabilityAppointmentAvailability"
ADD CONSTRAINT "CapabilityAppointmentAvailability_applicationId_fkey"
FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CapabilityAppointmentAvailability"
ADD CONSTRAINT "CapabilityAppointmentAvailability_applicationId_capabilityId_fkey"
FOREIGN KEY ("applicationId", "capabilityId") REFERENCES "ApplicationCapability"("applicationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CapabilityAppointmentAvailability"
ADD CONSTRAINT "CapabilityAppointmentAvailability_providerMembershipId_fkey"
FOREIGN KEY ("providerMembershipId") REFERENCES "ApplicationMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CapabilityAppointment"
ADD CONSTRAINT "CapabilityAppointment_applicationId_fkey"
FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CapabilityAppointment"
ADD CONSTRAINT "CapabilityAppointment_applicationId_capabilityId_fkey"
FOREIGN KEY ("applicationId", "capabilityId") REFERENCES "ApplicationCapability"("applicationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CapabilityAppointment"
ADD CONSTRAINT "CapabilityAppointment_providerMembershipId_fkey"
FOREIGN KEY ("providerMembershipId") REFERENCES "ApplicationMembership"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CapabilityAppointment"
ADD CONSTRAINT "CapabilityAppointment_customerMembershipId_fkey"
FOREIGN KEY ("customerMembershipId") REFERENCES "ApplicationMembership"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
