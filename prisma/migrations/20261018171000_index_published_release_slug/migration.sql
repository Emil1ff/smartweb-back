-- Public site routing resolves the slug from the active immutable UI release,
-- never from mutable Application metadata. Historical versions may share a
-- slug, so this is intentionally a non-unique lookup index; the resolver joins
-- the row to Application.publishedVersion and fails closed on ambiguity.
CREATE INDEX "PublishedVersion_published_slug_idx"
    ON "PublishedVersion" (("uiSnapshot" #>> '{content,slug}'));
