SET ROLE aivoya_auth_definer;

DROP FUNCTION IF EXISTS app_private.agent_run_summary(uuid);

CREATE FUNCTION app_private.agent_run_summary(p_tenant_id uuid)
RETURNS TABLE(
  "statusCounts" jsonb,
  "completedLast24Hours" bigint,
  "lastUpdatedAt" timestamptz,
  today jsonb,
  "byKind" jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
  WITH tenant_context AS (
    SELECT COALESCE((
      SELECT timezone
      FROM public.tenants
      WHERE id = p_tenant_id
    ), 'UTC') AS tenant_timezone
  ),
  local_day AS (
    SELECT
      date_trunc('day', timezone(tenant_timezone, CURRENT_TIMESTAMP))
        AT TIME ZONE tenant_timezone AS starts_at,
      (date_trunc('day', timezone(tenant_timezone, CURRENT_TIMESTAMP)) + INTERVAL '1 day')
        AT TIME ZONE tenant_timezone AS ends_at
    FROM tenant_context
  ),
  scoped AS (
    SELECT
      run.agent_id,
      run.status,
      run.finished_at,
      run.updated_at,
      run.started_at,
      day.starts_at,
      day.ends_at
    FROM public.agent_runs AS run
    CROSS JOIN local_day AS day
    WHERE run.tenant_id = p_tenant_id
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
      ) AS failed_last_24_hours,
      COUNT(*) FILTER (WHERE started_at >= starts_at AND started_at < ends_at) AS today_execution_count,
      (
        COUNT(*) FILTER (
          WHERE started_at >= starts_at AND started_at < ends_at AND status = 'SUCCEEDED'
        )::numeric
        / NULLIF(COUNT(*) FILTER (
          WHERE started_at >= starts_at AND started_at < ends_at AND status <> 'RUNNING'
        ), 0)
      )::double precision AS today_success_rate,
      AVG(EXTRACT(EPOCH FROM (finished_at - started_at)) * 1000) FILTER (
        WHERE started_at >= starts_at AND started_at < ends_at AND finished_at IS NOT NULL
      ) AS today_average_duration_ms
    FROM scoped
    GROUP BY agent_id
  ),
  today_metrics AS (
    SELECT
      COUNT(*) FILTER (WHERE started_at >= starts_at AND started_at < ends_at) AS execution_count,
      (
        COUNT(*) FILTER (
          WHERE started_at >= starts_at AND started_at < ends_at AND status = 'SUCCEEDED'
        )::numeric
        / NULLIF(COUNT(*) FILTER (
          WHERE started_at >= starts_at AND started_at < ends_at AND status <> 'RUNNING'
        ), 0)
      )::double precision AS success_rate,
      AVG(EXTRACT(EPOCH FROM (finished_at - started_at)) * 1000) FILTER (
        WHERE started_at >= starts_at AND started_at < ends_at AND finished_at IS NOT NULL
      ) AS average_duration_ms
    FROM scoped
  ),
  -- 整体计数单独成一个 CTE。放在最后的 SELECT 里会让同一层既做聚合、又裸引用
  -- today_metrics 的列，Postgres 直接拒绝（42803）。
  overall AS (
    SELECT
      jsonb_build_object(
        'RUNNING', COUNT(*) FILTER (WHERE status = 'RUNNING'),
        'SUCCEEDED', COUNT(*) FILTER (WHERE status = 'SUCCEEDED'),
        'FAILED', COUNT(*) FILTER (WHERE status = 'FAILED'),
        'CANCELLED', COUNT(*) FILTER (WHERE status = 'CANCELLED'),
        'BLOCKED', COUNT(*) FILTER (WHERE status = 'BLOCKED'),
        'ABORTED', COUNT(*) FILTER (WHERE status = 'ABORTED')
      ) AS status_counts,
      COUNT(*) FILTER (
        WHERE status = 'SUCCEEDED'
          AND finished_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
      ) AS completed_last_24_hours,
      MAX(updated_at) AS last_updated_at
    FROM scoped
  )
  -- overall 与 today_metrics 都是无 GROUP BY 的聚合，各自恒定返回一行，
  -- 即使该租户一条 run 都没有。所以这个 CROSS JOIN 永远是一行——
  -- 原来的 FROM scoped 在空租户下整个连接为空，今日指标会退化成 NULL。
  SELECT
    overall.status_counts AS "statusCounts",
    overall.completed_last_24_hours AS "completedLast24Hours",
    overall.last_updated_at AS "lastUpdatedAt",
    jsonb_build_object(
      'executionCount', today_metrics.execution_count,
      'successRate', today_metrics.success_rate,
      'averageDurationMs', today_metrics.average_duration_ms
    ) AS today,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'kind', kind,
        'running', running,
        'succeededLast24Hours', succeeded_last_24_hours,
        'failedLast24Hours', failed_last_24_hours,
        'todayExecutionCount', today_execution_count,
        'todaySuccessRate', today_success_rate,
        'todayAverageDurationMs', today_average_duration_ms
      ) ORDER BY kind)
      FROM kind_counts
    ), '[]'::jsonb) AS "byKind"
  FROM overall
  CROSS JOIN today_metrics
$$;

REVOKE ALL ON FUNCTION app_private.agent_run_summary(uuid) FROM PUBLIC, aivoya_worker;
GRANT EXECUTE ON FUNCTION app_private.agent_run_summary(uuid) TO aivoya_app;

RESET ROLE;
