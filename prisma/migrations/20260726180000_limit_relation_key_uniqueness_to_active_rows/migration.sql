DROP INDEX "DataRelation_applicationId_sourceModelId_sourceKey_key";
DROP INDEX "DataRelation_applicationId_targetModelId_targetKey_key";

CREATE UNIQUE INDEX "DataRelation_active_source_model_key"
ON "DataRelation"("applicationId", "sourceModelId", "sourceKey")
WHERE "deletedAt" IS NULL;

CREATE UNIQUE INDEX "DataRelation_active_target_model_key"
ON "DataRelation"("applicationId", "targetModelId", "targetKey")
WHERE "deletedAt" IS NULL;
