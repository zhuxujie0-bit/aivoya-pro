SET ROLE aivoya_owner;

CREATE TYPE "DiscoveryEvidenceRole" AS ENUM (
  'SUPPORTING', 'CONTRADICTING', 'DERIVATION_INPUT', 'PROVENANCE'
);

CREATE TABLE buyer_discovery_raw_evidence (
  id VARCHAR(128) PRIMARY KEY,
  tenant_id UUID NOT NULL,
  provider_id VARCHAR(256) NOT NULL,
  provider_record_id VARCHAR(256) NOT NULL,
  payload JSONB NOT NULL,
  payload_sha256 CHAR(64) NOT NULL,
  evidence_reference_kind VARCHAR(32) NOT NULL,
  evidence_source_type VARCHAR(64) NOT NULL,
  evidence_source_id VARCHAR(256) NOT NULL,
  evidence_claim TEXT NOT NULL,
  evidence_captured_at TIMESTAMPTZ(6) NOT NULL,
  evidence_observed_at TIMESTAMPTZ(6),
  evidence_expires_at TIMESTAMPTZ(6),
  evidence_confidence DOUBLE PRECISION NOT NULL,
  evidence_critical BOOLEAN NOT NULL DEFAULT FALSE,
  retrieved_at TIMESTAMPTZ(6) NOT NULL,
  observed_at TIMESTAMPTZ(6),
  source_uri VARCHAR(2000),
  license TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_raw_evidence_tenant_fkey
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_raw_evidence_fingerprint_valid CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT buyer_discovery_raw_evidence_confidence_valid CHECK (evidence_confidence >= 0 AND evidence_confidence <= 1),
  CONSTRAINT buyer_discovery_raw_evidence_reference_kind_valid CHECK (evidence_reference_kind IN ('canonical', 'legacy_scoped')),
  CONSTRAINT buyer_discovery_raw_evidence_source_type_valid CHECK (evidence_source_type IN (
    'trade', 'public_business', 'public_web', 'contact_provider', 'email_verifier',
    'tenant_document', 'human', 'interaction_event'
  )),
  CONSTRAINT buyer_discovery_raw_evidence_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_raw_evidence_identity_key UNIQUE (tenant_id, provider_id, provider_record_id, payload_sha256, retrieved_at)
);
CREATE INDEX buyer_discovery_raw_evidence_provider_idx
  ON buyer_discovery_raw_evidence(tenant_id, provider_id, retrieved_at DESC);

