CREATE TABLE "PlatformMarketingPage" (
    "id" TEXT NOT NULL DEFAULT 'primary',
    "content" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "isPublished" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformMarketingPage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlatformMarketingPage_isPublished_idx"
ON "PlatformMarketingPage"("isPublished");
