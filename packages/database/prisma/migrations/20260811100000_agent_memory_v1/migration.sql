SET ROLE aivoya_owner;

CREATE TYPE "AgentMemoryScope" AS ENUM ('TASK', 'AGENT', 'PROJECT', 'TENANT', 'GLOBAL');
CREATE TYPE "AgentMemoryReason" AS ENUM (
  'HUMAN_CORRECTION', 'REAL_OUTCOME', 'IMPORTANT_SUCCESS',
  'IMPORTANT_FAILURE', 'ANOMALY', 'HIGH_VALUE_DECISION'
);
CREATE TYPE "AgentMemoryBankClass" AS ENUM ('PRIVATE', 'PROJECT', 'TENANT', 'GLOBAL');
CREATE TYPE "AgentMemoryState" AS ENUM ('PENDING', 'ACTIVE', 'FAILED', 'INVALIDATED', 'ARCHIVED');
CREATE TYPE "AgentMemoryFeedbackSignal" AS ENUM ('HELPFUL', 'UNHELPFUL', 'CORRECT', 'INCORRECT');

CREATE TABLE agent_memory_records (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  owner_agent_id VARCHAR(120) NOT NULL,
  scope "AgentMemoryScope" NOT NULL,
  scope_key VARCHAR(160) NOT NULL,
  reason "AgentMemoryReason" NOT NULL,
  content TEXT NOT NULL,
  content_hash CHAR(64) NOT NULL,
  importance INTEGER NOT NULL,
  bank_class "AgentMemoryBankClass" NOT NULL,
  bank_id CHAR(64) NOT NULL,
  external_document_id UUID NOT NULL,
  external_memory_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  state "AgentMemoryState" NOT NULL DEFAULT 'PENDING',
  failure_code VARCHAR(100),
  invalidation_reason VARCHAR(500),
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  occurred_at TIMESTAMPTZ(6) NOT NULL,
  expires_at TIMESTAMPTZ(6),
  invalidated_at TIMESTAMPTZ(6),
  archived_at TIMESTAMPTZ(6),
  supersedes_memory_id UUID,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT agent_memory_records_pkey PRIMARY KEY (id),
  CONSTRAINT agent_memory_records_content_hash_check CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT agent_memory_records_importance_check CHECK (importance BETWEEN 1 AND 100),
  CONSTRAINT agent_memory_records_content_check CHECK (char_length(btrim(content)) BETWEEN 20 AND 20000),
  CONSTRAINT agent_memory_records_scope_bank_check CHECK (
    (scope IN ('TASK', 'AGENT') AND bank_class = 'PRIVATE')
    OR (scope = 'PROJECT' AND bank_class = 'PROJECT')
    OR (scope = 'TENANT' AND bank_class = 'TENANT')
    OR (scope = 'GLOBAL' AND bank_class = 'GLOBAL')
  ),
  CONSTRAINT agent_memory_records_active_shape_check CHECK (
    state <> 'ACTIVE' OR (cardinality(external_memory_ids) > 0 AND failure_code IS NULL)
  ),
  CONSTRAINT agent_memory_records_failed_shape_check CHECK (
    state <> 'FAILED' OR failure_code IS NOT NULL
  ),
  CONSTRAINT agent_memory_records_invalid_shape_check CHECK (
    state NOT IN ('INVALIDATED', 'ARCHIVED') OR invalidation_reason IS NOT NULL
  )
);

CREATE UNIQUE INDEX agent_memory_records_tenant_id_id_key
  ON agent_memory_records(tenant_id, id);
CREATE UNIQUE INDEX agent_memory_records_tenant_bank_scope_key_hash_key
  ON agent_memory_records(tenant_id, bank_id, scope, scope_key, content_hash);
CREATE UNIQUE INDEX agent_memory_records_tenant_external_document_key
  ON agent_memory_records(tenant_id, external_document_id);
CREATE INDEX agent_memory_records_owner_scope_state_idx
  ON agent_memory_records(tenant_id, owner_agent_id, scope, state, updated_at DESC);
CREATE INDEX agent_memory_records_bank_state_idx
  ON agent_memory_records(tenant_id, bank_id, state);
CREATE INDEX agent_memory_records_expiry_idx
  ON agent_memory_records(tenant_id, expires_at);

