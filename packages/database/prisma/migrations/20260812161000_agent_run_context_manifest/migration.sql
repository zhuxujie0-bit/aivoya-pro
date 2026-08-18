SET ROLE aivoya_owner;

CREATE TABLE agent_run_context_manifests (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  run_id UUID NOT NULL,
  context_key VARCHAR(160) NOT NULL,
  manifest JSONB NOT NULL,
  manifest_hash CHAR(64) NOT NULL,
  captured_at TIMESTAMPTZ(6) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agent_run_context_manifests_pkey PRIMARY KEY (id),
  CONSTRAINT agent_run_context_manifest_hash_check CHECK (manifest_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT agent_run_context_manifest_json_check CHECK (jsonb_typeof(manifest) = 'object')
);

CREATE UNIQUE INDEX agent_run_context_manifests_tenant_id_id_key
  ON agent_run_context_manifests(tenant_id, id);
CREATE UNIQUE INDEX agent_run_context_manifests_identity_key
  ON agent_run_context_manifests(tenant_id, run_id, context_key);
CREATE INDEX agent_run_context_manifests_time_idx
  ON agent_run_context_manifests(tenant_id, run_id, captured_at);

ALTER TABLE agent_run_context_manifests ADD CONSTRAINT agent_run_context_manifests_tenant_fkey
  FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE agent_run_context_manifests ADD CONSTRAINT agent_run_context_manifests_run_fkey
  FOREIGN KEY (tenant_id, run_id) REFERENCES agent_runs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE agent_run_context_manifests ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_run_context_manifests FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_run_context_manifests_isolation ON agent_run_context_manifests
  USING (
    tenant_id = app_private.current_tenant_id()
    AND EXISTS (
      SELECT 1 FROM agent_runs ar
      WHERE ar.tenant_id = agent_run_context_manifests.tenant_id
        AND ar.id = agent_run_context_manifests.run_id
        AND ar.agent_id = app_private.current_agent_id()
    )
  )
  WITH CHECK (
    tenant_id = app_private.current_tenant_id()
    AND EXISTS (
      SELECT 1 FROM agent_runs ar
      WHERE ar.tenant_id = agent_run_context_manifests.tenant_id
        AND ar.id = agent_run_context_manifests.run_id
        AND ar.agent_id = app_private.current_agent_id()
    )
  );

CREATE TRIGGER agent_run_context_manifests_update_delete_rejected
BEFORE UPDATE OR DELETE ON agent_run_context_manifests
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();

GRANT SELECT, INSERT ON agent_run_context_manifests TO aivoya_worker;

RESET ROLE;
