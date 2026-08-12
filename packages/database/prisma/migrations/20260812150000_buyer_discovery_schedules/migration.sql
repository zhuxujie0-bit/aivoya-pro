SET ROLE aivoya_owner;

CREATE TYPE "BuyerDiscoveryScheduleStatus" AS ENUM ('ACTIVE', 'PAUSED', 'DISABLED', 'COMPLETED');
CREATE TYPE "BuyerDiscoveryScheduleKind" AS ENUM ('ONCE', 'DAILY', 'WEEKLY');
CREATE TYPE "BuyerDiscoveryScheduleOccurrenceOutcome" AS ENUM (
  'ADMITTED', 'SKIPPED_CAPACITY', 'SKIPPED_RATE_LIMIT'
);

CREATE TABLE buyer_discovery_schedules (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  created_by_id UUID NOT NULL,
  status "BuyerDiscoveryScheduleStatus" NOT NULL DEFAULT 'ACTIVE',
  schedule_kind "BuyerDiscoveryScheduleKind" NOT NULL,
  definition JSONB NOT NULL,
  definition_fingerprint CHAR(64) NOT NULL,
  request_template JSONB NOT NULL,
  request_template_fingerprint CHAR(64) NOT NULL,
  max_attempts INTEGER NOT NULL,
  next_occurrence_at TIMESTAMPTZ(6),
  last_occurrence_at TIMESTAMPTZ(6),
  revision INTEGER NOT NULL DEFAULT 0,
  pause_code VARCHAR(64),
  lease_owner VARCHAR(120),
  lease_token UUID,
  lease_until TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_schedules_tenant_fkey
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_schedules_creator_fkey
    FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_schedules_creator_membership_fkey
    FOREIGN KEY (tenant_id, created_by_id) REFERENCES memberships(tenant_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_schedules_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_schedules_definition_valid CHECK (
    jsonb_typeof(definition) = 'object'
    AND definition ->> 'kind' = schedule_kind::text
  ),
  CONSTRAINT buyer_discovery_schedules_request_template_valid
    CHECK (jsonb_typeof(request_template) = 'object'),
  CONSTRAINT buyer_discovery_schedules_fingerprints_valid CHECK (
    definition_fingerprint ~ '^[0-9a-f]{64}$'
    AND request_template_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT buyer_discovery_schedules_attempts_valid CHECK (max_attempts BETWEEN 1 AND 20),
  CONSTRAINT buyer_discovery_schedules_revision_valid CHECK (revision >= 0),
  CONSTRAINT buyer_discovery_schedules_lease_valid CHECK (
    (lease_owner IS NULL AND lease_token IS NULL AND lease_until IS NULL)
    OR (lease_owner IS NOT NULL AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
  ),
  CONSTRAINT buyer_discovery_schedules_next_occurrence_valid CHECK (
    (status = 'ACTIVE' AND next_occurrence_at IS NOT NULL)
    OR status = 'PAUSED'
    OR (status IN ('DISABLED', 'COMPLETED') AND next_occurrence_at IS NULL)
  )
);

CREATE TABLE buyer_discovery_schedule_occurrences (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  schedule_id UUID NOT NULL,
  revision INTEGER NOT NULL,
  scheduled_for TIMESTAMPTZ(6) NOT NULL,
  outcome "BuyerDiscoveryScheduleOccurrenceOutcome" NOT NULL,
  admitted_discovery_request_id UUID,
  admitted_background_job_id UUID,
  definition_fingerprint CHAR(64) NOT NULL,
  request_template_fingerprint CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT buyer_discovery_schedule_occurrences_tenant_fkey
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_schedule_occurrences_schedule_fkey
    FOREIGN KEY (tenant_id, schedule_id)
    REFERENCES buyer_discovery_schedules(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_schedule_occurrences_request_fkey
    FOREIGN KEY (tenant_id, admitted_discovery_request_id)
    REFERENCES buyer_discovery_requests(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_schedule_occurrences_job_fkey
    FOREIGN KEY (tenant_id, admitted_background_job_id)
    REFERENCES background_jobs(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT buyer_discovery_schedule_occurrences_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT buyer_discovery_schedule_occurrences_schedule_instant_key
    UNIQUE (tenant_id, schedule_id, scheduled_for),
  CONSTRAINT buyer_discovery_schedule_occurrences_request_key
    UNIQUE (tenant_id, admitted_discovery_request_id),
  CONSTRAINT buyer_discovery_schedule_occurrences_job_key
    UNIQUE (tenant_id, admitted_background_job_id),
  CONSTRAINT buyer_discovery_schedule_occurrences_revision_valid CHECK (revision >= 0),
  CONSTRAINT buyer_discovery_schedule_occurrences_fingerprints_valid CHECK (
    definition_fingerprint ~ '^[0-9a-f]{64}$'
    AND request_template_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT buyer_discovery_schedule_occurrences_outcome_references_valid CHECK (
    (outcome = 'ADMITTED'
      AND admitted_discovery_request_id IS NOT NULL
      AND admitted_background_job_id IS NOT NULL)
    OR (outcome IN ('SKIPPED_CAPACITY', 'SKIPPED_RATE_LIMIT')
      AND admitted_discovery_request_id IS NULL
      AND admitted_background_job_id IS NULL)
  )
);

CREATE INDEX buyer_discovery_schedules_tenant_status_due_idx
  ON buyer_discovery_schedules(tenant_id, status, next_occurrence_at);
CREATE INDEX buyer_discovery_schedules_due_idx
  ON buyer_discovery_schedules(status, next_occurrence_at, lease_until);
CREATE INDEX buyer_discovery_schedule_occurrences_history_idx
  ON buyer_discovery_schedule_occurrences(tenant_id, schedule_id, scheduled_for DESC);

CREATE OR REPLACE FUNCTION app_private.reject_buyer_discovery_schedule_occurrence_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'buyer_discovery_schedule_occurrences is immutable' USING ERRCODE = '55000';
END;
$$;

REVOKE ALL ON FUNCTION app_private.reject_buyer_discovery_schedule_occurrence_mutation() FROM PUBLIC;

CREATE TRIGGER buyer_discovery_schedule_occurrences_immutable
BEFORE UPDATE OR DELETE ON buyer_discovery_schedule_occurrences
FOR EACH ROW EXECUTE FUNCTION app_private.reject_buyer_discovery_schedule_occurrence_mutation();

ALTER TABLE buyer_discovery_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE buyer_discovery_schedules FORCE ROW LEVEL SECURITY;
ALTER TABLE buyer_discovery_schedule_occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE buyer_discovery_schedule_occurrences FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON buyer_discovery_schedules
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());
CREATE POLICY tenant_isolation ON buyer_discovery_schedule_occurrences
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON buyer_discovery_schedules, buyer_discovery_schedule_occurrences
  FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT SELECT, INSERT, UPDATE ON buyer_discovery_schedules TO aivoya_app;
GRANT SELECT, INSERT ON buyer_discovery_schedule_occurrences TO aivoya_app;
GRANT SELECT ON buyer_discovery_schedules, buyer_discovery_schedule_occurrences TO aivoya_worker;

RESET ROLE;
