SET ROLE aivoya_owner;

CREATE TYPE "BuyerDiscoveryProviderExecutionState" AS ENUM (
  'SUBMITTING',
  'POLLING',
  'READY',
  'FAILED',
  'TIMED_OUT',
  'SUBMISSION_UNKNOWN'
);

CREATE TABLE buyer_discovery_provider_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  discovery_request_id UUID NOT NULL,
  provider_id VARCHAR(64) NOT NULL,
  provider_request_id VARCHAR(256) NOT NULL,
  request_fingerprint CHAR(64) NOT NULL,
  state "BuyerDiscoveryProviderExecutionState" NOT NULL,
  remote_request_id VARCHAR(256),
  submitted_at TIMESTAMPTZ(6),
  next_poll_at TIMESTAMPTZ(6),
  deadline_at TIMESTAMPTZ(6),
  last_polled_at TIMESTAMPTZ(6),
  poll_count INTEGER NOT NULL DEFAULT 0,
  failure_code VARCHAR(128),
  submission_lease_token UUID,
  submission_lease_expires_at TIMESTAMPTZ(6),
  resource_version INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_provider_executions_tenant_fkey
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_provider_executions_request_fkey
    FOREIGN KEY (tenant_id, discovery_request_id)
    REFERENCES buyer_discovery_requests(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_provider_executions_tenant_id_id_key
    UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_provider_executions_request_key
    UNIQUE (tenant_id, discovery_request_id, provider_request_id),
  CONSTRAINT buyer_discovery_provider_executions_provider_valid
    CHECK (provider_id = 'outscraper'),
  CONSTRAINT buyer_discovery_provider_executions_fingerprint_valid
    CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT buyer_discovery_provider_executions_counters_valid
    CHECK (poll_count >= 0 AND resource_version >= 0),
  CONSTRAINT buyer_discovery_provider_executions_poll_pair_valid
    CHECK (
      (poll_count = 0 AND last_polled_at IS NULL)
      OR (poll_count > 0 AND last_polled_at IS NOT NULL)
    ),
  CONSTRAINT buyer_discovery_provider_executions_lease_pair_valid
    CHECK ((submission_lease_token IS NULL) = (submission_lease_expires_at IS NULL)),
  CONSTRAINT buyer_discovery_provider_executions_failure_code_valid
    CHECK (failure_code IS NULL OR failure_code ~ '^[A-Z][A-Z0-9_]{0,127}$'),
  CONSTRAINT buyer_discovery_provider_executions_state_valid CHECK (
    (
      state = 'SUBMITTING'
      AND remote_request_id IS NULL
      AND submitted_at IS NULL
      AND next_poll_at IS NULL
      AND deadline_at IS NULL
      AND poll_count = 0
      AND failure_code IS NULL
      AND submission_lease_token IS NOT NULL
    )
    OR (
      state = 'POLLING'
      AND remote_request_id IS NOT NULL
      AND submitted_at IS NOT NULL
      AND next_poll_at IS NOT NULL
      AND deadline_at IS NOT NULL
      AND failure_code IS NULL
      AND submission_lease_token IS NULL
    )
    OR (
      state = 'READY'
      AND remote_request_id IS NOT NULL
      AND submitted_at IS NOT NULL
      AND failure_code IS NULL
      AND submission_lease_token IS NULL
    )
    OR (
      state = 'FAILED'
      AND failure_code IS NOT NULL
      AND submission_lease_token IS NULL
      AND ((remote_request_id IS NULL AND submitted_at IS NULL)
        OR (remote_request_id IS NOT NULL AND submitted_at IS NOT NULL))
    )
    OR (
      state = 'TIMED_OUT'
      AND remote_request_id IS NOT NULL
      AND submitted_at IS NOT NULL
      AND deadline_at IS NOT NULL
      AND failure_code IS NOT NULL
      AND submission_lease_token IS NULL
    )
    OR (
      state = 'SUBMISSION_UNKNOWN'
      AND remote_request_id IS NULL
      AND submitted_at IS NULL
      AND failure_code IS NOT NULL
      AND submission_lease_token IS NULL
    )
  )
);

CREATE INDEX buyer_discovery_provider_executions_request_idx
  ON buyer_discovery_provider_executions(tenant_id, discovery_request_id);
CREATE INDEX buyer_discovery_provider_executions_poll_idx
  ON buyer_discovery_provider_executions(tenant_id, state, next_poll_at);

ALTER TABLE buyer_discovery_provider_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE buyer_discovery_provider_executions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON buyer_discovery_provider_executions
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON buyer_discovery_provider_executions FROM aivoya_app, aivoya_worker;
GRANT SELECT, INSERT, UPDATE ON buyer_discovery_provider_executions TO aivoya_worker;

RESET ROLE;