ALTER TABLE agent_memory_records
  ADD CONSTRAINT agent_memory_records_tenant_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_memory_records
  ADD CONSTRAINT agent_memory_records_supersedes_fkey
  FOREIGN KEY (tenant_id, supersedes_memory_id)
  REFERENCES agent_memory_records(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE agent_memory_feedback (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  agent_id VARCHAR(120) NOT NULL,
  bank_id CHAR(64) NOT NULL,
  external_memory_id VARCHAR(160) NOT NULL,
  memory_record_id UUID,
  task_id VARCHAR(160),
  signal "AgentMemoryFeedbackSignal" NOT NULL,
  comment VARCHAR(1000),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_memory_feedback_pkey PRIMARY KEY (id)
);

CREATE UNIQUE INDEX agent_memory_feedback_tenant_id_id_key
  ON agent_memory_feedback(tenant_id, id);
CREATE INDEX agent_memory_feedback_agent_created_idx
  ON agent_memory_feedback(tenant_id, agent_id, created_at DESC);
CREATE INDEX agent_memory_feedback_remote_idx
  ON agent_memory_feedback(tenant_id, bank_id, external_memory_id);

ALTER TABLE agent_memory_feedback
  ADD CONSTRAINT agent_memory_feedback_tenant_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_memory_feedback
  ADD CONSTRAINT agent_memory_feedback_record_fkey
  FOREIGN KEY (tenant_id, memory_record_id)
  REFERENCES agent_memory_records(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION app_private.current_agent_id()
RETURNS text
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(current_setting('app.agent_id', true), '')
$$;

ALTER TABLE agent_memory_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_memory_records FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_memory_records_isolation ON agent_memory_records
  USING (
    tenant_id = app_private.current_tenant_id()
    AND (scope NOT IN ('TASK', 'AGENT') OR owner_agent_id = app_private.current_agent_id())
  )
  WITH CHECK (
    tenant_id = app_private.current_tenant_id()
    AND (scope NOT IN ('TASK', 'AGENT') OR owner_agent_id = app_private.current_agent_id())
  );

ALTER TABLE agent_memory_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_memory_feedback FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_memory_feedback_isolation ON agent_memory_feedback
  USING (
    tenant_id = app_private.current_tenant_id()
    AND agent_id = app_private.current_agent_id()
  )
  WITH CHECK (
    tenant_id = app_private.current_tenant_id()
    AND agent_id = app_private.current_agent_id()
  );

GRANT SELECT ON agent_memory_records TO aivoya_auth_definer;

RESET ROLE;
SET ROLE aivoya_auth_definer;
SET check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.list_agent_memory_owner_ids()
RETURNS TABLE(agent_id text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT DISTINCT owner_agent_id::text
  FROM public.agent_memory_records
  WHERE tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  ORDER BY owner_agent_id::text
$$;
REVOKE ALL ON FUNCTION app_private.list_agent_memory_owner_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.list_agent_memory_owner_ids() TO aivoya_worker;

RESET check_function_bodies;
RESET ROLE;
SET ROLE aivoya_owner;

CREATE OR REPLACE FUNCTION app_private.enforce_agent_memory_record_lifecycle() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF ROW(
    NEW.id, NEW.tenant_id, NEW.owner_agent_id, NEW.scope, NEW.scope_key,
    NEW.reason, NEW.content, NEW.content_hash, NEW.importance, NEW.bank_class,
    NEW.bank_id, NEW.external_document_id, NEW.metadata, NEW.occurred_at,
    NEW.expires_at, NEW.supersedes_memory_id, NEW.created_at
  ) IS DISTINCT FROM ROW(
    OLD.id, OLD.tenant_id, OLD.owner_agent_id, OLD.scope, OLD.scope_key,
    OLD.reason, OLD.content, OLD.content_hash, OLD.importance, OLD.bank_class,
    OLD.bank_id, OLD.external_document_id, OLD.metadata, OLD.occurred_at,
    OLD.expires_at, OLD.supersedes_memory_id, OLD.created_at
  ) THEN
    RAISE EXCEPTION 'agent memory provenance is immutable' USING ERRCODE = '55000';
  END IF;

  IF NOT (
    (OLD.state = 'PENDING' AND NEW.state IN ('ACTIVE', 'FAILED'))
    OR (OLD.state = 'ACTIVE' AND NEW.state IN ('INVALIDATED', 'ARCHIVED'))
    OR (OLD.state = 'INVALIDATED' AND NEW.state = 'ARCHIVED')
  ) THEN
    RAISE EXCEPTION 'invalid agent memory state transition: % -> %', OLD.state, NEW.state USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER agent_memory_records_lifecycle
BEFORE UPDATE ON agent_memory_records
FOR EACH ROW EXECUTE FUNCTION app_private.enforce_agent_memory_record_lifecycle();
CREATE TRIGGER agent_memory_records_delete_rejected
BEFORE DELETE ON agent_memory_records
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();
CREATE TRIGGER agent_memory_feedback_update_rejected
BEFORE UPDATE OR DELETE ON agent_memory_feedback
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();

GRANT SELECT, INSERT, UPDATE ON agent_memory_records TO aivoya_app, aivoya_worker;
GRANT SELECT, INSERT ON agent_memory_feedback TO aivoya_app, aivoya_worker;

RESET ROLE;
