SET ROLE aivoya_auth_definer;

CREATE FUNCTION app_private.agent_run_summary(p_tenant_id uuid)
RETURNS TABLE(
  "statusCounts" jsonb,
  "completedLast24Hours" bigint,
  "lastUpdatedAt" timestamptz,
  "byKind" jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
  WITH scoped AS (
    SELECT agent_id, status, finished_at, updated_at
    FROM public.agent_runs
    WHERE tenant_id = p_tenant_id
      AND p_tenant_id = app_private.current_tenant_id()
  ),
  kind_counts AS (
    SELECT
      agent_id AS kind,
      COUNT(*) FILTER (WHERE status = 'RUNNING') AS running,
      COUNT(*) FILTER (
        WHERE status = 'SUCCEEDED'
          AND finished_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
      ) AS succeeded_last_24_hours,
      COUNT(*) FILTER (
        WHERE status = 'FAILED'
          AND finished_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
      ) AS failed_last_24_hours
    FROM scoped
    GROUP BY agent_id
  )
  SELECT
    jsonb_build_object(
      'RUNNING', COUNT(*) FILTER (WHERE status = 'RUNNING'),
      'SUCCEEDED', COUNT(*) FILTER (WHERE status = 'SUCCEEDED'),
      'FAILED', COUNT(*) FILTER (WHERE status = 'FAILED'),
      'CANCELLED', COUNT(*) FILTER (WHERE status = 'CANCELLED'),
      'BLOCKED', COUNT(*) FILTER (WHERE status = 'BLOCKED'),
      'ABORTED', COUNT(*) FILTER (WHERE status = 'ABORTED')
    ) AS "statusCounts",
    COUNT(*) FILTER (
      WHERE status = 'SUCCEEDED'
        AND finished_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
    ) AS "completedLast24Hours",
    MAX(updated_at) AS "lastUpdatedAt",
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'kind', kind,
        'running', running,
        'succeededLast24Hours', succeeded_last_24_hours,
        'failedLast24Hours', failed_last_24_hours
      ) ORDER BY kind)
      FROM kind_counts
    ), '[]'::jsonb) AS "byKind"
  FROM scoped
$$;

CREATE FUNCTION app_private.agent_run_recent(
  p_tenant_id uuid,
  p_limit integer,
  p_status text
)
RETURNS TABLE(
  id uuid,
  kind text,
  status text,
  "createdAt" timestamptz,
  "updatedAt" timestamptz,
  summary text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
  SELECT
    run.id,
    run.agent_id::text AS kind,
    run.status::text,
    run.created_at AS "createdAt",
    run.updated_at AS "updatedAt",
    run.safe_error_message::text AS summary
  FROM public.agent_runs AS run
  WHERE run.tenant_id = p_tenant_id
    AND p_tenant_id = app_private.current_tenant_id()
    AND (p_status IS NULL OR run.status::text = p_status)
  ORDER BY run.updated_at DESC, run.id DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
$$;

REVOKE ALL ON FUNCTION app_private.agent_run_summary(uuid) FROM PUBLIC, aivoya_worker;
REVOKE ALL ON FUNCTION app_private.agent_run_recent(uuid, integer, text) FROM PUBLIC, aivoya_worker;
GRANT EXECUTE ON FUNCTION app_private.agent_run_summary(uuid) TO aivoya_app;
GRANT EXECUTE ON FUNCTION app_private.agent_run_recent(uuid, integer, text) TO aivoya_app;

RESET ROLE;
