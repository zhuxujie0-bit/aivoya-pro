SET ROLE aivoya_owner;

-- The first migration predates Prisma's 63-byte PostgreSQL constraint-name
-- limit. Normalize its existing foreign-key names to the concise names mapped
-- by the schema, using definitions rather than truncated catalog names.
DO $$
DECLARE item RECORD;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('search_orchestration_shadow_runs', 'sosr_tenant_fkey', 'FOREIGN KEY (tenant_id) REFERENCES tenants%'),
      ('search_orchestration_shadow_provider_attempts', 'sospa_tenant_fkey', 'FOREIGN KEY (tenant_id) REFERENCES tenants%'),
      ('search_orchestration_shadow_provider_attempts', 'sospa_run_fkey', 'FOREIGN KEY (tenant_id, shadow_run_id) REFERENCES search_orchestration_shadow_runs%'),
      ('search_orchestration_shadow_raw_evidence_references', 'sosrer_tenant_fkey', 'FOREIGN KEY (tenant_id) REFERENCES tenants%'),
      ('search_orchestration_shadow_raw_evidence_references', 'sosrer_run_fkey', 'FOREIGN KEY (tenant_id, shadow_run_id) REFERENCES search_orchestration_shadow_runs%'),
      ('search_orchestration_shadow_entity_resolution_decisions', 'soserd_tenant_fkey', 'FOREIGN KEY (tenant_id) REFERENCES tenants%'),
      ('search_orchestration_shadow_entity_resolution_decisions', 'soserd_run_fkey', 'FOREIGN KEY (tenant_id, shadow_run_id) REFERENCES search_orchestration_shadow_runs%'),
      ('search_orchestration_shadow_trade_snapshots', 'sosts_tenant_fkey', 'FOREIGN KEY (tenant_id) REFERENCES tenants%'),
      ('search_orchestration_shadow_trade_snapshots', 'sosts_run_fkey', 'FOREIGN KEY (tenant_id, shadow_run_id) REFERENCES search_orchestration_shadow_runs%'),
      ('search_orchestration_shadow_legacy_comparison_results', 'soslcr_tenant_fkey', 'FOREIGN KEY (tenant_id) REFERENCES tenants%'),
      ('search_orchestration_shadow_legacy_comparison_results', 'soslcr_run_fkey', 'FOREIGN KEY (tenant_id, shadow_run_id) REFERENCES search_orchestration_shadow_runs%')
    ) AS entries(table_name, new_name, definition_pattern)
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = item.table_name::regclass AND conname = item.new_name
    ) THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', item.table_name, (
      SELECT conname FROM pg_constraint
      WHERE conrelid = item.table_name::regclass AND contype = 'f'
        AND pg_get_constraintdef(oid) LIKE item.definition_pattern
      LIMIT 1
    ), item.new_name);
  END LOOP;
END;
$$;

DO $$
DECLARE item RECORD;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('search_orchestration_shadow_runs', 'sosr_tenant_id_id_key', 'UNIQUE (tenant_id, id)'),
      ('search_orchestration_shadow_runs', 'sosr_job_identity_key', 'UNIQUE (tenant_id, job_id, id)'),
      ('search_orchestration_shadow_provider_attempts', 'sospa_tenant_id_id_key', 'UNIQUE (tenant_id, id)'),
      ('search_orchestration_shadow_provider_attempts', 'sospa_identity_key', 'UNIQUE (tenant_id, shadow_run_id, provider_id, provider_request_id)'),
      ('search_orchestration_shadow_raw_evidence_references', 'sosrer_tenant_id_id_key', 'UNIQUE (tenant_id, id)'),
      ('search_orchestration_shadow_raw_evidence_references', 'sosrer_identity_key', 'UNIQUE (tenant_id, shadow_run_id, provider_id, provider_request_id, canonical_evidence_id)'),
      ('search_orchestration_shadow_entity_resolution_decisions', 'soserd_tenant_id_id_key', 'UNIQUE (tenant_id, id)'),
      ('search_orchestration_shadow_entity_resolution_decisions', 'soserd_identity_key', 'UNIQUE (tenant_id, shadow_run_id, provider_id, provider_request_id, decision_key)'),
      ('search_orchestration_shadow_trade_snapshots', 'sosts_tenant_id_id_key', 'UNIQUE (tenant_id, id)'),
      ('search_orchestration_shadow_trade_snapshots', 'sosts_identity_key', 'UNIQUE (tenant_id, shadow_run_id, provider_id, provider_request_id, company_id, evaluated_at)'),
      ('search_orchestration_shadow_legacy_comparison_results', 'soslcr_tenant_id_id_key', 'UNIQUE (tenant_id, id)'),
      ('search_orchestration_shadow_legacy_comparison_results', 'soslcr_identity_key', 'UNIQUE (tenant_id, shadow_run_id, provider_id, provider_request_id, comparison_key)')
    ) AS entries(table_name, new_name, definition)
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = item.table_name::regclass AND conname = item.new_name
    ) THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', item.table_name, (
      SELECT conname FROM pg_constraint
      WHERE conrelid = item.table_name::regclass AND contype = 'u'
        AND pg_get_constraintdef(oid) = item.definition
      LIMIT 1
    ), item.new_name);
  END LOOP;
END;
$$;

ALTER TABLE search_orchestration_shadow_runs
  ADD COLUMN payload_fingerprint CHAR(64) NOT NULL DEFAULT '0000000000000000000000000000000000000000000000000000000000000000';

ALTER TABLE search_orchestration_shadow_runs
  ADD CONSTRAINT search_orchestration_shadow_runs_payload_fingerprint_valid
    CHECK (payload_fingerprint ~ '^[0-9a-f]{64}$');

-- A fixed sentinel adds the new column atomically without scanning or updating
-- tenant rows under forced RLS. The store always writes a real canonical
-- fingerprint; any legacy sentinel row therefore fails replay closed.
ALTER TABLE search_orchestration_shadow_runs
  ALTER COLUMN payload_fingerprint DROP DEFAULT;

ALTER TABLE search_orchestration_shadow_raw_evidence_references
  ADD CONSTRAINT sosrer_attempt_fkey
  FOREIGN KEY (tenant_id, shadow_run_id, provider_id, provider_request_id)
  REFERENCES search_orchestration_shadow_provider_attempts(tenant_id, shadow_run_id, provider_id, provider_request_id)
  ON DELETE RESTRICT;

ALTER TABLE search_orchestration_shadow_entity_resolution_decisions
  ADD CONSTRAINT soserd_attempt_fkey
  FOREIGN KEY (tenant_id, shadow_run_id, provider_id, provider_request_id)
  REFERENCES search_orchestration_shadow_provider_attempts(tenant_id, shadow_run_id, provider_id, provider_request_id)
  ON DELETE RESTRICT;

ALTER TABLE search_orchestration_shadow_trade_snapshots
  ADD CONSTRAINT sosts_attempt_fkey
  FOREIGN KEY (tenant_id, shadow_run_id, provider_id, provider_request_id)
  REFERENCES search_orchestration_shadow_provider_attempts(tenant_id, shadow_run_id, provider_id, provider_request_id)
  ON DELETE RESTRICT;

ALTER TABLE search_orchestration_shadow_legacy_comparison_results
  ADD CONSTRAINT soslcr_attempt_fkey
  FOREIGN KEY (tenant_id, shadow_run_id, provider_id, provider_request_id)
  REFERENCES search_orchestration_shadow_provider_attempts(tenant_id, shadow_run_id, provider_id, provider_request_id)
  ON DELETE RESTRICT;

RESET ROLE;
