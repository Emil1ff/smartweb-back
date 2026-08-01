CREATE TYPE "LandingSubmissionStatus" AS ENUM ('NEW', 'READ', 'ARCHIVED');

CREATE TABLE "LandingSubmission" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "landingSiteId" UUID NOT NULL,
  "pageKey" TEXT NOT NULL,
  "componentKey" TEXT NOT NULL,
  "values" JSONB NOT NULL,
  "status" "LandingSubmissionStatus" NOT NULL DEFAULT 'NEW',
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LandingSubmission_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LandingSubmission_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "LandingSubmission_landingSiteId_fkey" FOREIGN KEY ("landingSiteId") REFERENCES "LandingSite"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "LandingSubmission_applicationId_status_createdAt_idx"
ON "LandingSubmission"("applicationId", "status", "createdAt");

CREATE INDEX "LandingSubmission_landingSiteId_componentKey_createdAt_idx"
ON "LandingSubmission"("landingSiteId", "componentKey", "createdAt");
