-- CreateTable
CREATE TABLE "ApplicationRecord" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "modelId" UUID NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "ownerId" UUID,
    "assignedTo" UUID,
    "createdBy" UUID NOT NULL,
    "updatedBy" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" UUID,

    CONSTRAINT "ApplicationRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordRelation" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "relationId" UUID NOT NULL,
    "sourceRecordId" UUID NOT NULL,
    "targetRecordId" UUID NOT NULL,
    "sourceUniqueKey" UUID,
    "targetUniqueKey" UUID,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecordRelation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordIndexValue" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "modelId" UUID NOT NULL,
    "recordId" UUID NOT NULL,
    "fieldId" UUID NOT NULL,
    "textValue" TEXT,
    "normalizedValue" TEXT,
    "numberValue" DECIMAL(65,20),
    "booleanValue" BOOLEAN,
    "dateTimeValue" TIMESTAMP(3),

    CONSTRAINT "RecordIndexValue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordUniqueValue" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "modelId" UUID NOT NULL,
    "recordId" UUID NOT NULL,
    "fieldId" UUID NOT NULL,
    "valueHash" TEXT NOT NULL,

    CONSTRAINT "RecordUniqueValue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApplicationRecord_applicationId_modelId_deletedAt_createdAt_idx" ON "ApplicationRecord"("applicationId", "modelId", "deletedAt", "createdAt");

-- CreateIndex
CREATE INDEX "ApplicationRecord_applicationId_modelId_ownerId_deletedAt_idx" ON "ApplicationRecord"("applicationId", "modelId", "ownerId", "deletedAt");

-- CreateIndex
CREATE INDEX "ApplicationRecord_applicationId_modelId_assignedTo_deletedA_idx" ON "ApplicationRecord"("applicationId", "modelId", "assignedTo", "deletedAt");

-- CreateIndex
CREATE INDEX "RecordRelation_applicationId_relationId_idx" ON "RecordRelation"("applicationId", "relationId");

-- CreateIndex
CREATE INDEX "RecordRelation_sourceRecordId_idx" ON "RecordRelation"("sourceRecordId");

-- CreateIndex
CREATE INDEX "RecordRelation_targetRecordId_idx" ON "RecordRelation"("targetRecordId");

-- CreateIndex
CREATE UNIQUE INDEX "RecordRelation_relationId_sourceRecordId_targetRecordId_key" ON "RecordRelation"("relationId", "sourceRecordId", "targetRecordId");

-- CreateIndex
CREATE UNIQUE INDEX "RecordRelation_relationId_sourceUniqueKey_key" ON "RecordRelation"("relationId", "sourceUniqueKey");

-- CreateIndex
CREATE UNIQUE INDEX "RecordRelation_relationId_targetUniqueKey_key" ON "RecordRelation"("relationId", "targetUniqueKey");

-- CreateIndex
CREATE INDEX "RecordIndexValue_applicationId_modelId_fieldId_normalizedVa_idx" ON "RecordIndexValue"("applicationId", "modelId", "fieldId", "normalizedValue");

-- CreateIndex
CREATE INDEX "RecordIndexValue_applicationId_modelId_fieldId_numberValue_idx" ON "RecordIndexValue"("applicationId", "modelId", "fieldId", "numberValue");

-- CreateIndex
CREATE INDEX "RecordIndexValue_applicationId_modelId_fieldId_dateTimeValu_idx" ON "RecordIndexValue"("applicationId", "modelId", "fieldId", "dateTimeValue");

-- CreateIndex
CREATE INDEX "RecordIndexValue_applicationId_modelId_fieldId_booleanValue_idx" ON "RecordIndexValue"("applicationId", "modelId", "fieldId", "booleanValue");

-- CreateIndex
CREATE UNIQUE INDEX "RecordIndexValue_recordId_fieldId_key" ON "RecordIndexValue"("recordId", "fieldId");

-- CreateIndex
CREATE INDEX "RecordUniqueValue_recordId_idx" ON "RecordUniqueValue"("recordId");

-- CreateIndex
CREATE UNIQUE INDEX "RecordUniqueValue_applicationId_modelId_fieldId_valueHash_key" ON "RecordUniqueValue"("applicationId", "modelId", "fieldId", "valueHash");

-- CreateIndex
CREATE UNIQUE INDEX "RecordUniqueValue_recordId_fieldId_key" ON "RecordUniqueValue"("recordId", "fieldId");

-- AddForeignKey
ALTER TABLE "ApplicationRecord" ADD CONSTRAINT "ApplicationRecord_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationRecord" ADD CONSTRAINT "ApplicationRecord_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "DataModel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordRelation" ADD CONSTRAINT "RecordRelation_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordRelation" ADD CONSTRAINT "RecordRelation_relationId_fkey" FOREIGN KEY ("relationId") REFERENCES "DataRelation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordRelation" ADD CONSTRAINT "RecordRelation_sourceRecordId_fkey" FOREIGN KEY ("sourceRecordId") REFERENCES "ApplicationRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordRelation" ADD CONSTRAINT "RecordRelation_targetRecordId_fkey" FOREIGN KEY ("targetRecordId") REFERENCES "ApplicationRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordIndexValue" ADD CONSTRAINT "RecordIndexValue_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordIndexValue" ADD CONSTRAINT "RecordIndexValue_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "DataModel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordIndexValue" ADD CONSTRAINT "RecordIndexValue_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "ApplicationRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordIndexValue" ADD CONSTRAINT "RecordIndexValue_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "DataField"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordUniqueValue" ADD CONSTRAINT "RecordUniqueValue_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordUniqueValue" ADD CONSTRAINT "RecordUniqueValue_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "DataModel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordUniqueValue" ADD CONSTRAINT "RecordUniqueValue_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "ApplicationRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordUniqueValue" ADD CONSTRAINT "RecordUniqueValue_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "DataField"("id") ON DELETE CASCADE ON UPDATE CASCADE;
