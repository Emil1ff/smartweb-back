-- Public registration in a multi-panel application must target an explicitly
-- selected audience role. Existing applications remain fail-closed until an
-- owner chooses a safe, single-panel role.
ALTER TABLE "Application"
ADD COLUMN "registrationRoleId" UUID;

CREATE INDEX "Application_registrationRoleId_idx"
ON "Application"("registrationRoleId");

ALTER TABLE "Application"
ADD CONSTRAINT "Application_registrationRoleId_fkey"
FOREIGN KEY ("registrationRoleId") REFERENCES "ApplicationRole"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