CREATE TABLE buyer_discovery_runs (
  id VARCHAR(128) PRIMARY KEY,
  tenant_id UUID NOT NULL,
  fingerprint CHAR(64) NOT NULL,
  product_qualification_profile_version VARCHAR(128) NOT NULL,
  product_qualification_profile_fingerprint CHAR(64) NOT NULL,
  search_strategy_version VARCHAR(128) NOT NULL,
  search_strategy_fingerprint CHAR(64) NOT NULL,
  started_at TIMESTAMPTZ(6) NOT NULL,
  completed_at TIMESTAMPTZ(6),
  warnings JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_runs_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_runs_fingerprints_valid CHECK (
    fingerprint ~ '^[0-9a-f]{64}$' AND product_qualification_profile_fingerprint ~ '^[0-9a-f]{64}$'
    AND search_strategy_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT buyer_discovery_runs_time_valid CHECK (completed_at IS NULL OR completed_at >= started_at),
  CONSTRAINT buyer_discovery_runs_warnings_valid CHECK (jsonb_typeof(warnings) = 'array'),
  CONSTRAINT buyer_discovery_runs_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_runs_fingerprint_key UNIQUE (tenant_id, fingerprint)
);
CREATE INDEX buyer_discovery_runs_started_idx ON buyer_discovery_runs(tenant_id, started_at DESC, id DESC);

CREATE TABLE buyer_discovery_run_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  discovery_run_id VARCHAR(128) NOT NULL,
  provider_id VARCHAR(256) NOT NULL,
  provider_request_id VARCHAR(256) NOT NULL,
  request_fingerprint CHAR(64) NOT NULL,
  requested_at TIMESTAMPTZ(6) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_run_requests_fingerprint_valid CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT buyer_discovery_run_requests_run_fkey
    FOREIGN KEY (tenant_id, discovery_run_id) REFERENCES buyer_discovery_runs(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_run_requests_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_run_requests_identity_key UNIQUE (tenant_id, discovery_run_id, provider_id, provider_request_id)
);
CREATE INDEX buyer_discovery_run_requests_run_idx ON buyer_discovery_run_requests(tenant_id, discovery_run_id);

CREATE TABLE buyer_discovery_run_request_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  discovery_run_request_id UUID NOT NULL,
  raw_evidence_id VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_run_request_evidence_request_fkey
    FOREIGN KEY (tenant_id, discovery_run_request_id) REFERENCES buyer_discovery_run_requests(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_run_request_evidence_raw_fkey
    FOREIGN KEY (tenant_id, raw_evidence_id) REFERENCES buyer_discovery_raw_evidence(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_run_request_evidence_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_run_request_evidence_link_key UNIQUE (tenant_id, discovery_run_request_id, raw_evidence_id)
);
CREATE INDEX buyer_discovery_run_request_evidence_raw_idx ON buyer_discovery_run_request_evidence(tenant_id, raw_evidence_id);

CREATE TABLE buyer_discovery_candidates (
  id VARCHAR(128) PRIMARY KEY,
  tenant_id UUID NOT NULL,
  discovery_run_id VARCHAR(128) NOT NULL,
  fingerprint CHAR(64) NOT NULL,
  resolved_company_id VARCHAR(256),
  discovered_at TIMESTAMPTZ(6) NOT NULL,
  warnings JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_candidates_run_fkey
    FOREIGN KEY (tenant_id, discovery_run_id) REFERENCES buyer_discovery_runs(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidates_fingerprint_valid CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT buyer_discovery_candidates_warnings_valid CHECK (jsonb_typeof(warnings) = 'array'),
  CONSTRAINT buyer_discovery_candidates_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_candidates_fingerprint_key UNIQUE (tenant_id, fingerprint)
);
CREATE INDEX buyer_discovery_candidates_run_idx ON buyer_discovery_candidates(tenant_id, discovery_run_id, discovered_at DESC, id DESC);

CREATE TABLE buyer_discovery_candidate_provider_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  candidate_id VARCHAR(128) NOT NULL,
  provider_id VARCHAR(256) NOT NULL,
  state "QualificationFactState" NOT NULL,
  confidence DOUBLE PRECISION NOT NULL,
  provider_company_id VARCHAR(256),
  provider_listing_id VARCHAR(256),
  provider_trade_buyer_id VARCHAR(256),
  derivation_rule_id VARCHAR(256),
  contradiction_reason TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_candidate_provider_identity_candidate_fkey
    FOREIGN KEY (tenant_id, candidate_id) REFERENCES buyer_discovery_candidates(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidate_provider_identity_confidence_valid CHECK (confidence >= 0 AND confidence <= 1),
  CONSTRAINT buyer_discovery_candidate_provider_identity_provider_id_required CHECK (
    provider_company_id IS NOT NULL OR provider_listing_id IS NOT NULL OR provider_trade_buyer_id IS NOT NULL
  ),
  CONSTRAINT buyer_discovery_candidate_provider_identity_derivation_valid CHECK (
    (state = 'INFERRED' AND derivation_rule_id IS NOT NULL) OR (state <> 'INFERRED' AND derivation_rule_id IS NULL)
  ),
  CONSTRAINT buyer_discovery_candidate_provider_identity_contradiction_valid CHECK (
    (state = 'CONTRADICTED' AND contradiction_reason IS NOT NULL) OR (state <> 'CONTRADICTED' AND contradiction_reason IS NULL)
  ),
  CONSTRAINT buyer_discovery_candidate_provider_identities_tenant_id_id_key UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX buyer_discovery_candidate_provider_identity_key
  ON buyer_discovery_candidate_provider_identities(
    tenant_id, candidate_id, provider_id,
    COALESCE(provider_company_id, ''), COALESCE(provider_listing_id, ''), COALESCE(provider_trade_buyer_id, '')
  );
CREATE INDEX buyer_discovery_candidate_provider_identity_candidate_idx ON buyer_discovery_candidate_provider_identities(tenant_id, candidate_id);

CREATE TABLE buyer_discovery_candidate_facts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  candidate_id VARCHAR(128) NOT NULL,
  key VARCHAR(128) NOT NULL,
  state "QualificationFactState" NOT NULL,
  has_value BOOLEAN NOT NULL DEFAULT FALSE,
  value JSONB,
  explanation TEXT NOT NULL,
  derivation_rule_id VARCHAR(256),
  contradiction_reason TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_candidate_facts_candidate_fkey
    FOREIGN KEY (tenant_id, candidate_id) REFERENCES buyer_discovery_candidates(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidate_facts_value_valid CHECK (
    (state IN ('OBSERVED', 'INFERRED') AND has_value) OR (state = 'UNKNOWN' AND NOT has_value) OR state NOT IN ('OBSERVED', 'INFERRED', 'UNKNOWN')
  ),
  CONSTRAINT buyer_discovery_candidate_facts_derivation_valid CHECK (
    (state = 'INFERRED' AND derivation_rule_id IS NOT NULL) OR (state <> 'INFERRED' AND derivation_rule_id IS NULL)
  ),
  CONSTRAINT buyer_discovery_candidate_facts_contradiction_valid CHECK (
    (state = 'CONTRADICTED' AND contradiction_reason IS NOT NULL) OR (state <> 'CONTRADICTED' AND contradiction_reason IS NULL)
  ),
  CONSTRAINT buyer_discovery_candidate_facts_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_candidate_facts_key UNIQUE (tenant_id, candidate_id, key)
);
CREATE INDEX buyer_discovery_candidate_facts_candidate_idx ON buyer_discovery_candidate_facts(tenant_id, candidate_id);

CREATE TABLE buyer_discovery_candidate_conflicts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  candidate_id VARCHAR(128) NOT NULL,
  field VARCHAR(128) NOT NULL,
  severity VARCHAR(16) NOT NULL,
  resolution VARCHAR(32) NOT NULL,
  explanation TEXT NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_candidate_conflicts_candidate_fkey
    FOREIGN KEY (tenant_id, candidate_id) REFERENCES buyer_discovery_candidates(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidate_conflicts_severity_valid CHECK (severity IN ('low', 'medium', 'high')),
  CONSTRAINT buyer_discovery_candidate_conflicts_resolution_valid CHECK (resolution IN ('visible', 'needs_enrichment', 'irreconcilable')),
  CONSTRAINT buyer_discovery_candidate_conflicts_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_candidate_conflicts_field_key UNIQUE (tenant_id, candidate_id, field)
);
CREATE INDEX buyer_discovery_candidate_conflicts_candidate_idx ON buyer_discovery_candidate_conflicts(tenant_id, candidate_id);

CREATE TABLE buyer_discovery_candidate_identity_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL, identity_id UUID NOT NULL,
  raw_evidence_id VARCHAR(128) NOT NULL, role "DiscoveryEvidenceRole" NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_candidate_identity_evidence_identity_fkey FOREIGN KEY (tenant_id, identity_id) REFERENCES buyer_discovery_candidate_provider_identities(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidate_identity_evidence_raw_fkey FOREIGN KEY (tenant_id, raw_evidence_id) REFERENCES buyer_discovery_raw_evidence(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidate_identity_evidence_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_candidate_identity_evidence_link_key UNIQUE (tenant_id, identity_id, raw_evidence_id, role)
);
CREATE INDEX buyer_discovery_candidate_identity_evidence_raw_idx ON buyer_discovery_candidate_identity_evidence(tenant_id, raw_evidence_id);

CREATE TABLE buyer_discovery_candidate_fact_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL, fact_id UUID NOT NULL,
  raw_evidence_id VARCHAR(128) NOT NULL, role "DiscoveryEvidenceRole" NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_candidate_fact_evidence_fact_fkey FOREIGN KEY (tenant_id, fact_id) REFERENCES buyer_discovery_candidate_facts(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidate_fact_evidence_raw_fkey FOREIGN KEY (tenant_id, raw_evidence_id) REFERENCES buyer_discovery_raw_evidence(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidate_fact_evidence_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_candidate_fact_evidence_link_key UNIQUE (tenant_id, fact_id, raw_evidence_id, role)
);
CREATE INDEX buyer_discovery_candidate_fact_evidence_raw_idx ON buyer_discovery_candidate_fact_evidence(tenant_id, raw_evidence_id);

CREATE TABLE buyer_discovery_candidate_conflict_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL, conflict_id UUID NOT NULL,
  raw_evidence_id VARCHAR(128) NOT NULL, role "DiscoveryEvidenceRole" NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_candidate_conflict_evidence_conflict_fkey FOREIGN KEY (tenant_id, conflict_id) REFERENCES buyer_discovery_candidate_conflicts(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidate_conflict_evidence_raw_fkey FOREIGN KEY (tenant_id, raw_evidence_id) REFERENCES buyer_discovery_raw_evidence(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidate_conflict_evidence_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_candidate_conflict_evidence_link_key UNIQUE (tenant_id, conflict_id, raw_evidence_id, role)
);
CREATE INDEX buyer_discovery_candidate_conflict_evidence_raw_idx ON buyer_discovery_candidate_conflict_evidence(tenant_id, raw_evidence_id);

CREATE TABLE buyer_discovery_candidate_provenance_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id UUID NOT NULL, candidate_id VARCHAR(128) NOT NULL,
  raw_evidence_id VARCHAR(128) NOT NULL, created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_candidate_provenance_evidence_candidate_fkey FOREIGN KEY (tenant_id, candidate_id) REFERENCES buyer_discovery_candidates(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidate_provenance_evidence_raw_fkey FOREIGN KEY (tenant_id, raw_evidence_id) REFERENCES buyer_discovery_raw_evidence(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_candidate_provenance_evidence_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_candidate_provenance_evidence_link_key UNIQUE (tenant_id, candidate_id, raw_evidence_id)
);
CREATE INDEX buyer_discovery_candidate_provenance_evidence_raw_idx ON buyer_discovery_candidate_provenance_evidence(tenant_id, raw_evidence_id);

CREATE OR REPLACE FUNCTION app_private.reject_immutable_buyer_discovery_change()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER buyer_discovery_raw_evidence_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_raw_evidence FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();
CREATE TRIGGER buyer_discovery_runs_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_runs FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();
CREATE TRIGGER buyer_discovery_run_requests_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_run_requests FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();
CREATE TRIGGER buyer_discovery_run_request_evidence_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_run_request_evidence FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();
CREATE TRIGGER buyer_discovery_candidates_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_candidates FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();
CREATE TRIGGER buyer_discovery_candidate_provider_identities_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_candidate_provider_identities FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();
CREATE TRIGGER buyer_discovery_candidate_facts_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_candidate_facts FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();
CREATE TRIGGER buyer_discovery_candidate_conflicts_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_candidate_conflicts FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();
CREATE TRIGGER buyer_discovery_candidate_identity_evidence_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_candidate_identity_evidence FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();
CREATE TRIGGER buyer_discovery_candidate_fact_evidence_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_candidate_fact_evidence FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();
CREATE TRIGGER buyer_discovery_candidate_conflict_evidence_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_candidate_conflict_evidence FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();
CREATE TRIGGER buyer_discovery_candidate_provenance_evidence_append_only BEFORE UPDATE OR DELETE ON buyer_discovery_candidate_provenance_evidence FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'buyer_discovery_raw_evidence', 'buyer_discovery_runs', 'buyer_discovery_run_requests',
    'buyer_discovery_run_request_evidence', 'buyer_discovery_candidates',
    'buyer_discovery_candidate_provider_identities', 'buyer_discovery_candidate_facts',
    'buyer_discovery_candidate_conflicts', 'buyer_discovery_candidate_identity_evidence',
    'buyer_discovery_candidate_fact_evidence', 'buyer_discovery_candidate_conflict_evidence',
    'buyer_discovery_candidate_provenance_evidence'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_private.current_tenant_id()) WITH CHECK (tenant_id = app_private.current_tenant_id())', table_name);
  END LOOP;
END;
$$;

REVOKE ALL ON buyer_discovery_raw_evidence, buyer_discovery_runs, buyer_discovery_run_requests,
  buyer_discovery_run_request_evidence, buyer_discovery_candidates,
  buyer_discovery_candidate_provider_identities, buyer_discovery_candidate_facts,
  buyer_discovery_candidate_conflicts, buyer_discovery_candidate_identity_evidence,
  buyer_discovery_candidate_fact_evidence, buyer_discovery_candidate_conflict_evidence,
  buyer_discovery_candidate_provenance_evidence FROM aivoya_app, aivoya_worker;
GRANT SELECT, INSERT ON buyer_discovery_raw_evidence, buyer_discovery_runs, buyer_discovery_run_requests,
  buyer_discovery_run_request_evidence, buyer_discovery_candidates,
  buyer_discovery_candidate_provider_identities, buyer_discovery_candidate_facts,
  buyer_discovery_candidate_conflicts, buyer_discovery_candidate_identity_evidence,
  buyer_discovery_candidate_fact_evidence, buyer_discovery_candidate_conflict_evidence,
  buyer_discovery_candidate_provenance_evidence TO aivoya_app;
GRANT SELECT ON buyer_discovery_raw_evidence, buyer_discovery_runs, buyer_discovery_run_requests,
  buyer_discovery_run_request_evidence, buyer_discovery_candidates,
  buyer_discovery_candidate_provider_identities, buyer_discovery_candidate_facts,
  buyer_discovery_candidate_conflicts, buyer_discovery_candidate_identity_evidence,
  buyer_discovery_candidate_fact_evidence, buyer_discovery_candidate_conflict_evidence,
  buyer_discovery_candidate_provenance_evidence TO aivoya_worker;

RESET ROLE;
