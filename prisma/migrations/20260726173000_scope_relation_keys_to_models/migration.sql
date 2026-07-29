DROP INDEX "DataRelation_applicationId_sourceKey_key";

CREATE UNIQUE INDEX "DataRelation_applicationId_sourceModelId_sourceKey_key"
ON "DataRelation"("applicationId", "sourceModelId", "sourceKey");

CREATE UNIQUE INDEX "DataRelation_applicationId_targetModelId_targetKey_key"
ON "DataRelation"("applicationId", "targetModelId", "targetKey");
