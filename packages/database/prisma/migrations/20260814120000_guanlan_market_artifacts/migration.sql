SET ROLE aivoya_owner;

CREATE TABLE guanlan_market_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  evidence_id VARCHAR(256) NOT NULL,
  evidence_fingerprint CHAR(64) NOT NULL,
  canonical_json JSONB NOT NULL,
  source_identity JSONB NOT NULL,
  producer_agent_run_id UUID,
  producer_agent_skill_run_id UUID,
  producer_artifact_row_id UUID,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT guanlan_market_evidence_fingerprint_check CHECK (evidence_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT guanlan_market_evidence_producer_check CHECK (
    (producer_agent_run_id IS NULL AND producer_agent_skill_run_id IS NULL AND producer_artifact_row_id IS NULL)
    OR (producer_agent_run_id IS NOT NULL AND producer_agent_skill_run_id IS NOT NULL AND producer_artifact_row_id IS NOT NULL)
  ),
  CONSTRAINT guanlan_market_evidence_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_market_evidence_run_fkey FOREIGN KEY (tenant_id, producer_agent_run_id) REFERENCES agent_runs_legacy(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_market_evidence_skill_fkey FOREIGN KEY (tenant_id, producer_agent_run_id, producer_agent_skill_run_id) REFERENCES agent_skill_runs(tenant_id, agent_run_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_market_evidence_artifact_fkey FOREIGN KEY (tenant_id, producer_agent_run_id, producer_agent_skill_run_id, producer_artifact_row_id) REFERENCES agent_artifacts(tenant_id, agent_run_id, agent_skill_run_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_market_evidence_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT guanlan_market_evidence_logical_key UNIQUE (tenant_id, evidence_id)
);
CREATE INDEX guanlan_market_evidence_producer_idx ON guanlan_market_evidence(tenant_id, producer_agent_run_id, producer_agent_skill_run_id);

CREATE TABLE guanlan_market_brief_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  product_id UUID NOT NULL,
  brief_version VARCHAR(128) NOT NULL,
  schema_version VARCHAR(128) NOT NULL,
  native_fingerprint CHAR(64) NOT NULL,
  content_fingerprint CHAR(64) NOT NULL,
  canonical_json JSONB NOT NULL,
  evidence_lineage JSONB NOT NULL,
  profile_version_id UUID NOT NULL,
  agent_run_id UUID NOT NULL,
  agent_skill_run_id UUID NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT guanlan_market_briefs_fingerprint_check CHECK (native_fingerprint ~ '^[0-9a-f]{64}$' AND content_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT guanlan_market_briefs_lineage_check CHECK (jsonb_typeof(evidence_lineage) = 'array'),
  CONSTRAINT guanlan_market_briefs_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_market_briefs_product_fkey FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_market_briefs_profile_fkey FOREIGN KEY (tenant_id, profile_version_id) REFERENCES product_qualification_profile_versions(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_market_briefs_run_fkey FOREIGN KEY (tenant_id, agent_run_id) REFERENCES agent_runs_legacy(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_market_briefs_skill_fkey FOREIGN KEY (tenant_id, agent_run_id, agent_skill_run_id) REFERENCES agent_skill_runs(tenant_id, agent_run_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_market_briefs_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT guanlan_market_briefs_logical_key UNIQUE (tenant_id, product_id, brief_version)
);
CREATE INDEX guanlan_market_briefs_producer_idx ON guanlan_market_brief_versions(tenant_id, agent_run_id, agent_skill_run_id);

CREATE TABLE guanlan_buyer_search_strategy_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  product_id UUID NOT NULL,
  strategy_version VARCHAR(128) NOT NULL,
  schema_version VARCHAR(128) NOT NULL,
  native_fingerprint CHAR(64) NOT NULL,
  content_fingerprint CHAR(64) NOT NULL,
  canonical_json JSONB NOT NULL,
  evidence_lineage JSONB NOT NULL,
  profile_version_id UUID NOT NULL,
  market_brief_version_id UUID NOT NULL,
  agent_run_id UUID NOT NULL,
  agent_skill_run_id UUID NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT guanlan_strategies_fingerprint_check CHECK (native_fingerprint ~ '^[0-9a-f]{64}$' AND content_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT guanlan_strategies_lineage_check CHECK (jsonb_typeof(evidence_lineage) = 'array'),
  CONSTRAINT guanlan_strategies_tenant_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_strategies_product_fkey FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_strategies_profile_fkey FOREIGN KEY (tenant_id, profile_version_id) REFERENCES product_qualification_profile_versions(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_strategies_brief_fkey FOREIGN KEY (tenant_id, market_brief_version_id) REFERENCES guanlan_market_brief_versions(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_strategies_run_fkey FOREIGN KEY (tenant_id, agent_run_id) REFERENCES agent_runs_legacy(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_strategies_skill_fkey FOREIGN KEY (tenant_id, agent_run_id, agent_skill_run_id) REFERENCES agent_skill_runs(tenant_id, agent_run_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT guanlan_strategies_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT guanlan_strategies_logical_key UNIQUE (tenant_id, product_id, strategy_version)
);
CREATE INDEX guanlan_strategies_brief_idx ON guanlan_buyer_search_strategy_versions(tenant_id, market_brief_version_id);
CREATE INDEX guanlan_strategies_producer_idx ON guanlan_buyer_search_strategy_versions(tenant_id, agent_run_id, agent_skill_run_id);

CREATE TRIGGER guanlan_market_evidence_append_only BEFORE UPDATE OR DELETE ON guanlan_market_evidence FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();
CREATE TRIGGER guanlan_market_briefs_append_only BEFORE UPDATE OR DELETE ON guanlan_market_brief_versions FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();
CREATE TRIGGER guanlan_strategies_append_only BEFORE UPDATE OR DELETE ON guanlan_buyer_search_strategy_versions FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();

ALTER TABLE guanlan_market_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE guanlan_market_evidence FORCE ROW LEVEL SECURITY;
ALTER TABLE guanlan_market_brief_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE guanlan_market_brief_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE guanlan_buyer_search_strategy_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE guanlan_buyer_search_strategy_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON guanlan_market_evidence USING (tenant_id = app_private.current_tenant_id()) WITH CHECK (tenant_id = app_private.current_tenant_id());
CREATE POLICY tenant_isolation ON guanlan_market_brief_versions USING (tenant_id = app_private.current_tenant_id()) WITH CHECK (tenant_id = app_private.current_tenant_id());
CREATE POLICY tenant_isolation ON guanlan_buyer_search_strategy_versions USING (tenant_id = app_private.current_tenant_id()) WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON guanlan_market_evidence, guanlan_market_brief_versions, guanlan_buyer_search_strategy_versions FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT SELECT ON guanlan_market_evidence, guanlan_market_brief_versions, guanlan_buyer_search_strategy_versions TO aivoya_app;
GRANT SELECT, INSERT ON guanlan_market_evidence, guanlan_market_brief_versions, guanlan_buyer_search_strategy_versions TO aivoya_worker;

RESET ROLE;
