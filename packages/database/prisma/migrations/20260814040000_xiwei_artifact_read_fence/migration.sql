SET ROLE aivoya_owner;

-- Worker may read immutable artifacts but must not receive table UPDATE just
-- to acquire a row lock. This narrow owner-owned helper locks one exact
-- tenant-scoped artifact row for the duration of the caller transaction.
CREATE OR REPLACE FUNCTION app_private.agent_artifact_read_fence(
  p_artifact_id uuid,
  p_tenant_id uuid
)
RETURNS TABLE(id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
    SELECT a.id
    FROM public.agent_artifacts AS a
    WHERE a.id = p_artifact_id
      AND a.tenant_id = p_tenant_id
    FOR SHARE;
END;
$$;

ALTER FUNCTION app_private.agent_artifact_read_fence(uuid, uuid) OWNER TO aivoya_owner;
REVOKE ALL ON FUNCTION app_private.agent_artifact_read_fence(uuid, uuid) FROM PUBLIC, aivoya_app, aivoya_auth_definer;
GRANT EXECUTE ON FUNCTION app_private.agent_artifact_read_fence(uuid, uuid) TO aivoya_worker;

RESET ROLE;
