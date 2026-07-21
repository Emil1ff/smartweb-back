ALTER TABLE "OAuthProvider"
ADD COLUMN "emailVerified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX "OAuthProvider_userId_provider_key"
ON "OAuthProvider"("userId", "provider");
