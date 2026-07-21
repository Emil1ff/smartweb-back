ALTER TABLE "Session" DROP CONSTRAINT IF EXISTS "Session_refreshTokenId_fkey";

ALTER TABLE "RefreshToken"
ADD COLUMN "sessionId" UUID,
ADD COLUMN "familyId" UUID NOT NULL DEFAULT gen_random_uuid(),
ADD COLUMN "parentTokenId" UUID,
ADD COLUMN "replacedByTokenId" UUID,
ADD COLUMN "usedAt" TIMESTAMP(3),
ADD COLUMN "revokeReason" TEXT;

UPDATE "RefreshToken" rt
SET "sessionId" = s.id
FROM "Session" s
WHERE s."refreshTokenId" = rt.id;

UPDATE "RefreshToken"
SET "revokedAt" = COALESCE("revokedAt", CURRENT_TIMESTAMP),
    "revokeReason" = COALESCE("revokeReason", 'LEGACY_TOKEN_WITHOUT_SESSION')
WHERE "sessionId" IS NULL;

ALTER TABLE "Session" DROP COLUMN "refreshTokenId";

CREATE UNIQUE INDEX "RefreshToken_replacedByTokenId_key"
ON "RefreshToken"("replacedByTokenId");
CREATE INDEX "RefreshToken_sessionId_idx" ON "RefreshToken"("sessionId");
CREATE INDEX "RefreshToken_familyId_idx" ON "RefreshToken"("familyId");

ALTER TABLE "RefreshToken"
ADD CONSTRAINT "RefreshToken_sessionId_fkey"
FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RefreshToken"
ADD CONSTRAINT "RefreshToken_parentTokenId_fkey"
FOREIGN KEY ("parentTokenId") REFERENCES "RefreshToken"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RefreshToken"
ADD CONSTRAINT "RefreshToken_replacedByTokenId_fkey"
FOREIGN KEY ("replacedByTokenId") REFERENCES "RefreshToken"("id") ON DELETE SET NULL ON UPDATE CASCADE;
