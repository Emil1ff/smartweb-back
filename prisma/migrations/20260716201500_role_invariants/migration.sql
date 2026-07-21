-- Database-level invariants prevent concurrent requests or direct SQL writes
-- from creating multiple Root roles or multiple active default roles.
CREATE UNIQUE INDEX "Role_single_root"
ON "Role" (("isRoot"))
WHERE "isRoot" = true;

CREATE UNIQUE INDEX "Role_single_active_default"
ON "Role" (("isDefault"))
WHERE "isDefault" = true AND "isActive" = true;

ALTER TABLE "Role"
ADD CONSTRAINT "Role_root_is_system_check"
CHECK (NOT "isRoot" OR "isSystem");
