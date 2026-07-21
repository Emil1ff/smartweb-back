ALTER TABLE "PasswordResetToken"
ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'RESET_PASSWORD',
ADD COLUMN "supersededAt" TIMESTAMP(3),
ADD COLUMN "requestedIp" TEXT;

CREATE INDEX "PasswordResetToken_userId_purpose_createdAt_idx"
ON "PasswordResetToken"("userId", "purpose", "createdAt");

CREATE UNIQUE INDEX "PasswordResetToken_single_active_idx"
ON "PasswordResetToken"("userId", "purpose")
WHERE "usedAt" IS NULL AND "supersededAt" IS NULL;
