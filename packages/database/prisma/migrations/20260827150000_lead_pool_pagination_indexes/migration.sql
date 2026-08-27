-- Stable, tenant-scoped ordering for the server-paginated web lead pool.
-- The PascalCase web runtime tables share the production database with canonical tables.
CREATE INDEX IF NOT EXISTS "Lead_tenant_updated_id_idx"
  ON public."Lead" ("tenantId", "updatedAt" DESC, id DESC);
