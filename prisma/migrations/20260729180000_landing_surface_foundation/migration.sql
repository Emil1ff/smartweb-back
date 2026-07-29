CREATE TYPE "ApplicationPanelSurfaceType" AS ENUM ('DASHBOARD', 'LANDING');

ALTER TYPE "BuilderComponentType" ADD VALUE IF NOT EXISTS 'HERO';
ALTER TYPE "BuilderComponentType" ADD VALUE IF NOT EXISTS 'TEXT';
ALTER TYPE "BuilderComponentType" ADD VALUE IF NOT EXISTS 'IMAGE';
ALTER TYPE "BuilderComponentType" ADD VALUE IF NOT EXISTS 'CTA';
ALTER TYPE "BuilderComponentType" ADD VALUE IF NOT EXISTS 'FEATURES';
ALTER TYPE "BuilderComponentType" ADD VALUE IF NOT EXISTS 'FAQ';
ALTER TYPE "BuilderComponentType" ADD VALUE IF NOT EXISTS 'TESTIMONIALS';
ALTER TYPE "BuilderComponentType" ADD VALUE IF NOT EXISTS 'CONTACT_FORM';
ALTER TYPE "BuilderComponentType" ADD VALUE IF NOT EXISTS 'NAVBAR';
ALTER TYPE "BuilderComponentType" ADD VALUE IF NOT EXISTS 'FOOTER';

ALTER TABLE "ApplicationPanel"
ADD COLUMN "surfaceType" "ApplicationPanelSurfaceType" NOT NULL DEFAULT 'DASHBOARD';

CREATE TABLE "LandingSite" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "panelId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "visibility" "ApplicationVisibility" NOT NULL DEFAULT 'PUBLIC',
    "templateKey" TEXT NOT NULL DEFAULT 'blank',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "seo" JSONB,
    "settings" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" UUID NOT NULL,
    "updatedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LandingSite_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LandingSite_applicationId_fkey"
      FOREIGN KEY ("applicationId") REFERENCES "Application"("id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ApplicationPanel_applicationId_id_key"
ON "ApplicationPanel"("applicationId", "id");

ALTER TABLE "LandingSite"
ADD CONSTRAINT "LandingSite_applicationId_panelId_fkey"
FOREIGN KEY ("applicationId", "panelId")
REFERENCES "ApplicationPanel"("applicationId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "LandingSite_applicationId_key"
ON "LandingSite"("applicationId");

CREATE UNIQUE INDEX "LandingSite_panelId_key"
ON "LandingSite"("panelId");

CREATE UNIQUE INDEX "LandingSite_applicationId_panelId_key"
ON "LandingSite"("applicationId", "panelId");

CREATE INDEX "LandingSite_applicationId_enabled_visibility_idx"
ON "LandingSite"("applicationId", "enabled", "visibility");

CREATE INDEX "ApplicationPanel_applicationId_surfaceType_isActive_idx"
ON "ApplicationPanel"("applicationId", "surfaceType", "isActive");

-- Defence in depth for manual SQL and future code paths: an application can
-- never expose two active landing surfaces even if LandingSite is bypassed.
CREATE UNIQUE INDEX "ApplicationPanel_one_active_landing_surface"
ON "ApplicationPanel"("applicationId")
WHERE "surfaceType" = 'LANDING' AND "isActive" = true;
