SET ROLE aivoya_owner;

CREATE TABLE search_orchestration_shadow_runs (
  id VARCHAR(128) PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  job_id UUID NOT NULL,
  request_fingerprint CHAR(64) NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  started_at TIMESTAMPTZ(6) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT search_orchestration_shadow_runs_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT search_orchestration_shadow_runs_job_identity_key UNIQUE (tenant_id, job_id, id)
);
CREATE INDEX search_orchestration_shadow_runs_job_idx ON search_orchestration_shadow_runs(tenant_id, job_id, started_at DESC);

CREATE TABLE search_orchestration_shadow_provider_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL, shadow_run_id VARCHAR(128) NOT NULL,
  provider_id VARCHAR(256) NOT NULL, provider_request_id VARCHAR(256) NOT NULL, outcome VARCHAR(32) NOT NULL,
  raw_payload_sha256 CHAR(64) NOT NULL CHECK (raw_payload_sha256 ~ '^[0-9a-f]{64}$'), observed_at TIMESTAMPTZ(6) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT search_orchestration_shadow_provider_attempts_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT search_orchestration_shadow_provider_attempts_run_fkey FOREIGN KEY (tenant_id, shadow_run_id) REFERENCES search_orchestration_shadow_runs(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT search_orchestration_shadow_provider_attempts_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT search_orchestration_shadow_provider_attempts_identity_key UNIQUE (tenant_id, shadow_run_id, provider_id, provider_request_id)
);
CREATE INDEX search_orchestration_shadow_provider_attempts_run_idx ON search_orchestration_shadow_provider_attempts(tenant_id, shadow_run_id);

CREATE TABLE search_orchestration_shadow_raw_evidence_references (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL, shadow_run_id VARCHAR(128) NOT NULL,
  provider_id VARCHAR(256) NOT NULL, provider_request_id VARCHAR(256) NOT NULL, canonical_evidence_id VARCHAR(256) NOT NULL,
  raw_payload_sha256 CHAR(64) NOT NULL CHECK (raw_payload_sha256 ~ '^[0-9a-f]{64}$'), created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT search_orchestration_shadow_raw_evidence_references_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT search_orchestration_shadow_raw_evidence_references_run_fkey FOREIGN KEY (tenant_id, shadow_run_id) REFERENCES search_orchestration_shadow_runs(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT search_orchestration_shadow_raw_evidence_references_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT search_orchestration_shadow_raw_evidence_references_identity_key UNIQUE (tenant_id, shadow_run_id, provider_id, provider_request_id, canonical_evidence_id)
);
CREATE INDEX search_orchestration_shadow_raw_evidence_references_run_idx ON search_orchestration_shadow_raw_evidence_references(tenant_id, shadow_run_id, canonical_evidence_id);

CREATE TABLE search_orchestration_shadow_entity_resolution_decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL, shadow_run_id VARCHAR(128) NOT NULL,
  provider_id VARCHAR(256) NOT NULL, provider_request_id VARCHAR(256) NOT NULL, decision_key VARCHAR(256) NOT NULL,
  decision VARCHAR(64) NOT NULL, duplicate_of_entity_id VARCHAR(256), evidence_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT search_orchestration_shadow_entity_resolution_decisions_evidence_check CHECK (jsonb_typeof(evidence_ids) = 'array'),
  CONSTRAINT search_orchestration_shadow_entity_resolution_decisions_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT search_orchestration_shadow_entity_resolution_decisions_run_fkey FOREIGN KEY (tenant_id, shadow_run_id) REFERENCES search_orchestration_shadow_runs(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT search_orchestration_shadow_entity_resolution_decisions_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT search_orchestration_shadow_entity_resolution_decisions_identity_key UNIQUE (tenant_id, shadow_run_id, provider_id, provider_request_id, decision_key)
);

CREATE TABLE search_orchestration_shadow_trade_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL, shadow_run_id VARCHAR(128) NOT NULL,
  provider_id VARCHAR(256) NOT NULL, provider_request_id VARCHAR(256) NOT NULL, company_id UUID NOT NULL,
  evaluated_at TIMESTAMPTZ(6) NOT NULL, snapshot JSONB NOT NULL, created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT search_orchestration_shadow_trade_snapshots_snapshot_check CHECK (jsonb_typeof(snapshot) = 'object'),
  CONSTRAINT search_orchestration_shadow_trade_snapshots_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT search_orchestration_shadow_trade_snapshots_run_fkey FOREIGN KEY (tenant_id, shadow_run_id) REFERENCES search_orchestration_shadow_runs(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT search_orchestration_shadow_trade_snapshots_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT search_orchestration_shadow_trade_snapshots_identity_key UNIQUE (tenant_id, shadow_run_id, provider_id, provider_request_id, company_id, evaluated_at)
);

CREATE TABLE search_orchestration_shadow_legacy_comparison_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL, shadow_run_id VARCHAR(128) NOT NULL,
  provider_id VARCHAR(256) NOT NULL, provider_request_id VARCHAR(256) NOT NULL, comparison_key VARCHAR(256) NOT NULL,
  outcome VARCHAR(64) NOT NULL, evidence_ids JSONB NOT NULL DEFAULT '[]'::jsonb, created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT search_orchestration_shadow_legacy_comparison_results_evidence_check CHECK (jsonb_typeof(evidence_ids) = 'array'),
  CONSTRAINT search_orchestration_shadow_legacy_comparison_results_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT search_orchestration_shadow_legacy_comparison_results_run_fkey FOREIGN KEY (tenant_id, shadow_run_id) REFERENCES search_orchestration_shadow_runs(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT search_orchestration_shadow_legacy_comparison_results_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT search_orchestration_shadow_legacy_comparison_results_identity_key UNIQUE (tenant_id, shadow_run_id, provider_id, provider_request_id, comparison_key)
);

CREATE OR REPLACE FUNCTION app_private.reject_immutable_search_orchestration_shadow_change()
RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END; $$;

DO $$ DECLARE table_name TEXT; BEGIN
  FOREACH table_name IN ARRAY ARRAY['search_orchestration_shadow_runs', 'search_orchestration_shadow_provider_attempts', 'search_orchestration_shadow_raw_evidence_references', 'search_orchestration_shadow_entity_resolution_decisions', 'search_orchestration_shadow_trade_snapshots', 'search_orchestration_shadow_legacy_comparison_results'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_search_orchestration_shadow_change()', table_name || '_append_only', table_name);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_private.current_tenant_id()) WITH CHECK (tenant_id = app_private.current_tenant_id())', table_name);
  END LOOP;
END; $$;

GRANT SELECT, INSERT ON search_orchestration_shadow_runs, search_orchestration_shadow_provider_attempts,
  search_orchestration_shadow_raw_evidence_references, search_orchestration_shadow_entity_resolution_decisions,
  search_orchestration_shadow_trade_snapshots, search_orchestration_shadow_legacy_comparison_results TO aivoya_app, aivoya_worker;

RESET ROLE;
