SET ROLE aivoya_owner;

CREATE TYPE "IdempotencyStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED');
CREATE TYPE "JobStatus" AS ENUM ('ACCEPTED', 'QUEUED', 'RUNNING', 'SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED');
CREATE TYPE "OutboxDestination" AS ENUM ('QUEUE', 'SYSTEM_EVENT', 'BOTH');
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'CLAIMED', 'DISPATCHED', 'DEAD');

CREATE TABLE idempotency_requests (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  scope VARCHAR(150) NOT NULL,
  idempotency_key_hash CHAR(64) NOT NULL,
  actor_id UUID NOT NULL,
  request_hash CHAR(64) NOT NULL,
  state "IdempotencyStatus" NOT NULL DEFAULT 'IN_PROGRESS',
  status_code INTEGER,
  response_body JSONB,
  response_headers JSONB,
  original_request_id VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMPTZ(6),
  expires_at TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT idempotency_requests_pkey PRIMARY KEY (id),
  CONSTRAINT idempotency_requests_tenant_scope_key UNIQUE (tenant_id, scope, idempotency_key_hash),
  CONSTRAINT idempotency_requests_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE background_jobs (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  type VARCHAR(120) NOT NULL,
  business_key VARCHAR(255) NOT NULL,
  status "JobStatus" NOT NULL DEFAULT 'ACCEPTED',
  generation INTEGER NOT NULL DEFAULT 0,
  resource_version INTEGER NOT NULL DEFAULT 0,
  requested_by_id UUID NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  correlation_id UUID,
  input JSONB NOT NULL,
  result JSONB,
  error_code VARCHAR(100),
  error_message VARCHAR(1000),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  progress INTEGER NOT NULL DEFAULT 0,
  heartbeat_at TIMESTAMPTZ(6),
  started_at TIMESTAMPTZ(6),
  finished_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT background_jobs_pkey PRIMARY KEY (id),
  CONSTRAINT background_jobs_tenant_type_business_key_key UNIQUE (tenant_id, type, business_key),
  CONSTRAINT background_jobs_tenant_id_key UNIQUE (tenant_id, id),
  CONSTRAINT background_jobs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT background_jobs_requested_by_id_fkey FOREIGN KEY (requested_by_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE job_attempts (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  background_job_id UUID NOT NULL,
  generation INTEGER NOT NULL,
  attempt_number INTEGER NOT NULL,
  worker_id VARCHAR(120) NOT NULL,
  started_at TIMESTAMPTZ(6) NOT NULL,
  finished_at TIMESTAMPTZ(6),
  outcome VARCHAR(40),
  error_class VARCHAR(120),
  error_code VARCHAR(100),
  error_message VARCHAR(1000),
  duration_ms INTEGER,
  CONSTRAINT job_attempts_pkey PRIMARY KEY (id),
  CONSTRAINT job_attempts_tenant_job_generation_attempt_key UNIQUE (tenant_id, background_job_id, generation, attempt_number),
  CONSTRAINT job_attempts_tenant_job_fkey FOREIGN KEY (tenant_id, background_job_id) REFERENCES background_jobs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE dead_letter_entries (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  background_job_id UUID NOT NULL,
  generation INTEGER NOT NULL,
  reason_code VARCHAR(100) NOT NULL,
  error_class VARCHAR(120),
  safe_error JSONB NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT dead_letter_entries_pkey PRIMARY KEY (id),
  CONSTRAINT dead_letter_entries_tenant_job_generation_key UNIQUE (tenant_id, background_job_id, generation),
  CONSTRAINT dead_letter_entries_tenant_job_fkey FOREIGN KEY (tenant_id, background_job_id) REFERENCES background_jobs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE echo_job_results (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  background_job_id UUID NOT NULL,
  echoed VARCHAR(4096) NOT NULL,
  completed_at TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT echo_job_results_pkey PRIMARY KEY (id),
  CONSTRAINT echo_job_results_background_job_id_key UNIQUE (background_job_id),
  CONSTRAINT echo_job_results_tenant_job_key UNIQUE (tenant_id, background_job_id),
  CONSTRAINT echo_job_results_tenant_job_fkey FOREIGN KEY (tenant_id, background_job_id) REFERENCES background_jobs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE outbox_events (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  background_job_id UUID,
  destination "OutboxDestination" NOT NULL,
  event_type VARCHAR(160) NOT NULL,
  schema_version INTEGER NOT NULL,
  aggregate_type VARCHAR(100) NOT NULL,
  aggregate_id UUID NOT NULL,
  dedupe_key VARCHAR(255) NOT NULL,
  internal_payload JSONB NOT NULL,
  public_payload JSONB NOT NULL,
  status "OutboxStatus" NOT NULL DEFAULT 'PENDING',
  available_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_owner VARCHAR(120),
  lease_until TIMESTAMPTZ(6),
  last_error VARCHAR(1000),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dispatched_at TIMESTAMPTZ(6),
  CONSTRAINT outbox_events_pkey PRIMARY KEY (id),
  CONSTRAINT outbox_events_tenant_dedupe_key_key UNIQUE (tenant_id, dedupe_key),
  CONSTRAINT outbox_events_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT outbox_events_tenant_job_fkey FOREIGN KEY (tenant_id, background_job_id) REFERENCES background_jobs(tenant_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE system_events (
  stream_id BIGSERIAL NOT NULL,
  event_id UUID NOT NULL DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  visibility VARCHAR(20) NOT NULL,
  target_actor_id UUID,
  name VARCHAR(160) NOT NULL,
  schema_version INTEGER NOT NULL,
  aggregate_type VARCHAR(100) NOT NULL,
  aggregate_id UUID NOT NULL,
  resource_version INTEGER NOT NULL,
  public_payload JSONB NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  correlation_id UUID,
  causation_id UUID,
  actor_id UUID,
  occurred_at TIMESTAMPTZ(6) NOT NULL,
  published_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT system_events_pkey PRIMARY KEY (stream_id),
  CONSTRAINT system_events_event_id_key UNIQUE (event_id),
  CONSTRAINT system_events_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX idempotency_requests_tenant_id_expires_at_idx ON idempotency_requests(tenant_id, expires_at);
CREATE INDEX background_jobs_tenant_id_status_updated_at_idx ON background_jobs(tenant_id, status, updated_at);
CREATE INDEX job_attempts_tenant_id_background_job_id_idx ON job_attempts(tenant_id, background_job_id);
CREATE INDEX dead_letter_entries_tenant_id_created_at_idx ON dead_letter_entries(tenant_id, created_at);
CREATE INDEX echo_job_results_tenant_id_completed_at_idx ON echo_job_results(tenant_id, completed_at);
CREATE INDEX outbox_events_tenant_id_status_available_at_idx ON outbox_events(tenant_id, status, available_at);
CREATE INDEX outbox_events_status_available_at_lease_until_idx ON outbox_events(status, available_at, lease_until);
CREATE INDEX system_events_tenant_id_stream_id_idx ON system_events(tenant_id, stream_id);
CREATE INDEX system_events_tenant_id_expires_at_idx ON system_events(tenant_id, expires_at);
CREATE INDEX system_events_tenant_id_target_actor_id_stream_id_idx ON system_events(tenant_id, target_actor_id, stream_id);

CREATE OR REPLACE FUNCTION app_private.prevent_reliable_record_mutation() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER job_attempts_append_only
BEFORE UPDATE OR DELETE ON job_attempts
FOR EACH ROW EXECUTE FUNCTION app_private.prevent_reliable_record_mutation();

CREATE TRIGGER dead_letter_entries_append_only
BEFORE UPDATE OR DELETE ON dead_letter_entries
FOR EACH ROW EXECUTE FUNCTION app_private.prevent_reliable_record_mutation();

ALTER TABLE idempotency_requests ADD CONSTRAINT idempotency_response_size
  CHECK (response_body IS NULL OR pg_column_size(response_body) <= 65536);
ALTER TABLE background_jobs ADD CONSTRAINT background_jobs_progress_range CHECK (progress BETWEEN 0 AND 100);
ALTER TABLE background_jobs ADD CONSTRAINT background_jobs_attempt_range CHECK (attempt_count >= 0 AND max_attempts BETWEEN 1 AND 20);
ALTER TABLE outbox_events ADD CONSTRAINT outbox_attempts_nonnegative CHECK (attempts >= 0);
ALTER TABLE system_events ADD CONSTRAINT system_events_visibility CHECK (visibility IN ('TENANT', 'ACTOR'));
ALTER TABLE system_events ADD CONSTRAINT system_events_actor_visibility
  CHECK ((visibility = 'ACTOR') = (target_actor_id IS NOT NULL));

ALTER TABLE idempotency_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE background_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE background_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE job_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE dead_letter_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE dead_letter_entries FORCE ROW LEVEL SECURITY;
ALTER TABLE echo_job_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE echo_job_results FORCE ROW LEVEL SECURITY;
ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox_events FORCE ROW LEVEL SECURITY;
ALTER TABLE system_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_events FORCE ROW LEVEL SECURITY;

DO $policies$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'idempotency_requests', 'background_jobs', 'job_attempts',
    'dead_letter_entries', 'echo_job_results', 'outbox_events', 'system_events'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_private.current_tenant_id()) WITH CHECK (tenant_id = app_private.current_tenant_id())',
      table_name
    );
  END LOOP;
END;
$policies$;

REVOKE ALL ON idempotency_requests, background_jobs, job_attempts, dead_letter_entries,
  echo_job_results, outbox_events, system_events FROM aivoya_app, aivoya_worker;
REVOKE ALL ON SEQUENCE system_events_stream_id_seq FROM aivoya_app, aivoya_worker;

GRANT SELECT, INSERT, UPDATE, DELETE ON idempotency_requests, background_jobs, echo_job_results, outbox_events TO aivoya_app;
GRANT SELECT ON job_attempts, dead_letter_entries, system_events TO aivoya_app;
GRANT INSERT ON system_events TO aivoya_app;
GRANT SELECT, INSERT, UPDATE ON background_jobs, echo_job_results, outbox_events TO aivoya_worker;
GRANT SELECT, INSERT ON job_attempts, dead_letter_entries, system_events TO aivoya_worker;
GRANT USAGE, SELECT ON SEQUENCE system_events_stream_id_seq TO aivoya_app, aivoya_worker;

RESET ROLE;

SET ROLE aivoya_owner;

GRANT USAGE ON SCHEMA public TO aivoya_auth_definer;
GRANT SELECT ON tenants TO aivoya_auth_definer;

RESET ROLE;

SET ROLE aivoya_auth_definer;
SET check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.list_active_tenant_ids()
RETURNS TABLE(tenant_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT id
  FROM public.tenants
  WHERE status = 'ACTIVE'
  ORDER BY id
$$;

REVOKE ALL ON FUNCTION app_private.list_active_tenant_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.list_active_tenant_ids() TO aivoya_worker;
RESET check_function_bodies;

RESET ROLE;
