SET ROLE aivoya_owner;

CREATE TABLE buyer_discovery_requests (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  background_job_id UUID NOT NULL,
  requested_by_id UUID NOT NULL,
  schema_version VARCHAR(64) NOT NULL,
  request_fingerprint CHAR(64) NOT NULL,
  product_qualification_profile_version VARCHAR(128) NOT NULL,
  product_qualification_profile_fingerprint CHAR(64) NOT NULL,
  search_strategy_version VARCHAR(128) NOT NULL,
  search_strategy_fingerprint CHAR(64) NOT NULL,
  requested_at TIMESTAMPTZ(6) NOT NULL,
  provider_plan JSONB NOT NULL,
  trade_timeline JSONB,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_requests_tenant_fkey
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_requests_background_job_fkey
    FOREIGN KEY (tenant_id, background_job_id) REFERENCES background_jobs(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_requests_requested_by_fkey
    FOREIGN KEY (requested_by_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_requests_schema_version_valid
    CHECK (schema_version = 'buyer-discovery/request-v1'),
  CONSTRAINT buyer_discovery_requests_fingerprints_valid CHECK (
    request_fingerprint ~ '^[0-9a-f]{64}$'
    AND product_qualification_profile_fingerprint ~ '^[0-9a-f]{64}$'
    AND search_strategy_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT buyer_discovery_requests_provider_plan_valid CHECK (jsonb_typeof(provider_plan) = 'array'),
  CONSTRAINT buyer_discovery_requests_trade_timeline_valid CHECK (
    trade_timeline IS NULL OR jsonb_typeof(trade_timeline) = 'object'
  ),
  CONSTRAINT buyer_discovery_requests_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_requests_background_job_key UNIQUE (tenant_id, background_job_id)
);

CREATE INDEX buyer_discovery_requests_requested_idx
  ON buyer_discovery_requests(tenant_id, requested_at DESC, id DESC);

CREATE TRIGGER buyer_discovery_requests_append_only
BEFORE UPDATE OR DELETE ON buyer_discovery_requests
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();

ALTER TABLE buyer_discovery_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE buyer_discovery_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON buyer_discovery_requests
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON buyer_discovery_requests FROM aivoya_app, aivoya_worker;
GRANT SELECT, INSERT ON buyer_discovery_requests TO aivoya_app;
GRANT SELECT ON buyer_discovery_requests TO aivoya_worker;

ALTER TABLE buyer_discovery_runs
  ADD COLUMN discovery_request_id UUID,
  ADD CONSTRAINT buyer_discovery_runs_request_fkey
    FOREIGN KEY (tenant_id, discovery_request_id)
    REFERENCES buyer_discovery_requests(tenant_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT buyer_discovery_runs_request_key UNIQUE (tenant_id, discovery_request_id);

RESET ROLE;
