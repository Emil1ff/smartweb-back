-- CreateTable
CREATE TABLE "PreviewToken" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "draftRevision" INTEGER NOT NULL,
    "createdBy" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastAccessedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PreviewToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PreviewToken_tokenHash_key" ON "PreviewToken"("tokenHash");

-- CreateIndex
CREATE INDEX "PreviewToken_applicationId_revokedAt_expiresAt_idx" ON "PreviewToken"("applicationId", "revokedAt", "expiresAt");

-- CreateIndex
CREATE INDEX "PreviewToken_createdBy_expiresAt_idx" ON "PreviewToken"("createdBy", "expiresAt");

-- AddForeignKey
ALTER TABLE "PreviewToken" ADD CONSTRAINT "PreviewToken_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PreviewToken" ADD CONSTRAINT "PreviewToken_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
