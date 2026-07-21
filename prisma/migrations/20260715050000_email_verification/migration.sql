ALTER TABLE "EmailVerificationToken"
ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'VERIFY_EMAIL',
ADD COLUMN "supersededAt" TIMESTAMP(3),
ADD COLUMN "requestedIp" TEXT;

CREATE INDEX "EmailVerificationToken_userId_purpose_createdAt_idx"
ON "EmailVerificationToken"("userId", "purpose", "createdAt");

CREATE UNIQUE INDEX "EmailVerificationToken_single_active_idx"
ON "EmailVerificationToken"("userId", "purpose")
WHERE "usedAt" IS NULL AND "supersededAt" IS NULL;
