SET ROLE aivoya_owner;

CREATE TYPE "AgentMemoryEvaluationStatus" AS ENUM ('PROCESSING', 'ENUMERATED', 'FAILED');

CREATE TABLE agent_memory_event_evaluations (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  source_event_id UUID NOT NULL,
  agent_id VARCHAR(120) NOT NULL,
  adapter_id VARCHAR(120) NOT NULL,
  adapter_version VARCHAR(80) NOT NULL,
  status "AgentMemoryEvaluationStatus" NOT NULL DEFAULT 'PROCESSING',
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_owner VARCHAR(120),
  lease_until TIMESTAMPTZ(6),
  failure_code VARCHAR(100),
  candidate_count INTEGER,
  candidate_manifest_hash CHAR(64),
  enumerated_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_memory_event_evaluations_pkey PRIMARY KEY (id),
  CONSTRAINT agent_memory_event_evaluation_attempts_check CHECK (attempts >= 1),
  CONSTRAINT agent_memory_event_evaluation_manifest_check CHECK (
    (status = 'ENUMERATED' AND candidate_count IS NOT NULL AND candidate_count >= 0
      AND candidate_manifest_hash IS NOT NULL AND enumerated_at IS NOT NULL)
    OR status IN ('PROCESSING', 'FAILED')
  )
);

CREATE UNIQUE INDEX agent_memory_event_evaluation_key
  ON agent_memory_event_evaluations(
    tenant_id, source_event_id, agent_id, adapter_id, adapter_version
  );
CREATE INDEX agent_memory_event_evaluation_status_lease_idx
  ON agent_memory_event_evaluations(tenant_id, status, lease_until);
ALTER TABLE agent_memory_event_evaluations
  ADD CONSTRAINT agent_memory_event_evaluation_tenant_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE agent_memory_event_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_memory_event_evaluations FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_memory_event_evaluation_isolation ON agent_memory_event_evaluations
  USING (
    tenant_id = app_private.current_tenant_id()
    AND agent_id = app_private.current_agent_id()
  )
  WITH CHECK (
    tenant_id = app_private.current_tenant_id()
    AND agent_id = app_private.current_agent_id()
  );
GRANT SELECT, INSERT, UPDATE ON agent_memory_event_evaluations TO aivoya_worker;

ALTER TABLE agent_memory_event_projections
  ADD COLUMN admission_rule_id VARCHAR(120),
  ADD COLUMN candidate_key VARCHAR(160),
  ADD COLUMN profile_version VARCHAR(80),
  ADD COLUMN profile_digest CHAR(64),
  ADD COLUMN tuning_version VARCHAR(80),
  ADD COLUMN importance_threshold INTEGER,
  ADD COLUMN adapter_id VARCHAR(120),
  ADD COLUMN adapter_version VARCHAR(80),
  ADD COLUMN evidence_authority_id VARCHAR(120);

UPDATE agent_memory_event_projections
SET admission_rule_id = 'legacy-xiwei-correction',
    candidate_key = 'legacy-single-candidate',
    profile_version = '0.0.0+sha256.000000000000',
    profile_digest = repeat('0', 64),
    tuning_version = '0.0.0',
    importance_threshold = 1,
    adapter_id = 'legacy-xiwei-correction',
    adapter_version = '0.0.0',
    evidence_authority_id = 'knowledge-evidence';

ALTER TABLE agent_memory_event_projections
  ALTER COLUMN admission_rule_id SET NOT NULL,
  ALTER COLUMN candidate_key SET NOT NULL,
  ALTER COLUMN profile_version SET NOT NULL,
  ALTER COLUMN profile_digest SET NOT NULL,
  ALTER COLUMN tuning_version SET NOT NULL,
  ALTER COLUMN importance_threshold SET NOT NULL,
  ALTER COLUMN adapter_id SET NOT NULL,
  ALTER COLUMN adapter_version SET NOT NULL,
  ALTER COLUMN evidence_authority_id SET NOT NULL,
  ADD CONSTRAINT agent_memory_event_projection_importance_check
    CHECK (importance_threshold BETWEEN 1 AND 100);

DROP INDEX agent_memory_event_projection_source_agent_key;
CREATE UNIQUE INDEX agent_memory_event_projection_candidate_key
  ON agent_memory_event_projections(
    tenant_id, source_event_id, agent_id, admission_rule_id, candidate_key
  );

RESET ROLE;
