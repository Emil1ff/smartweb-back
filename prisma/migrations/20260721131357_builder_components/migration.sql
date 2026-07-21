-- CreateEnum
CREATE TYPE "BuilderComponentType" AS ENUM ('TABLE', 'FORM', 'DETAIL', 'STATISTIC');

-- CreateTable
CREATE TABLE "BuilderComponent" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "pageId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "type" "BuilderComponentType" NOT NULL,
    "componentVersion" INTEGER NOT NULL DEFAULT 1,
    "grid" JSONB NOT NULL,
    "config" JSONB NOT NULL,
    "binding" JSONB NOT NULL,
    "accessPolicy" JSONB,
    "order" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" UUID NOT NULL,
    "updatedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" UUID,

    CONSTRAINT "BuilderComponent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BuilderComponent_applicationId_pageId_deletedAt_order_idx" ON "BuilderComponent"("applicationId", "pageId", "deletedAt", "order");

-- CreateIndex
CREATE INDEX "BuilderComponent_applicationId_type_deletedAt_idx" ON "BuilderComponent"("applicationId", "type", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "BuilderComponent_pageId_key_key" ON "BuilderComponent"("pageId", "key");

-- AddForeignKey
ALTER TABLE "BuilderComponent" ADD CONSTRAINT "BuilderComponent_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuilderComponent" ADD CONSTRAINT "BuilderComponent_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "BuilderPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
