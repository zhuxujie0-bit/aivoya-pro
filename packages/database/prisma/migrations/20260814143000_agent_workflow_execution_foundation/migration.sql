SET ROLE aivoya_owner;

CREATE TABLE agent_workflow_executions (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  agent_id VARCHAR(120) NOT NULL,
  actor_id UUID NOT NULL,
  idempotency_scope VARCHAR(192) NOT NULL,
  idempotency_key_hash CHAR(64) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  input_fingerprint CHAR(64) NOT NULL,
  safe_input_snapshot JSONB NOT NULL,
  contract_version VARCHAR(128) NOT NULL,
  schema_version VARCHAR(128) NOT NULL,
  product_profile_version VARCHAR(128) NOT NULL,
  product_profile_fingerprint CHAR(64) NOT NULL,
  as_of TIMESTAMPTZ(6) NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  correlation_id UUID,
  background_job_id UUID NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'running',
  safe_error JSONB,
  received_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMPTZ(6),
  CONSTRAINT agent_workflow_executions_pkey PRIMARY KEY (id),
  CONSTRAINT agent_workflow_executions_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT agent_workflow_executions_idempotency_key
    UNIQUE (tenant_id, agent_id, idempotency_scope, idempotency_key_hash),
  CONSTRAINT agent_workflow_executions_background_job_key UNIQUE (tenant_id, background_job_id),
  CONSTRAINT agent_workflow_executions_hashes_check CHECK (
    idempotency_key_hash ~ '^[0-9a-f]{64}$'
    AND request_hash ~ '^[0-9a-f]{64}$'
    AND input_fingerprint ~ '^[0-9a-f]{64}$'
    AND product_profile_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT agent_workflow_executions_status_check CHECK (
    status IN ('running', 'completed', 'needs_review', 'stopped', 'failed')
  ),
  CONSTRAINT agent_workflow_executions_terminal_shape_check CHECK (
    (status = 'running' AND completed_at IS NULL)
    OR (status <> 'running' AND completed_at IS NOT NULL)
  ),
  CONSTRAINT agent_workflow_executions_safe_snapshot_check CHECK (
    jsonb_typeof(safe_input_snapshot) IN ('object', 'array')
    AND pg_column_size(safe_input_snapshot) <= 1048576
  ),
  CONSTRAINT agent_workflow_executions_tenant_fkey FOREIGN KEY (tenant_id)
    REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_workflow_executions_actor_fkey FOREIGN KEY (actor_id)
    REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_workflow_executions_background_job_fkey FOREIGN KEY (tenant_id, background_job_id)
    REFERENCES background_jobs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX agent_workflow_executions_status_idx
  ON agent_workflow_executions(tenant_id, agent_id, status, received_at);

CREATE TABLE agent_workflow_run_attempts (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  workflow_execution_id UUID NOT NULL,
  agent_run_id UUID NOT NULL,
  agent_id VARCHAR(120) NOT NULL,
  background_job_id UUID NOT NULL,
  job_generation INTEGER NOT NULL,
  job_attempt_number INTEGER NOT NULL,
  started_at TIMESTAMPTZ(6) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_workflow_run_attempts_pkey PRIMARY KEY (id),
  CONSTRAINT agent_workflow_run_attempts_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT agent_workflow_run_attempts_execution_id_key
    UNIQUE (tenant_id, workflow_execution_id, id),
  CONSTRAINT agent_workflow_run_attempts_agent_run_key UNIQUE (tenant_id, agent_run_id),
  CONSTRAINT agent_workflow_run_attempts_job_key
    UNIQUE (tenant_id, workflow_execution_id, background_job_id, job_generation, job_attempt_number),
  CONSTRAINT agent_workflow_run_attempts_job_shape_check CHECK (
    job_generation >= 0 AND job_attempt_number >= 1
  ),
  CONSTRAINT agent_workflow_run_attempts_tenant_fkey FOREIGN KEY (tenant_id)
    REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_workflow_run_attempts_execution_fkey FOREIGN KEY (tenant_id, workflow_execution_id)
    REFERENCES agent_workflow_executions(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_workflow_run_attempts_agent_run_fkey FOREIGN KEY (tenant_id, agent_run_id)
    REFERENCES agent_runs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX agent_workflow_run_attempts_execution_idx
  ON agent_workflow_run_attempts(tenant_id, workflow_execution_id, started_at);

CREATE TABLE agent_skill_executions (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  workflow_execution_id UUID NOT NULL,
  workflow_run_attempt_id UUID NOT NULL,
  parent_skill_execution_id UUID,
  skill_id VARCHAR(160) NOT NULL,
  skill_version VARCHAR(128) NOT NULL,
  input_fingerprint CHAR(64) NOT NULL,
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
  CONSTRAINT agent_skill_executions_pkey PRIMARY KEY (id),
  CONSTRAINT agent_skill_executions_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT agent_skill_executions_execution_id_key UNIQUE (tenant_id, workflow_execution_id, id),
  CONSTRAINT agent_skill_executions_primary_artifact_key
    UNIQUE (tenant_id, workflow_execution_id, id, primary_artifact_id),
  CONSTRAINT agent_skill_executions_attempt_key
    UNIQUE (tenant_id, workflow_execution_id, skill_id, attempt),
  CONSTRAINT agent_skill_executions_input_hash_check CHECK (input_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT agent_skill_executions_attempt_check CHECK (attempt >= 1),
  CONSTRAINT agent_skill_executions_no_self_parent_check CHECK (
    parent_skill_execution_id IS NULL OR parent_skill_execution_id <> id
  ),
  CONSTRAINT agent_skill_executions_status_check CHECK (
    status IN ('running', 'completed', 'needs_review', 'stopped', 'failed')
  ),
  CONSTRAINT agent_skill_executions_terminal_shape_check CHECK (
    (status = 'running' AND completed_at IS NULL AND primary_artifact_id IS NULL)
    OR (status <> 'running' AND completed_at IS NOT NULL AND primary_artifact_id IS NOT NULL)
  ),
  CONSTRAINT agent_skill_executions_telemetry_check CHECK (
    (duration_ms IS NULL OR duration_ms >= 0) AND (tool_calls IS NULL OR tool_calls >= 0)
  ),
  CONSTRAINT agent_skill_executions_json_check CHECK (
    jsonb_typeof(safe_input_snapshot) IN ('object', 'array')
    AND pg_column_size(safe_input_snapshot) <= 1048576
    AND jsonb_typeof(next_handoffs) = 'array'
  ),
  CONSTRAINT agent_skill_executions_tenant_fkey FOREIGN KEY (tenant_id)
    REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_skill_executions_execution_fkey FOREIGN KEY (tenant_id, workflow_execution_id)
    REFERENCES agent_workflow_executions(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_skill_executions_run_attempt_fkey
    FOREIGN KEY (tenant_id, workflow_execution_id, workflow_run_attempt_id)
    REFERENCES agent_workflow_run_attempts(tenant_id, workflow_execution_id, id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_skill_executions_parent_fkey
    FOREIGN KEY (tenant_id, workflow_execution_id, parent_skill_execution_id)
    REFERENCES agent_skill_executions(tenant_id, workflow_execution_id, id)
    ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX agent_skill_executions_status_idx
  ON agent_skill_executions(tenant_id, workflow_execution_id, status);
CREATE UNIQUE INDEX agent_skill_executions_one_running_key
  ON agent_skill_executions(tenant_id, workflow_execution_id, skill_id)
  WHERE status = 'running';

CREATE TABLE agent_execution_artifacts (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  workflow_execution_id UUID NOT NULL,
  workflow_run_attempt_id UUID NOT NULL,
  skill_execution_id UUID,
  parent_artifact_id UUID,
  artifact_key VARCHAR(160) NOT NULL,
  artifact_type VARCHAR(96) NOT NULL,
  artifact_version VARCHAR(128) NOT NULL,
  schema_version VARCHAR(128) NOT NULL,
  content_fingerprint CHAR(64) NOT NULL,
  native_fingerprint VARCHAR(128),
  status VARCHAR(32) NOT NULL,
  canonical_json JSONB NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_execution_artifacts_pkey PRIMARY KEY (id),
  CONSTRAINT agent_execution_artifacts_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT agent_execution_artifacts_execution_id_key UNIQUE (tenant_id, workflow_execution_id, id),
  CONSTRAINT agent_execution_artifacts_identity_key
    UNIQUE (tenant_id, workflow_execution_id, artifact_key, artifact_version),
  CONSTRAINT agent_execution_artifacts_skill_id_key
    UNIQUE (tenant_id, workflow_execution_id, skill_execution_id, id),
  CONSTRAINT agent_execution_artifacts_hash_check CHECK (content_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT agent_execution_artifacts_json_check CHECK (
    jsonb_typeof(canonical_json) IN ('object', 'array') AND pg_column_size(canonical_json) <= 1048576
  ),
  CONSTRAINT agent_execution_artifacts_no_self_parent_check CHECK (
    parent_artifact_id IS NULL OR parent_artifact_id <> id
  ),
  CONSTRAINT agent_execution_artifacts_tenant_fkey FOREIGN KEY (tenant_id)
    REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_execution_artifacts_execution_fkey FOREIGN KEY (tenant_id, workflow_execution_id)
    REFERENCES agent_workflow_executions(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_execution_artifacts_run_attempt_fkey
    FOREIGN KEY (tenant_id, workflow_execution_id, workflow_run_attempt_id)
    REFERENCES agent_workflow_run_attempts(tenant_id, workflow_execution_id, id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_execution_artifacts_skill_fkey
    FOREIGN KEY (tenant_id, workflow_execution_id, skill_execution_id)
    REFERENCES agent_skill_executions(tenant_id, workflow_execution_id, id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_execution_artifacts_parent_fkey
    FOREIGN KEY (tenant_id, workflow_execution_id, parent_artifact_id)
    REFERENCES agent_execution_artifacts(tenant_id, workflow_execution_id, id)
    ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX agent_execution_artifacts_execution_idx
  ON agent_execution_artifacts(tenant_id, workflow_execution_id, created_at);

ALTER TABLE agent_skill_executions
  ADD CONSTRAINT agent_skill_executions_primary_artifact_fkey
  FOREIGN KEY (tenant_id, workflow_execution_id, id, primary_artifact_id)
  REFERENCES agent_execution_artifacts(tenant_id, workflow_execution_id, skill_execution_id, id)
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE agent_execution_artifact_evidence (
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
  CONSTRAINT agent_execution_artifact_evidence_pkey PRIMARY KEY (id),
  CONSTRAINT agent_execution_artifact_evidence_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT agent_execution_artifact_evidence_identity_key UNIQUE (tenant_id, artifact_id, evidence_id),
  CONSTRAINT agent_execution_artifact_evidence_confidence_check CHECK (
    confidence >= 0 AND confidence <= 1
  ),
  CONSTRAINT agent_execution_artifact_evidence_tenant_fkey FOREIGN KEY (tenant_id)
    REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT agent_execution_artifact_evidence_artifact_fkey FOREIGN KEY (tenant_id, artifact_id)
    REFERENCES agent_execution_artifacts(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX agent_execution_artifact_evidence_artifact_idx
  ON agent_execution_artifact_evidence(tenant_id, artifact_id);

CREATE OR REPLACE FUNCTION app_private.agent_workflow_attempt_validate()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  execution_agent VARCHAR(120);
  execution_job UUID;
  owner_agent VARCHAR(120);
  owner_job UUID;
  owner_generation INTEGER;
  owner_attempt INTEGER;
  owner_status "AgentRunStatus";
BEGIN
  SELECT agent_id, background_job_id INTO execution_agent, execution_job
  FROM agent_workflow_executions
  WHERE tenant_id = NEW.tenant_id AND id = NEW.workflow_execution_id;
  SELECT agent_id, job_id, job_generation, job_attempt_number, status
  INTO owner_agent, owner_job, owner_generation, owner_attempt, owner_status
  FROM agent_runs
  WHERE tenant_id = NEW.tenant_id AND id = NEW.agent_run_id
  FOR UPDATE;
  IF execution_agent IS DISTINCT FROM NEW.agent_id
    OR execution_job IS DISTINCT FROM NEW.background_job_id
    OR owner_agent IS DISTINCT FROM NEW.agent_id
    OR owner_job IS DISTINCT FROM NEW.background_job_id
    OR owner_generation IS DISTINCT FROM NEW.job_generation
    OR owner_attempt IS DISTINCT FROM NEW.job_attempt_number
    OR owner_status IS DISTINCT FROM 'RUNNING'
  THEN
    RAISE EXCEPTION 'OWNER_RUN_ATTEMPT_MISMATCH'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_workflow_run_attempts_owner_binding';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM background_jobs job
    WHERE job.tenant_id = NEW.tenant_id AND job.id = NEW.background_job_id
      AND job.status = 'RUNNING' AND job.generation = NEW.job_generation
      AND job.attempt_count = NEW.job_attempt_number
  ) THEN
    RAISE EXCEPTION 'BACKGROUND_JOB_CLAIM_MISMATCH'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_workflow_run_attempts_job_claim';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.agent_workflow_execution_validate_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.status <> 'running'
    OR NEW.tenant_id IS DISTINCT FROM app_private.current_tenant_id()
    OR NEW.agent_id IS DISTINCT FROM app_private.current_agent_id()
    OR NEW.actor_id IS DISTINCT FROM app_private.current_actor_id()
    OR NEW.request_id IS DISTINCT FROM NULLIF(current_setting('app.request_id', true), '')
  THEN
    RAISE EXCEPTION 'WORKFLOW_INSERT_SCOPE_MISMATCH'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_workflow_executions_insert_scope';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM memberships membership
    WHERE membership.tenant_id = NEW.tenant_id
      AND membership.user_id = NEW.actor_id AND membership.status = 'ACTIVE'
  ) OR NOT EXISTS (
    SELECT 1 FROM background_jobs job
    WHERE job.tenant_id = NEW.tenant_id AND job.id = NEW.background_job_id
      AND job.requested_by_id = NEW.actor_id AND job.request_id = NEW.request_id
      AND job.correlation_id IS NOT DISTINCT FROM NEW.correlation_id
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVENANCE_MISMATCH'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_workflow_executions_provenance';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.agent_execution_child_validate()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  execution_status VARCHAR(16);
  owner_status "AgentRunStatus";
BEGIN
  SELECT execution.status, owner.status INTO execution_status, owner_status
  FROM agent_workflow_executions execution
  JOIN agent_workflow_run_attempts attempt
    ON attempt.tenant_id = execution.tenant_id AND attempt.workflow_execution_id = execution.id
  JOIN agent_runs owner
    ON owner.tenant_id = attempt.tenant_id AND owner.id = attempt.agent_run_id
  WHERE execution.tenant_id = NEW.tenant_id
    AND execution.id = NEW.workflow_execution_id
    AND attempt.id = NEW.workflow_run_attempt_id
  FOR UPDATE OF execution, owner;
  IF execution_status IS NULL THEN
    RAISE EXCEPTION 'EXECUTION_ATTEMPT_MISMATCH'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_execution_child_attempt_binding';
  END IF;
  IF execution_status <> 'running' THEN
    RAISE EXCEPTION 'WORKFLOW_TERMINAL'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_execution_child_workflow_terminal';
  END IF;
  IF owner_status <> 'RUNNING' THEN
    RAISE EXCEPTION 'OWNER_RUN_TERMINAL'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_execution_child_owner_terminal';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.agent_execution_evidence_validate()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  artifact_row agent_execution_artifacts%ROWTYPE;
BEGIN
  SELECT * INTO artifact_row FROM agent_execution_artifacts
  WHERE tenant_id = NEW.tenant_id AND id = NEW.artifact_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ARTIFACT_NOT_FOUND'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_execution_evidence_artifact_binding';
  END IF;
  PERFORM app_private.agent_execution_child_validate_row(
    artifact_row.tenant_id, artifact_row.workflow_execution_id, artifact_row.workflow_run_attempt_id
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.agent_execution_child_validate_row(
  p_tenant_id UUID, p_workflow_execution_id UUID, p_workflow_run_attempt_id UUID
) RETURNS VOID LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  execution_status VARCHAR(16);
  owner_status "AgentRunStatus";
BEGIN
  SELECT execution.status, owner.status INTO execution_status, owner_status
  FROM agent_workflow_executions execution
  JOIN agent_workflow_run_attempts attempt
    ON attempt.tenant_id = execution.tenant_id AND attempt.workflow_execution_id = execution.id
  JOIN agent_runs owner
    ON owner.tenant_id = attempt.tenant_id AND owner.id = attempt.agent_run_id
  WHERE execution.tenant_id = p_tenant_id AND execution.id = p_workflow_execution_id
    AND attempt.id = p_workflow_run_attempt_id
  FOR UPDATE OF execution, owner;
  IF execution_status IS NULL THEN
    RAISE EXCEPTION 'EXECUTION_ATTEMPT_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF execution_status <> 'running' THEN
    RAISE EXCEPTION 'WORKFLOW_TERMINAL' USING ERRCODE = '23514';
  END IF;
  IF owner_status <> 'RUNNING' THEN
    RAISE EXCEPTION 'OWNER_RUN_TERMINAL' USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.agent_skill_execution_transition()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  artifact_row agent_execution_artifacts%ROWTYPE;
  evidence_count BIGINT;
BEGIN
  IF OLD.status <> 'running' THEN
    RAISE EXCEPTION 'agent skill execution is terminal'
      USING ERRCODE = '55000', CONSTRAINT = 'agent_skill_executions_terminal_immutable';
  END IF;
  IF ROW(NEW.id, NEW.tenant_id, NEW.workflow_execution_id, NEW.workflow_run_attempt_id,
    NEW.parent_skill_execution_id, NEW.skill_id, NEW.skill_version, NEW.input_fingerprint,
    NEW.safe_input_snapshot, NEW.attempt, NEW.started_at)
    IS DISTINCT FROM
    ROW(OLD.id, OLD.tenant_id, OLD.workflow_execution_id, OLD.workflow_run_attempt_id,
    OLD.parent_skill_execution_id, OLD.skill_id, OLD.skill_version, OLD.input_fingerprint,
    OLD.safe_input_snapshot, OLD.attempt, OLD.started_at) THEN
    RAISE EXCEPTION 'agent skill execution lineage is immutable'
      USING ERRCODE = '55000', CONSTRAINT = 'agent_skill_executions_lineage_immutable';
  END IF;
  PERFORM app_private.agent_execution_child_validate_row(
    NEW.tenant_id, NEW.workflow_execution_id, NEW.workflow_run_attempt_id
  );
  SELECT * INTO artifact_row FROM agent_execution_artifacts
  WHERE tenant_id = NEW.tenant_id AND workflow_execution_id = NEW.workflow_execution_id
    AND skill_execution_id = NEW.id AND id = NEW.primary_artifact_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'primary execution Artifact is not bound to this Skill'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_executions_primary_artifact_binding';
  END IF;
  SELECT COUNT(*) INTO evidence_count FROM agent_execution_artifact_evidence
  WHERE tenant_id = NEW.tenant_id AND artifact_id = NEW.primary_artifact_id;
  IF artifact_row.canonical_json->>'status' IS DISTINCT FROM NEW.status
    OR (NEW.status IN ('completed', 'needs_review') AND evidence_count = 0) THEN
    RAISE EXCEPTION 'primary execution Artifact does not close the terminal Skill result'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_skill_executions_primary_artifact_closure';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.agent_workflow_execution_transition()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  computed_status VARCHAR(16);
  running_count BIGINT;
  skill_count BIGINT;
  owner_status "AgentRunStatus";
BEGIN
  IF OLD.status <> 'running' THEN
    RAISE EXCEPTION 'agent workflow execution is terminal'
      USING ERRCODE = '55000', CONSTRAINT = 'agent_workflow_executions_terminal_immutable';
  END IF;
  IF ROW(NEW.id, NEW.tenant_id, NEW.agent_id, NEW.actor_id, NEW.idempotency_scope,
    NEW.idempotency_key_hash, NEW.request_hash, NEW.input_fingerprint, NEW.safe_input_snapshot,
    NEW.contract_version, NEW.schema_version, NEW.product_profile_version,
    NEW.product_profile_fingerprint, NEW.as_of, NEW.request_id, NEW.correlation_id,
    NEW.background_job_id, NEW.received_at)
    IS DISTINCT FROM
    ROW(OLD.id, OLD.tenant_id, OLD.agent_id, OLD.actor_id, OLD.idempotency_scope,
    OLD.idempotency_key_hash, OLD.request_hash, OLD.input_fingerprint, OLD.safe_input_snapshot,
    OLD.contract_version, OLD.schema_version, OLD.product_profile_version,
    OLD.product_profile_fingerprint, OLD.as_of, OLD.request_id, OLD.correlation_id,
    OLD.background_job_id, OLD.received_at) THEN
    RAISE EXCEPTION 'agent workflow execution provenance is immutable'
      USING ERRCODE = '55000', CONSTRAINT = 'agent_workflow_executions_provenance_immutable';
  END IF;
  SELECT owner.status INTO owner_status
  FROM agent_workflow_run_attempts attempt
  JOIN agent_runs owner ON owner.tenant_id = attempt.tenant_id AND owner.id = attempt.agent_run_id
  WHERE attempt.tenant_id = NEW.tenant_id AND attempt.workflow_execution_id = NEW.id
  ORDER BY attempt.started_at DESC, attempt.id DESC LIMIT 1
  FOR UPDATE OF owner;
  IF owner_status IS DISTINCT FROM 'RUNNING' THEN
    RAISE EXCEPTION 'OWNER_RUN_TERMINAL'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_workflow_executions_owner_open';
  END IF;
  SELECT COUNT(*), COUNT(*) FILTER (WHERE latest.status = 'running'),
    CASE
      WHEN BOOL_OR(latest.status = 'failed') THEN 'failed'
      WHEN BOOL_OR(latest.status = 'needs_review') THEN 'needs_review'
      WHEN BOOL_OR(latest.status = 'stopped') THEN 'stopped'
      ELSE 'completed'
    END
  INTO skill_count, running_count, computed_status
  FROM (
    SELECT DISTINCT ON (skill_id) skill_id, status
    FROM agent_skill_executions
    WHERE tenant_id = NEW.tenant_id AND workflow_execution_id = NEW.id
    ORDER BY skill_id, attempt DESC
  ) latest;
  IF skill_count = 0 OR running_count > 0 OR NEW.status <> computed_status THEN
    RAISE EXCEPTION 'workflow status does not match terminal Skill aggregation'
      USING ERRCODE = '23514', CONSTRAINT = 'agent_workflow_executions_status_aggregation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER agent_workflow_run_attempts_validate
BEFORE INSERT ON agent_workflow_run_attempts FOR EACH ROW
EXECUTE FUNCTION app_private.agent_workflow_attempt_validate();
CREATE TRIGGER agent_workflow_executions_insert
BEFORE INSERT ON agent_workflow_executions FOR EACH ROW
EXECUTE FUNCTION app_private.agent_workflow_execution_validate_insert();
CREATE TRIGGER agent_workflow_run_attempts_append_only
BEFORE UPDATE OR DELETE ON agent_workflow_run_attempts FOR EACH ROW
EXECUTE FUNCTION app_private.reject_immutable_row_change();
CREATE TRIGGER agent_skill_executions_insert
BEFORE INSERT ON agent_skill_executions FOR EACH ROW
EXECUTE FUNCTION app_private.agent_execution_child_validate();
CREATE TRIGGER agent_skill_executions_transition
BEFORE UPDATE ON agent_skill_executions FOR EACH ROW
EXECUTE FUNCTION app_private.agent_skill_execution_transition();
CREATE TRIGGER agent_skill_executions_delete_rejected
BEFORE DELETE ON agent_skill_executions FOR EACH ROW
EXECUTE FUNCTION app_private.reject_immutable_row_change();
CREATE TRIGGER agent_execution_artifacts_insert
BEFORE INSERT ON agent_execution_artifacts FOR EACH ROW
EXECUTE FUNCTION app_private.agent_execution_child_validate();
CREATE TRIGGER agent_execution_artifacts_append_only
BEFORE UPDATE OR DELETE ON agent_execution_artifacts FOR EACH ROW
EXECUTE FUNCTION app_private.reject_immutable_row_change();
CREATE TRIGGER agent_execution_artifact_evidence_insert
BEFORE INSERT ON agent_execution_artifact_evidence FOR EACH ROW
EXECUTE FUNCTION app_private.agent_execution_evidence_validate();
CREATE TRIGGER agent_execution_artifact_evidence_append_only
BEFORE UPDATE OR DELETE ON agent_execution_artifact_evidence FOR EACH ROW
EXECUTE FUNCTION app_private.reject_immutable_row_change();
CREATE TRIGGER agent_workflow_executions_transition
BEFORE UPDATE ON agent_workflow_executions FOR EACH ROW
EXECUTE FUNCTION app_private.agent_workflow_execution_transition();
CREATE TRIGGER agent_workflow_executions_delete_rejected
BEFORE DELETE ON agent_workflow_executions FOR EACH ROW
EXECUTE FUNCTION app_private.reject_immutable_row_change();

ALTER TABLE agent_workflow_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_workflow_executions FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_workflow_executions_isolation ON agent_workflow_executions
  USING (tenant_id = app_private.current_tenant_id() AND agent_id = app_private.current_agent_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id() AND agent_id = app_private.current_agent_id());

ALTER TABLE agent_workflow_run_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_workflow_run_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_workflow_run_attempts_isolation ON agent_workflow_run_attempts
  USING (tenant_id = app_private.current_tenant_id() AND agent_id = app_private.current_agent_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id() AND agent_id = app_private.current_agent_id());

ALTER TABLE agent_skill_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_skill_executions FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_skill_executions_isolation ON agent_skill_executions
  USING (
    tenant_id = app_private.current_tenant_id()
    AND EXISTS (SELECT 1 FROM agent_workflow_executions execution
      WHERE execution.tenant_id = agent_skill_executions.tenant_id
        AND execution.id = agent_skill_executions.workflow_execution_id
        AND execution.agent_id = app_private.current_agent_id())
  )
  WITH CHECK (
    tenant_id = app_private.current_tenant_id()
    AND EXISTS (SELECT 1 FROM agent_workflow_executions execution
      WHERE execution.tenant_id = agent_skill_executions.tenant_id
        AND execution.id = agent_skill_executions.workflow_execution_id
        AND execution.agent_id = app_private.current_agent_id())
  );

ALTER TABLE agent_execution_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_execution_artifacts FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_execution_artifacts_isolation ON agent_execution_artifacts
  USING (
    tenant_id = app_private.current_tenant_id()
    AND EXISTS (SELECT 1 FROM agent_workflow_executions execution
      WHERE execution.tenant_id = agent_execution_artifacts.tenant_id
        AND execution.id = agent_execution_artifacts.workflow_execution_id
        AND execution.agent_id = app_private.current_agent_id())
  )
  WITH CHECK (
    tenant_id = app_private.current_tenant_id()
    AND EXISTS (SELECT 1 FROM agent_workflow_executions execution
      WHERE execution.tenant_id = agent_execution_artifacts.tenant_id
        AND execution.id = agent_execution_artifacts.workflow_execution_id
        AND execution.agent_id = app_private.current_agent_id())
  );

ALTER TABLE agent_execution_artifact_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_execution_artifact_evidence FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_execution_artifact_evidence_isolation ON agent_execution_artifact_evidence
  USING (
    tenant_id = app_private.current_tenant_id()
    AND EXISTS (SELECT 1 FROM agent_execution_artifacts artifact
      JOIN agent_workflow_executions execution
        ON execution.tenant_id = artifact.tenant_id
        AND execution.id = artifact.workflow_execution_id
      WHERE artifact.tenant_id = agent_execution_artifact_evidence.tenant_id
        AND artifact.id = agent_execution_artifact_evidence.artifact_id
        AND execution.agent_id = app_private.current_agent_id())
  )
  WITH CHECK (
    tenant_id = app_private.current_tenant_id()
    AND EXISTS (SELECT 1 FROM agent_execution_artifacts artifact
      JOIN agent_workflow_executions execution
        ON execution.tenant_id = artifact.tenant_id
        AND execution.id = artifact.workflow_execution_id
      WHERE artifact.tenant_id = agent_execution_artifact_evidence.tenant_id
        AND artifact.id = agent_execution_artifact_evidence.artifact_id
        AND execution.agent_id = app_private.current_agent_id())
  );

REVOKE ALL ON agent_workflow_executions, agent_workflow_run_attempts,
  agent_skill_executions, agent_execution_artifacts,
  agent_execution_artifact_evidence FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT SELECT ON agent_workflow_executions, agent_workflow_run_attempts,
  agent_skill_executions, agent_execution_artifacts,
  agent_execution_artifact_evidence TO aivoya_app;
GRANT SELECT, INSERT ON agent_workflow_executions, agent_workflow_run_attempts,
  agent_skill_executions, agent_execution_artifacts,
  agent_execution_artifact_evidence TO aivoya_worker;
GRANT UPDATE (status, safe_error, completed_at) ON agent_workflow_executions TO aivoya_worker;
GRANT UPDATE (status, primary_artifact_id, duration_ms, tool_calls, model_version,
  prompt_version, next_handoffs, safe_error, completed_at) ON agent_skill_executions TO aivoya_worker;

RESET ROLE;
