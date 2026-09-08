SET ROLE aivoya_owner;

CREATE TABLE public.invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  email varchar(320) NOT NULL,
  display_name varchar(160) NOT NULL,
  is_admin boolean NOT NULL DEFAULT false,
  functions text[] NOT NULL DEFAULT '{}',
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz(6) NOT NULL,
  accepted_at timestamptz(6),
  revoked_at timestamptz(6),
  created_by_id uuid NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX invites_tenant_id_expires_at_idx ON public.invites(tenant_id, expires_at);

ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invites FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.invites
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON public.invites FROM aivoya_app, aivoya_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invites TO aivoya_app;

-- The pre-login SECURITY DEFINER functions run as aivoya_auth_definer; grant it the
-- table privileges its function bodies need (RLS is bypassed via BYPASSRLS, but table
-- grants are still enforced). SELECT on tenants is already granted by an earlier migration.
GRANT SELECT, INSERT, UPDATE ON public.invites TO aivoya_auth_definer;

RESET ROLE;
-- Definer functions must be OWNED by a BYPASSRLS role so they can read/write invites
-- pre-login, when there is no app.tenant_id context and RLS would otherwise filter every
-- row. aivoya_auth_definer is that role (matches the desktop access resolver convention).
SET ROLE aivoya_auth_definer;
SET check_function_bodies = off;

DROP FUNCTION IF EXISTS app_private.preview_invite(bytea);
DROP FUNCTION IF EXISTS app_private.consume_invite(bytea);

-- preview_invite: read-only lookup used pre-login to render the accept-invite page.
-- SECURITY DEFINER so it bypasses RLS (no app.tenant_id context before login).
CREATE OR REPLACE FUNCTION app_private.preview_invite(p_token_hash bytea)
RETURNS TABLE (
  tenant_name text,
  email text,
  display_name text,
  is_admin boolean,
  valid boolean
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT
    t.name::text,
    i.email::text,
    i.display_name::text,
    i.is_admin,
    (i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now())
  FROM public.invites i
  JOIN public.tenants t ON t.id = i.tenant_id
  WHERE i.token_hash = p_token_hash
$$;

-- consume_invite: atomically claims a still-valid invite and marks it accepted.
-- SECURITY DEFINER so it bypasses RLS (invite acceptance happens pre-login).
CREATE OR REPLACE FUNCTION app_private.consume_invite(p_token_hash bytea)
RETURNS TABLE (
  id uuid,
  tenant_id uuid,
  email text,
  display_name text,
  is_admin boolean,
  functions text[]
)
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT i.id INTO v_id
  FROM public.invites i
  WHERE i.token_hash = p_token_hash
    AND i.accepted_at IS NULL
    AND i.revoked_at IS NULL
    AND i.expires_at > now()
  FOR UPDATE;

  IF v_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.invites i
  SET accepted_at = now()
  WHERE i.id = v_id
  RETURNING
    i.id,
    i.tenant_id,
    i.email::text,
    i.display_name::text,
    i.is_admin,
    i.functions;
END
$$;

REVOKE ALL ON FUNCTION app_private.preview_invite(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.consume_invite(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.preview_invite(bytea) TO aivoya_app;
GRANT EXECUTE ON FUNCTION app_private.consume_invite(bytea) TO aivoya_app;

RESET check_function_bodies;
RESET ROLE;
