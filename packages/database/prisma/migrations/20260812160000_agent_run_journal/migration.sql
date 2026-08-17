SET ROLE aivoya_owner;

CREATE TYPE "AgentRunActorKind" AS ENUM ('LONG_LIVED', 'SUBAGENT');
CREATE TYPE "AgentRunStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'BLOCKED', 'ABORTED');
CREATE TYPE "AgentRunBusinessOutcome" AS ENUM ('SUCCESS', 'FAILURE', 'PARTIAL', 'UNKNOWN');
CREATE TYPE "AgentRunArchiveState" AS ENUM ('LIVE', 'ARCHIVED');
CREATE TYPE "AgentRunJournalKind" AS ENUM (
  'RUN_STARTED', 'INPUT_REFERENCED', 'CONTEXT_PREPARED', 'TOOL_CALL_STARTED',
  'TOOL_RESULT_REFERENCED', 'EVENT_LINKED', 'OUTPUT_REFERENCED',
  'OUTCOME_RECORDED', 'PHASE_COMPLETED', 'RUN_TERMINATED'
);

CREATE TABLE agent_runs (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  agent_id VARCHAR(120) NOT NULL,
  actor_kind "AgentRunActorKind" NOT NULL,
  run_key VARCHAR(255) NOT NULL,
  chain_id UUID NOT NULL,
  parent_run_id UUID,
  caused_by_run_id UUID,
  subagent_run_id VARCHAR(120),
  job_id UUID,
  job_generation INTEGER,
  job_attempt_number INTEGER,
  task_id VARCHAR(160),
  project_id VARCHAR(160),
  entity_type VARCHAR(80),
  entity_id VARCHAR(160),
  goal VARCHAR(4000) NOT NULL,
  status "AgentRunStatus" NOT NULL DEFAULT 'RUNNING',
  business_outcome "AgentRunBusinessOutcome",
  profile_version VARCHAR(80) NOT NULL,
  profile_digest CHAR(64) NOT NULL,
  tuning_version VARCHAR(80) NOT NULL,
  runtime_version VARCHAR(80) NOT NULL,
  safe_error_code VARCHAR(100),
  safe_error_message VARCHAR(1000),
  started_at TIMESTAMPTZ(6) NOT NULL,
  finished_at TIMESTAMPTZ(6),
  archive_state "AgentRunArchiveState" NOT NULL DEFAULT 'LIVE',
  archive_object_key TEXT,
  archive_sha256 CHAR(64),
  archive_bytes BIGINT,
  archived_at TIMESTAMPTZ(6),
  recovery_attempts INTEGER NOT NULL DEFAULT 0,
  recovery_available_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  recovery_lease_owner VARCHAR(160),
  recovery_lease_until TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_runs_pkey PRIMARY KEY (id),
  CONSTRAINT agent_runs_profile_digest_check CHECK (profile_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT agent_runs_goal_check CHECK (char_length(btrim(goal)) BETWEEN 1 AND 4000),
  CONSTRAINT agent_runs_job_shape_check CHECK (
    (job_id IS NULL AND job_generation IS NULL AND job_attempt_number IS NULL)
    OR (job_id IS NOT NULL AND job_generation >= 0 AND job_attempt_number >= 1)
  ),
  CONSTRAINT agent_runs_subagent_shape_check CHECK (
    (actor_kind = 'LONG_LIVED' AND subagent_run_id IS NULL)
    OR (actor_kind = 'SUBAGENT' AND parent_run_id IS NOT NULL AND subagent_run_id IS NOT NULL)
  ),
  CONSTRAINT agent_runs_terminal_shape_check CHECK (
    (status = 'RUNNING' AND finished_at IS NULL AND business_outcome IS NULL)
    OR (status <> 'RUNNING' AND finished_at IS NOT NULL AND business_outcome IS NOT NULL)
  ),
  CONSTRAINT agent_runs_archive_shape_check CHECK (
    (archive_state = 'LIVE' AND archive_object_key IS NULL AND archive_sha256 IS NULL
      AND archive_bytes IS NULL AND archived_at IS NULL)
    OR (archive_state = 'ARCHIVED' AND status <> 'RUNNING' AND archive_object_key IS NOT NULL
      AND archive_sha256 ~ '^[0-9a-f]{64}$' AND archive_bytes > 0 AND archived_at IS NOT NULL)
  )
);

CREATE TABLE agent_run_journal_entries (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  run_id UUID NOT NULL,
  sequence INTEGER NOT NULL,
  kind "AgentRunJournalKind" NOT NULL,
  phase_key VARCHAR(120),
  dedupe_key VARCHAR(255) NOT NULL,
  refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  safe_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload_hash CHAR(64) NOT NULL,
  occurred_at TIMESTAMPTZ(6) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_run_journal_entries_pkey PRIMARY KEY (id),
  CONSTRAINT agent_run_journal_sequence_check CHECK (sequence >= 1),
  CONSTRAINT agent_run_journal_hash_check CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT agent_run_journal_refs_check CHECK (jsonb_typeof(refs) = 'array'),
  CONSTRAINT agent_run_journal_payload_check CHECK (jsonb_typeof(safe_payload) = 'object')
);

CREATE UNIQUE INDEX agent_runs_tenant_id_id_key ON agent_runs(tenant_id, id);
CREATE UNIQUE INDEX agent_runs_identity_key ON agent_runs(tenant_id, agent_id, run_key);
CREATE INDEX agent_runs_status_idx ON agent_runs(tenant_id, agent_id, status, started_at DESC);
CREATE INDEX agent_runs_chain_idx ON agent_runs(tenant_id, chain_id, started_at);
CREATE INDEX agent_runs_job_idx ON agent_runs(tenant_id, job_id, job_generation, job_attempt_number);
CREATE INDEX agent_runs_archive_idx ON agent_runs(tenant_id, archive_state, finished_at);
CREATE INDEX agent_runs_recovery_idx ON agent_runs(tenant_id, recovery_available_at, recovery_lease_until);
CREATE UNIQUE INDEX agent_run_journal_tenant_id_id_key ON agent_run_journal_entries(tenant_id, id);
CREATE UNIQUE INDEX agent_run_journal_sequence_key ON agent_run_journal_entries(tenant_id, run_id, sequence);
CREATE UNIQUE INDEX agent_run_journal_dedupe_key ON agent_run_journal_entries(tenant_id, run_id, dedupe_key);
CREATE INDEX agent_run_journal_time_idx ON agent_run_journal_entries(tenant_id, run_id, occurred_at);

ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_tenant_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_parent_fkey
  FOREIGN KEY (tenant_id, parent_run_id) REFERENCES agent_runs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_cause_fkey
  FOREIGN KEY (tenant_id, caused_by_run_id) REFERENCES agent_runs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_run_journal_entries ADD CONSTRAINT agent_run_journal_tenant_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_run_journal_entries ADD CONSTRAINT agent_run_journal_run_fkey
  FOREIGN KEY (tenant_id, run_id) REFERENCES agent_runs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE knowledge_versions ADD COLUMN source_agent_run_id UUID;
CREATE INDEX knowledge_versions_source_agent_run_idx
  ON knowledge_versions(tenant_id, source_agent_run_id);
ALTER TABLE knowledge_versions ADD CONSTRAINT knowledge_versions_source_agent_run_fkey
  FOREIGN KEY (tenant_id, source_agent_run_id)
  REFERENCES agent_runs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE agent_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_runs_isolation ON agent_runs
  USING (tenant_id = app_private.current_tenant_id() AND agent_id = app_private.current_agent_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id() AND agent_id = app_private.current_agent_id());

ALTER TABLE agent_run_journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_run_journal_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_run_journal_isolation ON agent_run_journal_entries
  USING (
    tenant_id = app_private.current_tenant_id()
    AND EXISTS (
      SELECT 1 FROM agent_runs ar
      WHERE ar.tenant_id = agent_run_journal_entries.tenant_id
        AND ar.id = agent_run_journal_entries.run_id
        AND ar.agent_id = app_private.current_agent_id()
    )
  )
  WITH CHECK (
    tenant_id = app_private.current_tenant_id()
    AND EXISTS (
      SELECT 1 FROM agent_runs ar
      WHERE ar.tenant_id = agent_run_journal_entries.tenant_id
        AND ar.id = agent_run_journal_entries.run_id
        AND ar.agent_id = app_private.current_agent_id()
    )
  );

CREATE TRIGGER agent_run_journal_update_delete_rejected
BEFORE UPDATE OR DELETE ON agent_run_journal_entries
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();

CREATE OR REPLACE FUNCTION app_private.enforce_agent_run_lifecycle() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF ROW(NEW.id, NEW.tenant_id, NEW.agent_id, NEW.actor_kind, NEW.run_key, NEW.chain_id,
    NEW.parent_run_id, NEW.caused_by_run_id, NEW.subagent_run_id, NEW.job_id,
    NEW.job_generation, NEW.job_attempt_number, NEW.task_id, NEW.project_id,
    NEW.entity_type, NEW.entity_id, NEW.goal, NEW.profile_version, NEW.profile_digest,
    NEW.tuning_version, NEW.runtime_version, NEW.started_at, NEW.created_at)
    IS DISTINCT FROM
    ROW(OLD.id, OLD.tenant_id, OLD.agent_id, OLD.actor_kind, OLD.run_key, OLD.chain_id,
    OLD.parent_run_id, OLD.caused_by_run_id, OLD.subagent_run_id, OLD.job_id,
    OLD.job_generation, OLD.job_attempt_number, OLD.task_id, OLD.project_id,
    OLD.entity_type, OLD.entity_id, OLD.goal, OLD.profile_version, OLD.profile_digest,
    OLD.tuning_version, OLD.runtime_version, OLD.started_at, OLD.created_at) THEN
    RAISE EXCEPTION 'agent run identity and provenance are immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'RUNNING' AND NEW.status <> 'RUNNING' THEN
    RETURN NEW;
  END IF;
  IF OLD.status <> 'RUNNING' AND NEW.status = OLD.status
    AND OLD.archive_state = 'LIVE' AND NEW.archive_state = 'ARCHIVED' THEN
    RETURN NEW;
  END IF;
  IF OLD.status <> 'RUNNING' AND NEW.status = OLD.status
    AND OLD.archive_state = NEW.archive_state
    AND NEW.recovery_attempts >= OLD.recovery_attempts
    AND ROW(NEW.business_outcome, NEW.safe_error_code, NEW.safe_error_message,
      NEW.finished_at, NEW.archive_object_key, NEW.archive_sha256,
      NEW.archive_bytes, NEW.archived_at)
      IS NOT DISTINCT FROM
      ROW(OLD.business_outcome, OLD.safe_error_code, OLD.safe_error_message,
      OLD.finished_at, OLD.archive_object_key, OLD.archive_sha256,
      OLD.archive_bytes, OLD.archived_at) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'invalid agent run lifecycle transition' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER agent_runs_lifecycle
BEFORE UPDATE ON agent_runs FOR EACH ROW EXECUTE FUNCTION app_private.enforce_agent_run_lifecycle();
CREATE TRIGGER agent_runs_delete_rejected
BEFORE DELETE ON agent_runs FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();

RESET ROLE;
SET ROLE aivoya_auth_definer;
SET check_function_bodies = off;

CREATE FUNCTION app_private.source_agent_run_for_knowledge_version(
  source_knowledge_version_id uuid,
  source_product_id uuid
) RETURNS TABLE("runId" uuid, "agentId" text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
  SELECT ar.id, ar.agent_id::text
  FROM public.knowledge_versions kv
  JOIN public.agent_runs ar
    ON ar.tenant_id = kv.tenant_id AND ar.id = kv.source_agent_run_id
  WHERE kv.tenant_id = app_private.current_tenant_id()
    AND kv.id = source_knowledge_version_id
    AND EXISTS (
      SELECT 1 FROM public.knowledge_entries ke
      WHERE ke.tenant_id = kv.tenant_id AND ke.id = kv.entry_id
        AND ke.product_id = source_product_id
    )
    AND ar.actor_kind = 'LONG_LIVED'
    AND ar.entity_type = 'product'
    AND ar.entity_id = source_product_id::text
  ORDER BY ar.finished_at DESC, ar.id
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION app_private.source_agent_run_for_knowledge_version(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.source_agent_run_for_knowledge_version(uuid, uuid)
  TO aivoya_app, aivoya_worker;

RESET check_function_bodies;
RESET ROLE;
SET ROLE aivoya_owner;

GRANT SELECT ON knowledge_versions, knowledge_entries, agent_runs TO aivoya_auth_definer;

GRANT SELECT, INSERT, UPDATE ON agent_runs TO aivoya_worker;
GRANT SELECT, INSERT ON agent_run_journal_entries TO aivoya_worker;

RESET ROLE;
