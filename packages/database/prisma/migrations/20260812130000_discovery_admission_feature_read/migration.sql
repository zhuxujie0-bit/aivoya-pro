SET ROLE aivoya_owner;

CREATE OR REPLACE FUNCTION app_private.live_buyer_discovery_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.tenants AS tenant
    JOIN public.tenant_feature_flags AS flag
      ON flag.tenant_id = tenant.id
    WHERE tenant.id = app_private.current_tenant_id()
      AND tenant.status::text = 'ACTIVE'
      AND flag.key = 'lieying.live_buyer_discovery'
      AND flag.enabled = true
  )
$$;

REVOKE ALL ON FUNCTION app_private.live_buyer_discovery_enabled()
  FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT EXECUTE ON FUNCTION app_private.live_buyer_discovery_enabled()
  TO aivoya_app, aivoya_worker;

RESET ROLE;
