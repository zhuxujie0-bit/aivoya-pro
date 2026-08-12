SET ROLE aivoya_owner;

CREATE TYPE "AgentReflectionStatus" AS ENUM ('NOT_ELIGIBLE', 'COMPLETED', 'FAILED');

CREATE TABLE agent_reflections (
  id UUID NOT NULL DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL, run_id UUID NOT NULL,
  summary_id UUID NOT NULL, reflection_key VARCHAR(160) NOT NULL,
  status "AgentReflectionStatus" NOT NULL, eligibility_code VARCHAR(100) NOT NULL,
  generator_version VARCHAR(80), profile_version VARCHAR(80) NOT NULL,
  tuning_version VARCHAR(80) NOT NULL, safe_failure_code VARCHAR(100),
  generated_at TIMESTAMPTZ(6) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_reflections_pkey PRIMARY KEY (id),
  CONSTRAINT agent_reflections_shape_check CHECK (
    (status = 'NOT_ELIGIBLE' AND generator_version IS NULL AND safe_failure_code IS NULL)
    OR (status = 'COMPLETED' AND generator_version IS NOT NULL AND safe_failure_code IS NULL)
    OR (status = 'FAILED' AND generator_version IS NOT NULL AND safe_failure_code IS NOT NULL)
  )
);

CREATE TABLE agent_reflection_candidates (
  id UUID NOT NULL DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL,
  reflection_id UUID NOT NULL, candidate_key VARCHAR(160) NOT NULL,
  candidate JSONB NOT NULL, content_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_reflection_candidates_pkey PRIMARY KEY (id),
  CONSTRAINT agent_reflection_candidate_json_check CHECK (jsonb_typeof(candidate) = 'object'),
  CONSTRAINT agent_reflection_candidate_hash_check CHECK (content_hash ~ '^[0-9a-f]{64}$')
);

CREATE TABLE agent_run_signal_receipts (
  id UUID NOT NULL DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL,
  event_id UUID NOT NULL, run_id UUID NOT NULL, agent_id VARCHAR(120) NOT NULL,
  event_actor_id UUID, event_resource_version INTEGER NOT NULL,
  event_occurred_at TIMESTAMPTZ(6) NOT NULL, event_payload JSONB NOT NULL,
  event_payload_hash CHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  available_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_owner VARCHAR(160), lease_until TIMESTAMPTZ(6), failure_code VARCHAR(100),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_run_signal_receipts_pkey PRIMARY KEY (id),
  CONSTRAINT agent_run_signal_receipts_payload_check CHECK (jsonb_typeof(event_payload) = 'object'),
  CONSTRAINT agent_run_signal_receipts_hash_check CHECK (event_payload_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT agent_run_signal_receipts_status_check CHECK (status IN ('PENDING','PROCESSING','FAILED','COMPLETED','DEAD'))
);
CREATE UNIQUE INDEX agent_run_signal_receipts_identity_key
  ON agent_run_signal_receipts(tenant_id, event_id, agent_id);
CREATE INDEX agent_run_signal_receipts_claim_idx
  ON agent_run_signal_receipts(tenant_id, agent_id, status, available_at, lease_until);
ALTER TABLE agent_run_signal_receipts ADD CONSTRAINT agent_run_signal_receipts_tenant_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_run_signal_receipts ADD CONSTRAINT agent_run_signal_receipts_run_fkey
  FOREIGN KEY (tenant_id, run_id) REFERENCES agent_runs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_run_signal_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_run_signal_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_run_signal_receipts_isolation ON agent_run_signal_receipts
  USING (tenant_id = app_private.current_tenant_id() AND agent_id = app_private.current_agent_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id() AND agent_id = app_private.current_agent_id());
GRANT SELECT, INSERT, UPDATE ON agent_run_signal_receipts TO aivoya_worker;

CREATE UNIQUE INDEX agent_reflections_tenant_id_id_key ON agent_reflections(tenant_id, id);
CREATE UNIQUE INDEX agent_reflections_identity_key ON agent_reflections(tenant_id, run_id, reflection_key);
CREATE INDEX agent_reflections_status_idx ON agent_reflections(tenant_id, run_id, status, generated_at);
CREATE UNIQUE INDEX agent_reflection_candidates_tenant_id_id_key ON agent_reflection_candidates(tenant_id, id);
CREATE UNIQUE INDEX agent_reflection_candidates_identity_key
  ON agent_reflection_candidates(tenant_id, reflection_id, candidate_key);
CREATE INDEX agent_reflection_candidates_reflection_idx ON agent_reflection_candidates(tenant_id, reflection_id);

ALTER TABLE agent_reflections ADD CONSTRAINT agent_reflections_tenant_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_reflections ADD CONSTRAINT agent_reflections_run_fkey
  FOREIGN KEY (tenant_id, run_id) REFERENCES agent_runs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_reflections ADD CONSTRAINT agent_reflections_summary_fkey
  FOREIGN KEY (tenant_id, run_id, summary_id) REFERENCES agent_run_summaries(tenant_id, run_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_reflection_candidates ADD CONSTRAINT agent_reflection_candidates_tenant_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_reflection_candidates ADD CONSTRAINT agent_reflection_candidates_reflection_fkey
  FOREIGN KEY (tenant_id, reflection_id) REFERENCES agent_reflections(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE agent_reflections ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_reflections FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_reflections_isolation ON agent_reflections
  USING (tenant_id = app_private.current_tenant_id() AND EXISTS (
    SELECT 1 FROM agent_runs ar WHERE ar.tenant_id = agent_reflections.tenant_id
      AND ar.id = agent_reflections.run_id AND ar.agent_id = app_private.current_agent_id()
  ))
  WITH CHECK (tenant_id = app_private.current_tenant_id() AND EXISTS (
    SELECT 1 FROM agent_runs ar WHERE ar.tenant_id = agent_reflections.tenant_id
      AND ar.id = agent_reflections.run_id AND ar.agent_id = app_private.current_agent_id()
  ));

ALTER TABLE agent_reflection_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_reflection_candidates FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_reflection_candidates_isolation ON agent_reflection_candidates
  USING (tenant_id = app_private.current_tenant_id() AND EXISTS (
    SELECT 1 FROM agent_reflections reflection JOIN agent_runs ar
      ON ar.tenant_id = reflection.tenant_id AND ar.id = reflection.run_id
    WHERE reflection.tenant_id = agent_reflection_candidates.tenant_id
      AND reflection.id = agent_reflection_candidates.reflection_id
      AND ar.agent_id = app_private.current_agent_id()
  ))
  WITH CHECK (tenant_id = app_private.current_tenant_id() AND EXISTS (
    SELECT 1 FROM agent_reflections reflection JOIN agent_runs ar
      ON ar.tenant_id = reflection.tenant_id AND ar.id = reflection.run_id
    WHERE reflection.tenant_id = agent_reflection_candidates.tenant_id
      AND reflection.id = agent_reflection_candidates.reflection_id
      AND ar.agent_id = app_private.current_agent_id()
  ));

CREATE TRIGGER agent_reflections_update_delete_rejected BEFORE UPDATE OR DELETE ON agent_reflections
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();
CREATE TRIGGER agent_reflection_candidates_update_delete_rejected BEFORE UPDATE OR DELETE ON agent_reflection_candidates
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();

GRANT SELECT, INSERT ON agent_reflections, agent_reflection_candidates TO aivoya_worker;

RESET ROLE;
