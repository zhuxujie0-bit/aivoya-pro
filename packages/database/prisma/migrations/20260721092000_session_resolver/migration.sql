SET ROLE aivoya_owner;

DO $$
BEGIN
  CREATE TYPE app_private.session_principal_row AS (
    user_id uuid,
    session_id uuid,
    tenant_id uuid,
    membership_id uuid,
    email text,
    display_name text,
    locale text,
    tenant_slug text,
    tenant_name text,
    tenant_timezone text,
    tenant_locale text,
    roles text[],
    permissions text[],
    expires_at timestamptz
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE app_private.dev_login_identity_row AS (
    user_id uuid,
    user_status text,
    dev_credential_hash text,
    membership_id uuid,
    membership_status text,
    tenant_id uuid,
    tenant_slug text,
    tenant_status text
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END
$$;

GRANT USAGE ON SCHEMA public TO aivoya_auth_definer;
GRANT SELECT ON users, tenants, memberships, roles, role_permissions, membership_roles, sessions
  TO aivoya_auth_definer;

RESET ROLE;
SET ROLE aivoya_auth_definer;
SET check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.resolve_session_principal(p_token_hash bytea)
RETURNS SETOF app_private.session_principal_row
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public, app_private
AS $$
  SELECT ROW(
    u.id,
    s.id,
    t.id,
    m.id,
    u.email_normalized,
    u.display_name,
    u.locale,
    t.slug,
    t.name,
    t.timezone,
    t.locale,
    COALESCE(array_agg(DISTINCT r.key) FILTER (WHERE r.key IS NOT NULL), ARRAY[]::text[]),
    COALESCE(array_agg(DISTINCT rp.permission_key) FILTER (WHERE rp.permission_key IS NOT NULL), ARRAY[]::text[]),
    s.expires_at
  )::app_private.session_principal_row
  FROM public.sessions s
  JOIN public.users u ON u.id = s.user_id
  JOIN public.tenants t ON t.id = s.tenant_id
  JOIN public.memberships m ON m.id = s.membership_id
    AND m.tenant_id = s.tenant_id
    AND m.user_id = s.user_id
  LEFT JOIN public.membership_roles mr ON mr.tenant_id = m.tenant_id
    AND mr.membership_id = m.id
  LEFT JOIN public.roles r ON r.tenant_id = mr.tenant_id
    AND r.id = mr.role_id
  LEFT JOIN public.role_permissions rp ON rp.tenant_id = r.tenant_id
    AND rp.role_id = r.id
  WHERE s.token_hash = p_token_hash
    AND s.revoked_at IS NULL
    AND s.expires_at > statement_timestamp()
    AND s.idle_expires_at > statement_timestamp()
    AND u.status = 'ACTIVE'
    AND t.status = 'ACTIVE'
    AND m.status = 'ACTIVE'
  GROUP BY u.id, s.id, t.id, m.id
$$;

CREATE OR REPLACE FUNCTION app_private.resolve_dev_login_identity(p_email text)
RETURNS SETOF app_private.dev_login_identity_row
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public, app_private
AS $$
  SELECT ROW(
    u.id,
    u.status::text,
    u.dev_credential_hash,
    m.id,
    m.status::text,
    t.id,
    t.slug,
    t.status::text
  )::app_private.dev_login_identity_row
  FROM public.users u
  LEFT JOIN public.memberships m ON m.user_id = u.id
  LEFT JOIN public.tenants t ON t.id = m.tenant_id
  WHERE u.email_normalized = lower(trim(p_email))
$$;

REVOKE ALL ON FUNCTION app_private.resolve_session_principal(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.resolve_dev_login_identity(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.resolve_session_principal(bytea) TO aivoya_app, aivoya_worker;
GRANT EXECUTE ON FUNCTION app_private.resolve_dev_login_identity(text) TO aivoya_app;
RESET check_function_bodies;

RESET ROLE;
SET ROLE aivoya_owner;

CREATE OR REPLACE FUNCTION app_private.touch_session(p_session_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
VOLATILE
SET search_path = pg_catalog, public
AS $$
  UPDATE public.sessions
  SET last_seen_at = statement_timestamp(),
      idle_expires_at = LEAST(expires_at, statement_timestamp() + interval '12 hours')
  WHERE id = p_session_id
    AND last_seen_at < statement_timestamp() - interval '5 minutes'
$$;

REVOKE ALL ON FUNCTION app_private.touch_session(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.touch_session(uuid) TO aivoya_app, aivoya_worker;

RESET ROLE;
