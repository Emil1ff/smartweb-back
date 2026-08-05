DROP INDEX IF EXISTS "Workspace_personalOwnerId_key";

CREATE INDEX "Workspace_personalOwnerId_deletedAt_idx"
ON "Workspace"("personalOwnerId", "deletedAt");
