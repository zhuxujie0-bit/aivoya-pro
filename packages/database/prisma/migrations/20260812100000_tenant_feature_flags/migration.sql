SET ROLE aivoya_owner;

CREATE TABLE tenant_feature_flags (
  tenant_id UUID NOT NULL,
  key VARCHAR(96) NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT tenant_feature_flags_pkey PRIMARY KEY (tenant_id, key),
  CONSTRAINT tenant_feature_flags_tenant_fkey
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT
);

ALTER TABLE tenant_feature_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_feature_flags FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_feature_flags
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON tenant_feature_flags FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT SELECT ON tenant_feature_flags TO aivoya_worker;

RESET ROLE;
