BEGIN;

SET ROLE aivoya_owner;

ALTER TABLE "content_assets"
  ADD COLUMN "archived_at" TIMESTAMPTZ(6),
  ADD COLUMN "archived_by_id" UUID,
  ADD COLUMN "archived_from_status" "AssetStatus";

-- Existing ARCHIVED rows predate lifecycle metadata. Their exact prior state
-- cannot be recovered, so archived_from_status remains NULL/UNKNOWN and those
-- rows cannot be restored. updated_at/updated_by_id preserve the best available archival evidence.
-- FORCE RLS would otherwise make this cross-tenant backfill silently update
-- zero rows because migration sessions do not carry app.tenant_id.
ALTER TABLE "content_assets" NO FORCE ROW LEVEL SECURITY;

UPDATE "content_assets"
SET "archived_at" = "updated_at",
    "archived_by_id" = "updated_by_id"
WHERE "status" = 'ARCHIVED';

ALTER TABLE "content_assets" FORCE ROW LEVEL SECURITY;

ALTER TABLE "content_assets" ADD CONSTRAINT "content_assets_archive_shape" CHECK (
  ("status" = 'ARCHIVED'
    AND "archived_at" IS NOT NULL
    AND "archived_by_id" IS NOT NULL
    AND ("archived_from_status" IS NULL OR "archived_from_status" <> 'ARCHIVED'))
  OR
  ("status" <> 'ARCHIVED'
    AND "archived_at" IS NULL
    AND "archived_by_id" IS NULL
    AND "archived_from_status" IS NULL)
);

RESET ROLE;

COMMIT;
