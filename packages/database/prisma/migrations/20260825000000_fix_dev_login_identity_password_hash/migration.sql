-- Fix app_private.resolve_dev_login_identity after a cross-PR migration collision.
--
-- Two independently-numbered migrations landed on main via the cloud/local integration merge:
--   * PR #62 (20260812160000_desktop_lead_collector) made resolve_dev_login_identity DELEGATE to
--     resolve_password_login_identity, selecting `row.credential_hash`.
--   * PR #57 (20260819120000_password_credentials) redefined resolve_password_login_identity to
--     source the *formal* credential from the new password_credentials table, renaming that row
--     field to `password_hash`.
-- Neither PR was broken alone; combined, resolve_dev_login_identity referenced a column
-- (`row.credential_hash`) that no longer exists -> every dev login failed with SQLSTATE 42703.
--
-- Intended design (encoded in dev-login.integration.test.ts): the dev credential and the formal
-- credential are SEPARATE. /dev/login authenticates against users.credential_hash; /auth/login
-- authenticates against password_credentials. Restore resolve_dev_login_identity to read
-- users.credential_hash directly (the original 20260721092000 shape, with the renamed column)
-- instead of delegating to the password-credentials resolver.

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
    u.credential_hash,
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

REVOKE ALL ON FUNCTION app_private.resolve_dev_login_identity(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.resolve_dev_login_identity(text) TO aivoya_app;
