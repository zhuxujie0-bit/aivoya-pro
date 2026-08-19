SET ROLE aivoya_owner;

CREATE TABLE agent_runs_legacy (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  actor_id UUID NOT NULL,
  agent_id VARCHAR(32) NOT NULL,
  contract_version VARCHAR(128) NOT NULL,
  schema_version VARCHAR(128) NOT NULL,
  idempotency_scope VARCHAR(192) NOT NULL,
  idempotency_key_hash VARCHAR(64) NOT NULL,
  request_hash VARCHAR(64) NOT NULL,
  input_fingerprint VARCHAR(64) NOT NULL,
  safe_input_snapshot JSONB NOT NULL,
  product_profile_version VARCHAR(128) NOT NULL,
  product_profile_fingerprint VARCHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'running',
  as_of TIMESTAMPTZ(6) NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  correlation_id UUID,
  background_job_id UUID NOT NULL,
  safe_error JSONB,
  received_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMPTZ(6),
  CONSTRAINT agent_runs_legacy_pkey PRIMARY KEY (id),
  CONSTRAINT agent_runs_legacy_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT agent_runs_legacy_idempotency_unique UNIQUE (tenant_id, idempotency_scope, idempotency_key_hash),
  CONSTRAINT agent_runs_legacy_background_job_unique UNIQUE (tenant_id, background_job_id),
  CONSTRAINT agent_runs_legacy_agent_id_check CHECK (agent_id IN ('xiwei', 'guanlan', 'lieying', 'zhiyin', 'zhibi', 'shouheng', 'feishu', 'fupan')),
  CONSTRAINT agent_runs_legacy_status_check CHECK (status IN ('running', 'completed', 'needs_review', 'stopped', 'failed')),
  CONSTRAINT agent_runs_legacy_completed_at_check CHECK (
    (status = 'running' AND completed_at IS NULL)
    OR (status <> 'running' AND completed_at IS NOT NULL)
  ),
  CONSTRAINT agent_runs_legacy_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT agent_runs_legacy_actor_fkey FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT agent_runs_legacy_background_job_fkey FOREIGN KEY (tenant_id, background_job_id) REFERENCES background_jobs(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX agent_runs_legacy_tenant_status_idx ON agent_runs_legacy(tenant_id, status);

CREATE TABLE agent_skill_runs (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  agent_run_id UUID NOT NULL,
  parent_skill_run_id UUID,
  skill_id VARCHAR(96) NOT NULL,
  skill_version VARCHAR(128) NOT NULL,
  input_fingerprint VARCHAR(64) NOT NULL,
  safe_input_snapshot JSONB NOT NULL,
  attempt INTEGER NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'running',
  primary_artifact_id UUID,
  duration_ms INTEGER,
  tool_calls INTEGER,
  model_version VARCHAR(128),
  prompt_version VARCHAR(128),
  next_handoffs JSONB NOT NULL DEFAULT '[]'::jsonb,
  safe_error JSONB,
  started_at TIMESTAMPTZ(6) NOT NULL,
  completed_at TIMESTAMPTZ(6),
  CONSTRAINT agent_skill_runs_pkey PRIMARY KEY (id),
  CONSTRAINT agent_skill_runs_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT agent_skill_runs_run_id_key UNIQUE (tenant_id, agent_run_id, id),
  CONSTRAINT agent_skill_runs_attempt_unique UNIQUE (tenant_id, agent_run_id, skill_id, attempt),
  CONSTRAINT agent_skill_runs_primary_artifact_key UNIQUE (tenant_id, agent_run_id, id, primary_artifact_id),
  CONSTRAINT agent_skill_runs_skill_id_check CHECK (skill_id IN (
    'xiwei/extract-product-evidence', 'xiwei/build-product-profile', 'xiwei/refresh-product-profile',
    'guanlan/research-target-market', 'guanlan/design-buyer-search', 'guanlan/monitor-market-signals',
    'lieying/discover-buyers', 'lieying/verify-company-identity', 'lieying/enrich-buyer-contacts',
    'zhiyin/score-buyer-opportunity', 'zhiyin/qualify-buyer', 'zhiyin/form-value-hypothesis',
    'zhibi/draft-outreach-message', 'zhibi/draft-inbox-reply', 'zhibi/revise-content',
    'shouheng/validate-claims', 'shouheng/preflight-action', 'shouheng/open-review-gate',
    'feishu/schedule-approved-outreach', 'feishu/execute-channel-send', 'feishu/monitor-channel-risk',
    'fupan/classify-outcome', 'fupan/attribute-outcomes', 'fupan/propose-recalibration'
  )),
  CONSTRAINT agent_skill_runs_status_check CHECK (status IN ('running', 'completed', 'needs_review', 'stopped', 'failed')),
  CONSTRAINT agent_skill_runs_attempt_check CHECK (attempt >= 1),
  CONSTRAINT agent_skill_runs_no_self_parent_check CHECK (parent_skill_run_id IS NULL OR parent_skill_run_id <> id),
  CONSTRAINT agent_skill_runs_completed_at_check CHECK (
    (status = 'running' AND completed_at IS NULL)
    OR (status <> 'running' AND completed_at IS NOT NULL)
  ),
  CONSTRAINT agent_skill_runs_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT agent_skill_runs_run_fkey FOREIGN KEY (tenant_id, agent_run_id) REFERENCES agent_runs_legacy(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT agent_skill_runs_parent_fkey FOREIGN KEY (tenant_id, agent_run_id, parent_skill_run_id) REFERENCES agent_skill_runs(tenant_id, agent_run_id, id) ON DELETE RESTRICT
);
CREATE INDEX agent_skill_runs_run_status_idx ON agent_skill_runs(tenant_id, agent_run_id, status);
-- Concurrency-safe guard: at most one running attempt per (tenant, run, skill).
CREATE UNIQUE INDEX agent_skill_runs_one_running_attempt_key
  ON agent_skill_runs(tenant_id, agent_run_id, skill_id) WHERE status = 'running';

CREATE TABLE agent_artifacts (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  agent_run_id UUID NOT NULL,
  agent_skill_run_id UUID,
  parent_artifact_id UUID,
  artifact_key VARCHAR(160) NOT NULL,
  artifact_type VARCHAR(96) NOT NULL,
  artifact_version VARCHAR(128) NOT NULL,
  schema_version VARCHAR(128) NOT NULL,
  content_fingerprint VARCHAR(64) NOT NULL,
  native_fingerprint VARCHAR(128),
  status VARCHAR(32) NOT NULL,
  canonical_json JSONB NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_artifacts_pkey PRIMARY KEY (id),
  CONSTRAINT agent_artifacts_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT agent_artifacts_key_version_unique UNIQUE (tenant_id, agent_run_id, artifact_key, artifact_version),
  CONSTRAINT agent_artifacts_skill_id_key UNIQUE (tenant_id, agent_run_id, agent_skill_run_id, id),
  CONSTRAINT agent_artifacts_no_self_parent_check CHECK (parent_artifact_id IS NULL OR parent_artifact_id <> id),
  CONSTRAINT agent_artifacts_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT agent_artifacts_run_fkey FOREIGN KEY (tenant_id, agent_run_id) REFERENCES agent_runs_legacy(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT agent_artifacts_skill_fkey FOREIGN KEY (tenant_id, agent_run_id, agent_skill_run_id) REFERENCES agent_skill_runs(tenant_id, agent_run_id, id) ON DELETE RESTRICT,
  CONSTRAINT agent_artifacts_parent_fkey FOREIGN KEY (tenant_id, parent_artifact_id) REFERENCES agent_artifacts(tenant_id, id) ON DELETE RESTRICT
);

-- The primary result artifact must exist and belong to the same tenant, the same
-- agent run, and exactly this skill run. The artifact row is always appended
-- before the skill run turns terminal inside finishSkillRun, so an immediate
-- composite foreign key preserves the single-transaction atomic write.
ALTER TABLE agent_skill_runs
  ADD CONSTRAINT agent_skill_runs_primary_artifact_fkey
  FOREIGN KEY (tenant_id, agent_run_id, id, primary_artifact_id)
  REFERENCES agent_artifacts(tenant_id, agent_run_id, agent_skill_run_id, id) ON DELETE RESTRICT;

CREATE TABLE agent_artifact_evidence (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  artifact_id UUID NOT NULL,
  evidence_id VARCHAR(256) NOT NULL,
  reference_kind VARCHAR(32) NOT NULL,
  source_type VARCHAR(32) NOT NULL,
  source_id VARCHAR(256) NOT NULL,
  claim VARCHAR(10000) NOT NULL,
  captured_at TIMESTAMPTZ(6) NOT NULL,
  observed_at TIMESTAMPTZ(6),
  expires_at TIMESTAMPTZ(6),
  confidence DOUBLE PRECISION NOT NULL,
  critical BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT agent_artifact_evidence_pkey PRIMARY KEY (id),
  CONSTRAINT agent_artifact_evidence_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT agent_artifact_evidence_evidence_id_key UNIQUE (tenant_id, artifact_id, evidence_id),
  CONSTRAINT agent_artifact_evidence_reference_kind_check CHECK (reference_kind IN ('knowledge_evidence', 'canonical_external', 'legacy_scoped', 'interaction_event', 'human_review')),
  CONSTRAINT agent_artifact_evidence_source_type_check CHECK (source_type IN ('trade', 'public_business', 'public_web', 'contact_provider', 'email_verifier', 'tenant_document', 'human', 'interaction_event')),
  CONSTRAINT agent_artifact_evidence_confidence_check CHECK (confidence >= 0 AND confidence <= 1),
  CONSTRAINT agent_artifact_evidence_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT agent_artifact_evidence_artifact_fkey FOREIGN KEY (tenant_id, artifact_id) REFERENCES agent_artifacts(tenant_id, id) ON DELETE RESTRICT
);

-- Trusted provenance and claim resolution must evaluate rows before any tenant
-- GUC exists, so these two functions belong to the BYPASSRLS auth definer role.
GRANT SELECT ON background_jobs, job_attempts TO aivoya_auth_definer;

CREATE OR REPLACE FUNCTION app_private.agent_runs_enforce_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status <> 'running' THEN
    RAISE EXCEPTION 'agent_runs_insert_running_only'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_runs_insert_running_only';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.agent_runs_enforce_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  skill_count BIGINT;
  running_count BIGINT;
  computed_status VARCHAR(16);
BEGIN
  IF OLD.status <> 'running' THEN
    RAISE EXCEPTION 'agent_runs_terminal_immutable'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_runs_terminal_immutable';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
    OR NEW.request_id IS DISTINCT FROM OLD.request_id
    OR NEW.correlation_id IS DISTINCT FROM OLD.correlation_id
    OR NEW.background_job_id IS DISTINCT FROM OLD.background_job_id
  THEN
    RAISE EXCEPTION 'agent_runs_provenance_immutable'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_runs_provenance_immutable';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT COUNT(*), COUNT(*) FILTER (WHERE latest.status = 'running'),
      CASE
        WHEN BOOL_OR(latest.status = 'failed') THEN 'failed'
        WHEN BOOL_OR(latest.status = 'needs_review') THEN 'needs_review'
        WHEN BOOL_OR(latest.status = 'stopped') THEN 'stopped'
        ELSE 'completed'
      END
    INTO skill_count, running_count, computed_status
    FROM (
      SELECT DISTINCT ON (skill.skill_id) skill.skill_id, skill.status
      FROM public.agent_skill_runs AS skill
      WHERE skill.tenant_id = NEW.tenant_id AND skill.agent_run_id = NEW.id
      ORDER BY skill.skill_id, skill.attempt DESC
    ) AS latest;
    IF skill_count = 0 OR running_count > 0 THEN
      RAISE EXCEPTION 'agent_runs_finish_requires_terminal_skills'
        USING ERRCODE = '23514', CONSTRAINT = 'agent_runs_finish_requires_terminal_skills';
    END IF;
    IF NEW.status <> computed_status THEN
      RAISE EXCEPTION 'agent_runs_finish_status_mismatch'
        USING ERRCODE = '23514', CONSTRAINT = 'agent_runs_finish_status_mismatch';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.agent_skill_runs_enforce_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  run_agent_id VARCHAR(32);
  run_status VARCHAR(16);
  max_attempt INTEGER;
BEGIN
  IF NEW.status <> 'running' THEN
    RAISE EXCEPTION 'agent_skill_runs_insert_running_only'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_insert_running_only';
  END IF;
  -- Lock the parent run row so a concurrent run finish either blocks until this
  -- insert commits (and then sees the new running skill) or commits first (and
  -- this insert then sees the terminal run). This serializes the
  -- "run terminal but skill inserted / still running" race on one row lock.
  SELECT agent_run.agent_id, agent_run.status INTO run_agent_id, run_status
  FROM public.agent_runs_legacy AS agent_run
  WHERE agent_run.tenant_id = NEW.tenant_id AND agent_run.id = NEW.agent_run_id
  FOR UPDATE;
  IF run_status IS DISTINCT FROM 'running' THEN
    RAISE EXCEPTION 'agent_skill_runs_run_already_terminal'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_run_already_terminal';
  END IF;
  IF run_agent_id IS NOT NULL AND NEW.skill_id NOT LIKE run_agent_id || '/%' THEN
    RAISE EXCEPTION 'agent_skill_runs_agent_ownership'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_agent_ownership';
  END IF;
  SELECT COALESCE(MAX(skill.attempt), 0) INTO max_attempt
  FROM public.agent_skill_runs AS skill
  WHERE skill.tenant_id = NEW.tenant_id
    AND skill.agent_run_id = NEW.agent_run_id
    AND skill.skill_id = NEW.skill_id;
  IF NEW.attempt <> max_attempt + 1 THEN
    RAISE EXCEPTION 'agent_skill_runs_attempt_sequence'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_attempt_sequence';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.agent_skill_runs_enforce_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  receipt public.agent_artifacts%ROWTYPE;
  ref_count INTEGER;
BEGIN
  IF OLD.status <> 'running' THEN
    RAISE EXCEPTION 'agent_skill_runs_terminal_immutable'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_terminal_immutable';
  END IF;
  IF NEW.parent_skill_run_id IS DISTINCT FROM OLD.parent_skill_run_id THEN
    RAISE EXCEPTION 'agent_skill_runs_parent_immutable'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_parent_immutable';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.primary_artifact_id IS NULL THEN
      RAISE EXCEPTION 'agent_skill_runs_terminal_requires_primary_receipt'
        USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_terminal_requires_primary_receipt';
    END IF;
    SELECT * INTO receipt
    FROM public.agent_artifacts AS artifact
    WHERE artifact.tenant_id = NEW.tenant_id
      AND artifact.agent_run_id = NEW.agent_run_id
      AND artifact.agent_skill_run_id = NEW.id
      AND artifact.id = NEW.primary_artifact_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'agent_skill_runs_primary_receipt_linkage'
        USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_primary_receipt_linkage';
    END IF;
    IF receipt.canonical_json->>'status' IS DISTINCT FROM NEW.status
      OR receipt.canonical_json->>'skillId' IS DISTINCT FROM NEW.skill_id
      OR jsonb_typeof(receipt.canonical_json->'data') IS DISTINCT FROM 'object'
      OR jsonb_typeof(receipt.canonical_json->'evidenceRefs') IS DISTINCT FROM 'array'
      OR jsonb_typeof(receipt.canonical_json->'telemetry') IS DISTINCT FROM 'object'
    THEN
      RAISE EXCEPTION 'agent_skill_runs_primary_receipt_incomplete'
        USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_primary_receipt_incomplete';
    END IF;
    IF NEW.status = 'failed' AND (
      jsonb_typeof(receipt.canonical_json->'error') IS DISTINCT FROM 'object'
      OR jsonb_typeof(receipt.canonical_json->'error'->'code') IS DISTINCT FROM 'string'
      OR jsonb_typeof(receipt.canonical_json->'error'->'message') IS DISTINCT FROM 'string'
      OR jsonb_typeof(receipt.canonical_json->'error'->'retryable') IS DISTINCT FROM 'boolean'
    ) THEN
      RAISE EXCEPTION 'agent_skill_runs_terminal_requires_safe_error'
        USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_terminal_requires_safe_error';
    END IF;
    ref_count := jsonb_array_length(receipt.canonical_json->'evidenceRefs');
    IF NEW.status IN ('completed', 'needs_review') AND ref_count = 0 THEN
      RAISE EXCEPTION 'agent_skill_runs_terminal_requires_evidence'
        USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_terminal_requires_evidence';
    END IF;
    IF ref_count > 0 THEN
      IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(receipt.canonical_json->'evidenceRefs') AS ref(value)
        WHERE jsonb_typeof(ref.value->'id') IS DISTINCT FROM 'string'
      ) THEN
        RAISE EXCEPTION 'agent_skill_runs_primary_receipt_incomplete'
          USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_primary_receipt_incomplete';
      END IF;
      IF (
        SELECT COUNT(DISTINCT ref.value->>'id')
        FROM jsonb_array_elements(receipt.canonical_json->'evidenceRefs') AS ref(value)
      ) <> ref_count THEN
        RAISE EXCEPTION 'agent_skill_runs_receipt_duplicate_evidence'
          USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_receipt_duplicate_evidence';
      END IF;
    END IF;
    IF EXISTS (
      (
        SELECT ref.value->>'id' AS evidence_id
        FROM jsonb_array_elements(receipt.canonical_json->'evidenceRefs') AS ref(value)
        EXCEPT
        SELECT evidence.evidence_id
        FROM public.agent_artifact_evidence AS evidence
        WHERE evidence.tenant_id = NEW.tenant_id AND evidence.artifact_id = NEW.primary_artifact_id
      )
      UNION ALL
      (
        SELECT evidence.evidence_id
        FROM public.agent_artifact_evidence AS evidence
        WHERE evidence.tenant_id = NEW.tenant_id AND evidence.artifact_id = NEW.primary_artifact_id
        EXCEPT
        SELECT ref.value->>'id' AS evidence_id
        FROM jsonb_array_elements(receipt.canonical_json->'evidenceRefs') AS ref(value)
      )
    ) THEN
      RAISE EXCEPTION 'agent_skill_runs_receipt_evidence_mismatch'
        USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_runs_receipt_evidence_mismatch';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.reject_immutable_agent_artifact_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME
    USING ERRCODE = '23514', CONSTRAINT = TG_TABLE_NAME || '_append_only';
END;
$$;

RESET ROLE;
SET ROLE aivoya_auth_definer;

CREATE OR REPLACE FUNCTION app_private.agent_runs_enforce_provenance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships AS membership
    WHERE membership.tenant_id = NEW.tenant_id
      AND membership.user_id = NEW.actor_id
      AND membership.status::text = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'agent_runs_actor_membership'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_runs_actor_membership';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.background_jobs AS job
    WHERE job.tenant_id = NEW.tenant_id
      AND job.id = NEW.background_job_id
      AND job.requested_by_id = NEW.actor_id
      AND job.request_id = NEW.request_id
      AND job.correlation_id IS NOT DISTINCT FROM NEW.correlation_id
  ) THEN
    RAISE EXCEPTION 'agent_runs_job_binding'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_runs_job_binding';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.agent_job_execution_context(p_job_id UUID, p_generation INTEGER, p_attempt_number INTEGER)
RETURNS TABLE(tenant_id UUID, actor_id UUID, request_id VARCHAR(64), correlation_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT job.tenant_id, job.requested_by_id, job.request_id, job.correlation_id
  FROM public.background_jobs AS job
  WHERE job.id = p_job_id
    AND job.status::text = 'RUNNING'
    AND job.generation = p_generation
    AND job.attempt_count = p_attempt_number
    AND EXISTS (
      SELECT 1 FROM public.job_attempts AS attempt
      WHERE attempt.tenant_id = job.tenant_id
        AND attempt.background_job_id = job.id
        AND attempt.generation = p_generation
        AND attempt.attempt_number = p_attempt_number
        AND attempt.finished_at IS NULL
    )
$$;

REVOKE ALL ON FUNCTION app_private.agent_runs_enforce_provenance()
  FROM PUBLIC, aivoya_app, aivoya_worker;
REVOKE ALL ON FUNCTION app_private.agent_job_execution_context(UUID, INTEGER, INTEGER)
  FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT EXECUTE ON FUNCTION app_private.agent_job_execution_context(UUID, INTEGER, INTEGER)
  TO aivoya_worker;
-- The table owner needs EXECUTE only while it creates the trigger that invokes
-- this auth-definer-owned function. Revoke the temporary grant immediately
-- after trigger creation so it is not a runtime call path.
GRANT EXECUTE ON FUNCTION app_private.agent_runs_enforce_provenance()
  TO aivoya_owner;

RESET ROLE;
SET ROLE aivoya_owner;

CREATE TRIGGER agent_runs_legacy_provenance BEFORE INSERT ON agent_runs_legacy FOR EACH ROW EXECUTE FUNCTION app_private.agent_runs_enforce_provenance();
RESET ROLE;
SET ROLE aivoya_auth_definer;
REVOKE EXECUTE ON FUNCTION app_private.agent_runs_enforce_provenance()
  FROM aivoya_owner;
RESET ROLE;
SET ROLE aivoya_owner;
CREATE TRIGGER agent_runs_legacy_insert BEFORE INSERT ON agent_runs_legacy FOR EACH ROW EXECUTE FUNCTION app_private.agent_runs_enforce_insert();
CREATE TRIGGER agent_runs_legacy_transition BEFORE UPDATE ON agent_runs_legacy FOR EACH ROW EXECUTE FUNCTION app_private.agent_runs_enforce_transition();
CREATE TRIGGER agent_skill_runs_insert BEFORE INSERT ON agent_skill_runs FOR EACH ROW EXECUTE FUNCTION app_private.agent_skill_runs_enforce_insert();
CREATE TRIGGER agent_skill_runs_transition BEFORE UPDATE ON agent_skill_runs FOR EACH ROW EXECUTE FUNCTION app_private.agent_skill_runs_enforce_transition();
CREATE TRIGGER agent_artifacts_append_only BEFORE UPDATE OR DELETE ON agent_artifacts FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_agent_artifact_change();
CREATE TRIGGER agent_artifact_evidence_append_only BEFORE UPDATE OR DELETE ON agent_artifact_evidence FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_agent_artifact_change();

ALTER TABLE agent_runs_legacy ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_runs_legacy FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agent_runs_legacy
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());
ALTER TABLE agent_skill_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_skill_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agent_skill_runs
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());
ALTER TABLE agent_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_artifacts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agent_artifacts
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());
ALTER TABLE agent_artifact_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_artifact_evidence FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agent_artifact_evidence
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON agent_runs_legacy, agent_skill_runs, agent_artifacts, agent_artifact_evidence FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT SELECT, INSERT ON agent_runs_legacy TO aivoya_app;
GRANT SELECT ON agent_skill_runs, agent_artifacts, agent_artifact_evidence TO aivoya_app;
GRANT SELECT ON agent_runs_legacy TO aivoya_worker;
GRANT UPDATE (status, completed_at, safe_error) ON agent_runs_legacy TO aivoya_worker;
GRANT SELECT, INSERT ON agent_skill_runs TO aivoya_worker;
GRANT UPDATE (status, primary_artifact_id, duration_ms, tool_calls, model_version, prompt_version, next_handoffs, safe_error, completed_at) ON agent_skill_runs TO aivoya_worker;
GRANT SELECT, INSERT ON agent_artifacts, agent_artifact_evidence TO aivoya_worker;

REVOKE ALL ON FUNCTION app_private.agent_runs_enforce_insert()
  FROM PUBLIC, aivoya_app, aivoya_worker;
REVOKE ALL ON FUNCTION app_private.agent_runs_enforce_transition()
  FROM PUBLIC, aivoya_app, aivoya_worker;
REVOKE ALL ON FUNCTION app_private.agent_skill_runs_enforce_insert()
  FROM PUBLIC, aivoya_app, aivoya_worker;
REVOKE ALL ON FUNCTION app_private.agent_skill_runs_enforce_transition()
  FROM PUBLIC, aivoya_app, aivoya_worker;
REVOKE ALL ON FUNCTION app_private.reject_immutable_agent_artifact_change()
  FROM PUBLIC, aivoya_app, aivoya_worker;

RESET ROLE;
