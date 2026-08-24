SET ROLE aivoya_owner;

RESET ROLE;
SET ROLE aivoya_auth_definer;
SET check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.issue_desktop_access_token(
  p_token_hash bytea,
  p_session_id uuid,
  p_expires_at timestamptz
)
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
VOLATILE
SET search_path = pg_catalog, public
AS $$
  INSERT INTO public.desktop_access_tokens (token_hash, session_id, expires_at)
  VALUES (p_token_hash, p_session_id, p_expires_at)
  RETURNING id
$$;

CREATE OR REPLACE FUNCTION app_private.revoke_desktop_access_tokens(p_session_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = pg_catalog, public
AS $$
DECLARE affected bigint;
BEGIN
  UPDATE public.desktop_access_tokens
  SET revoked_at = statement_timestamp()
  WHERE session_id = p_session_id AND revoked_at IS NULL;
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END
$$;

REVOKE ALL ON FUNCTION app_private.issue_desktop_access_token(bytea, uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.revoke_desktop_access_tokens(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.issue_desktop_access_token(bytea, uuid, timestamptz) TO aivoya_app;
GRANT EXECUTE ON FUNCTION app_private.revoke_desktop_access_tokens(uuid) TO aivoya_app;

RESET check_function_bodies;
RESET ROLE;
