CREATE TYPE "LandingStructureMode" AS ENUM ('SINGLE_PAGE', 'MULTI_PAGE');

ALTER TABLE "LandingSite"
ADD COLUMN "structureMode" "LandingStructureMode" NOT NULL DEFAULT 'SINGLE_PAGE';
