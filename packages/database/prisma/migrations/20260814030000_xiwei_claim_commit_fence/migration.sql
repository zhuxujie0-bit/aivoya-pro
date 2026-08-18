-- Xiwei commit-time claim fence.
--
-- The worker role intentionally has no UPDATE privilege on background_jobs or
-- job_attempts.  This narrow owner-owned SECURITY DEFINER function locks the
-- exact job and unfinished attempt, validates the complete claim identity,
-- and returns trusted provenance while the caller's transaction retains both
-- row locks through its domain/artifact/terminal writes and COMMIT.

SET ROLE aivoya_owner;

CREATE OR REPLACE FUNCTION app_private.agent_job_execution_fence(
  p_job_id UUID,
  p_generation INTEGER,
  p_attempt_number INTEGER
)
RETURNS TABLE(tenant_id UUID, actor_id UUID, request_id VARCHAR(64), correlation_id UUID)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  locked_job public.background_jobs%ROWTYPE;
  locked_attempt public.job_attempts%ROWTYPE;
BEGIN
  -- Lock the job first.  Reclaim/generation/attempt updates therefore cannot
  -- pass this fence once the worker reaches the commit boundary.
  SELECT job.*
    INTO locked_job
    FROM public.background_jobs AS job
   WHERE job.id = p_job_id
   FOR UPDATE;

  IF NOT FOUND
    OR locked_job.status::text <> 'RUNNING'
    OR locked_job.generation <> p_generation
    OR locked_job.attempt_count <> p_attempt_number
  THEN
    RETURN;
  END IF;

  -- Lock the exact unfinished attempt under the already locked job.  A
  -- reclaimed/finished attempt yields no trusted context and the transaction
  -- caller maps the empty result to its normal claim mismatch error.
  SELECT attempt.*
    INTO locked_attempt
    FROM public.job_attempts AS attempt
   WHERE attempt.tenant_id = locked_job.tenant_id
     AND attempt.background_job_id = locked_job.id
     AND attempt.generation = p_generation
     AND attempt.attempt_number = p_attempt_number
     AND attempt.finished_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  RETURN QUERY SELECT
    locked_job.tenant_id,
    locked_job.requested_by_id,
    locked_job.request_id,
    locked_job.correlation_id;
END;
$$;

REVOKE ALL ON FUNCTION app_private.agent_job_execution_fence(UUID, INTEGER, INTEGER)
  FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT EXECUTE ON FUNCTION app_private.agent_job_execution_fence(UUID, INTEGER, INTEGER)
  TO aivoya_worker;

RESET ROLE;
