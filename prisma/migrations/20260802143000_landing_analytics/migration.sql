-- CreateEnum
CREATE TYPE "LandingMetricType" AS ENUM ('PAGE_VIEW', 'CTA_CLICK', 'FORM_SUBMISSION');

-- CreateTable
CREATE TABLE "LandingMetricDaily" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "landingSiteId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "pageKey" TEXT NOT NULL,
    "componentKey" TEXT NOT NULL DEFAULT '',
    "actionType" TEXT NOT NULL DEFAULT '',
    "type" "LandingMetricType" NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "firstOccurredAt" TIMESTAMP(3) NOT NULL,
    "lastOccurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LandingMetricDaily_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LandingMetricDaily_applicationId_day_pageKey_componentKey_actionType_type_key"
ON "LandingMetricDaily"("applicationId", "day", "pageKey", "componentKey", "actionType", "type");
CREATE INDEX "LandingMetricDaily_applicationId_day_idx" ON "LandingMetricDaily"("applicationId", "day");
CREATE INDEX "LandingMetricDaily_landingSiteId_type_day_idx" ON "LandingMetricDaily"("landingSiteId", "type", "day");

ALTER TABLE "LandingMetricDaily" ADD CONSTRAINT "LandingMetricDaily_applicationId_fkey"
FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LandingMetricDaily" ADD CONSTRAINT "LandingMetricDaily_landingSiteId_fkey"
FOREIGN KEY ("landingSiteId") REFERENCES "LandingSite"("id") ON DELETE CASCADE ON UPDATE CASCADE;
