ALTER TABLE buyer_discovery_provider_executions
  DROP CONSTRAINT buyer_discovery_provider_executions_request_key;

ALTER TABLE buyer_discovery_provider_executions
  ADD CONSTRAINT buyer_discovery_provider_executions_request_key
  UNIQUE (tenant_id, discovery_request_id, provider_id, provider_request_id);

ALTER TABLE buyer_discovery_provider_executions
  DROP CONSTRAINT buyer_discovery_provider_executions_provider_valid;

ALTER TABLE buyer_discovery_provider_executions
  ADD CONSTRAINT buyer_discovery_provider_executions_provider_valid
  CHECK (provider_id IN ('outscraper', 'apollo_organizations'));
