CREATE TYPE "ApplicationRecordScope" AS ENUM ('ALL', 'OWN', 'ASSIGNED');

ALTER TABLE "ApplicationRolePermission"
ADD COLUMN "recordScope" "ApplicationRecordScope";
