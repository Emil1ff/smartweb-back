-- Published releases may disappear only as part of their parent application's
-- lifecycle. A direct delete while the parent still exists could leave
-- Application.publishedVersion pointing at a missing immutable release.
--
-- PostgreSQL executes an ON DELETE CASCADE from the parent's AFTER DELETE
-- referential-action trigger. At that point the parent row is no longer
-- visible to this transaction, which gives us a stable invariant without
-- relying on trigger depth or session flags.
CREATE FUNCTION "prevent_published_version_direct_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "Application"
        WHERE "id" = OLD."applicationId"
    ) THEN
        RAISE EXCEPTION 'PublishedVersion rows are immutable; delete the parent application instead'
            USING ERRCODE = '55000';
    END IF;

    RETURN OLD;
END;
$$;

CREATE TRIGGER "PublishedVersion_immutable_delete"
BEFORE DELETE ON "PublishedVersion"
FOR EACH ROW
EXECUTE FUNCTION "prevent_published_version_direct_delete"();
