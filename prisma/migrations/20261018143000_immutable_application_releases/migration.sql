ALTER TABLE "PublishedVersion"
    ADD COLUMN "releaseFormatVersion" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "uiSnapshot" JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN "schemaSnapshot" JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN "capabilityManifest" JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Existing published versions become first-class releases without changing
-- their canonical legacy envelope. Legacy snapshots did not contain provider
-- config, so only the currently served version may capture config from the
-- matching ACTIVE installation at cutover; historical versions stay safe and
-- require a new publish before they can become executable in the future.
UPDATE "PublishedVersion" AS release
SET
    "uiSnapshot" = jsonb_build_object(
        'formatVersion', 1,
        'content', "snapshot" - 'models' - 'relations' - 'capabilities'
    ),
    "schemaSnapshot" = jsonb_build_object(
        'formatVersion', 1,
        'models', COALESCE("snapshot"->'models', '[]'::jsonb),
        'relations', COALESCE("snapshot"->'relations', '[]'::jsonb)
    ),
    "capabilityManifest" = jsonb_build_object(
        'formatVersion', 1,
        'capabilities', COALESCE(
            (
                SELECT jsonb_agg(
                    item.capability || jsonb_build_object(
                        'config', CASE
                            WHEN release."version" = (
                                SELECT application."publishedVersion"
                                FROM "Application" AS application
                                WHERE application."id" = release."applicationId"
                            )
                            THEN COALESCE(installation."config", '{}'::jsonb)
                            ELSE '{}'::jsonb
                        END
                    )
                    ORDER BY item.ordinal
                )
                FROM jsonb_array_elements(
                    COALESCE(release."snapshot"->'capabilities', '[]'::jsonb)
                ) WITH ORDINALITY AS item(capability, ordinal)
                LEFT JOIN "ApplicationCapability" AS installation
                    ON installation."id" = (item.capability->>'id')::uuid
                    AND installation."applicationId" = release."applicationId"
                    AND installation."status" = 'ACTIVE'
            ),
            '[]'::jsonb
        )
    );

-- A published release is append-only. Parent application deletion may still
-- cascade-delete history, but no release payload can be edited in place.
CREATE FUNCTION "prevent_published_version_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'PublishedVersion rows are immutable; create a new release instead'
        USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "PublishedVersion_immutable_update"
BEFORE UPDATE ON "PublishedVersion"
FOR EACH ROW
EXECUTE FUNCTION "prevent_published_version_update"();
