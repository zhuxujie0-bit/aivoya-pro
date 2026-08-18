SET ROLE aivoya_owner;

CREATE TYPE "AgentRunSummaryKind" AS ENUM ('PHASE', 'FINAL');

CREATE TABLE agent_run_summaries (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  run_id UUID NOT NULL,
  kind "AgentRunSummaryKind" NOT NULL,
  summary_key VARCHAR(160) NOT NULL,
  summary_version VARCHAR(40) NOT NULL,
  summary JSONB NOT NULL,
  content_hash CHAR(64) NOT NULL,
  source_manifest_hash CHAR(64) NOT NULL,
  from_sequence INTEGER NOT NULL,
  to_sequence INTEGER NOT NULL,
  major_event BOOLEAN NOT NULL DEFAULT false,
  generated_at TIMESTAMPTZ(6) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_run_summaries_pkey PRIMARY KEY (id),
  CONSTRAINT agent_run_summary_json_check CHECK (jsonb_typeof(summary) = 'object'),
  CONSTRAINT agent_run_summary_hashes_check CHECK (
    content_hash ~ '^[0-9a-f]{64}$' AND source_manifest_hash ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT agent_run_summary_range_check CHECK (from_sequence >= 1 AND to_sequence >= from_sequence),
  CONSTRAINT agent_run_summary_phase_check CHECK (
    (kind = 'FINAL' AND summary_key = 'final') OR kind = 'PHASE'
  )
);

CREATE UNIQUE INDEX agent_run_summaries_tenant_id_id_key ON agent_run_summaries(tenant_id, id);
CREATE UNIQUE INDEX agent_run_summaries_tenant_run_id_id_key ON agent_run_summaries(tenant_id, run_id, id);
CREATE UNIQUE INDEX agent_run_summaries_identity_key ON agent_run_summaries(tenant_id, run_id, summary_key);
CREATE INDEX agent_run_summaries_kind_idx ON agent_run_summaries(tenant_id, run_id, kind, generated_at);

ALTER TABLE agent_run_summaries ADD CONSTRAINT agent_run_summaries_tenant_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_run_summaries ADD CONSTRAINT agent_run_summaries_run_fkey
  FOREIGN KEY (tenant_id, run_id) REFERENCES agent_runs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE agent_run_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_run_summaries FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_run_summaries_isolation ON agent_run_summaries
  USING (tenant_id = app_private.current_tenant_id() AND EXISTS (
    SELECT 1 FROM agent_runs ar WHERE ar.tenant_id = agent_run_summaries.tenant_id
      AND ar.id = agent_run_summaries.run_id AND ar.agent_id = app_private.current_agent_id()
  ))
  WITH CHECK (tenant_id = app_private.current_tenant_id() AND EXISTS (
    SELECT 1 FROM agent_runs ar WHERE ar.tenant_id = agent_run_summaries.tenant_id
      AND ar.id = agent_run_summaries.run_id AND ar.agent_id = app_private.current_agent_id()
  ));

CREATE TRIGGER agent_run_summaries_update_delete_rejected
BEFORE UPDATE OR DELETE ON agent_run_summaries
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();

GRANT SELECT, INSERT ON agent_run_summaries TO aivoya_worker;

RESET ROLE;
