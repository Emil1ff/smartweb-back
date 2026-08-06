ALTER TABLE "UserProfile"
ADD COLUMN "avatarStorageKey" TEXT,
ADD COLUMN "avatarMimeType" TEXT,
ADD COLUMN "avatarOriginalName" TEXT;

CREATE UNIQUE INDEX "UserProfile_avatarStorageKey_key"
ON "UserProfile"("avatarStorageKey");
