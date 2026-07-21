ALTER TABLE "User"
ADD COLUMN "securityStamp" UUID NOT NULL DEFAULT gen_random_uuid(),
ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "Session"
ADD COLUMN "expiresAt" TIMESTAMP(3);

UPDATE "Session" AS s
SET "expiresAt" = COALESCE(
  (SELECT rt."expiresAt" FROM "RefreshToken" rt WHERE rt."id" = s."refreshTokenId"),
  s."createdAt" + INTERVAL '30 days'
);

ALTER TABLE "Session"
ALTER COLUMN "expiresAt" SET NOT NULL;

CREATE INDEX "Session_userId_isRevoked_expiresAt_idx"
ON "Session"("userId", "isRevoked", "expiresAt");
