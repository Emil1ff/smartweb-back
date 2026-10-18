-- Delivery attempts need a monotonic material-configuration version that is
-- independent from the row's optimistic-lock version. Display-name and audit
-- metadata edits must not strand an in-flight email attempt.
ALTER TABLE "PlatformIntegration"
ADD COLUMN "configurationVersion" INTEGER NOT NULL DEFAULT 1,
ADD CONSTRAINT "PlatformIntegration_configurationVersion_positive_check"
CHECK ("configurationVersion" > 0);
