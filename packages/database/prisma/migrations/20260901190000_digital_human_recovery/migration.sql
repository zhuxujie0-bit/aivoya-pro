SET ROLE aivoya_owner;

CREATE UNIQUE INDEX "generation_records_tenant_id_id_background_job_id_key"
  ON "generation_records"("tenant_id", "id", "background_job_id");

CREATE TABLE "digital_human_recoveries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "generation_record_id" UUID NOT NULL,
  "background_job_id" UUID NOT NULL,
  "job_generation" INTEGER NOT NULL,
  "submitted_attempt_number" INTEGER NOT NULL,
  "provider_id" VARCHAR(64) NOT NULL,
  "provider_operation_id" VARCHAR(256) NOT NULL,
  "schema_version" VARCHAR(64) NOT NULL,
  "recovery_state" JSONB NOT NULL,
  "recovery_state_hash" CHAR(64) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "digital_human_recoveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "digital_human_recoveries_counters_check" CHECK (
    "job_generation" >= 0 AND "submitted_attempt_number" > 0
  ),
  CONSTRAINT "digital_human_recoveries_provider_check" CHECK (
    "provider_id" = 'heygen'
    AND "provider_operation_id" ~ '^[A-Za-z0-9_-]{1,256}$'
  ),
  CONSTRAINT "digital_human_recoveries_hash_check" CHECK (
    "recovery_state_hash" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "digital_human_recoveries_state_check" CHECK (
    "schema_version" = 'digital-human-recovery/1'
    AND jsonb_typeof("recovery_state") = 'object'
    AND "recovery_state"->>'schemaVersion' = "schema_version"
    AND "recovery_state"->>'tenantId' = "tenant_id"::text
    AND "recovery_state"->>'videoId' = "provider_operation_id"
    AND "recovery_state"->>'submittedAttemptNumber' = "submitted_attempt_number"::text
    AND "recovery_state"#>>'{executionBinding,jobId}' = "background_job_id"::text
    AND "recovery_state"#>>'{executionBinding,generationRecordId}' = "generation_record_id"::text
    AND "recovery_state"#>>'{executionBinding,generation}' = "job_generation"::text
    AND "recovery_state"#>>'{provenance,render,providerId}' = "provider_id"
    AND "recovery_state"#>>'{provenance,render,videoId}' = "provider_operation_id"
  ),
  CONSTRAINT "digital_human_recoveries_tenant_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "digital_human_recoveries_generation_fkey"
    FOREIGN KEY ("tenant_id", "generation_record_id", "background_job_id")
    REFERENCES "generation_records"("tenant_id", "id", "background_job_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "digital_human_recoveries_job_fkey"
    FOREIGN KEY ("tenant_id", "background_job_id")
    REFERENCES "background_jobs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "digital_human_recoveries_tenant_id_id_key"
  ON "digital_human_recoveries"("tenant_id", "id");
CREATE UNIQUE INDEX "digital_human_recoveries_generation_key"
  ON "digital_human_recoveries"("tenant_id", "generation_record_id", "job_generation");
CREATE UNIQUE INDEX "digital_human_recoveries_job_key"
  ON "digital_human_recoveries"("tenant_id", "background_job_id", "job_generation");
CREATE UNIQUE INDEX "digital_human_recoveries_provider_operation_key"
  ON "digital_human_recoveries"("tenant_id", "provider_id", "provider_operation_id");
CREATE INDEX "digital_human_recoveries_attempt_idx"
  ON "digital_human_recoveries"("tenant_id", "background_job_id", "job_generation", "submitted_attempt_number");

CREATE FUNCTION app_private.guard_digital_human_recovery_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.generation_records AS generation
    JOIN public.background_jobs AS job
      ON job.tenant_id = generation.tenant_id
      AND job.id = generation.background_job_id
    WHERE generation.tenant_id = NEW.tenant_id
      AND generation.id = NEW.generation_record_id
      AND job.id = NEW.background_job_id
      AND job.generation = NEW.job_generation
      AND job.attempt_count = NEW.submitted_attempt_number
      AND job.status = 'RUNNING'
  ) THEN
    RAISE EXCEPTION 'digital human recovery execution fence lost' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER digital_human_recoveries_insert_fence
BEFORE INSERT ON "digital_human_recoveries"
FOR EACH ROW EXECUTE FUNCTION app_private.guard_digital_human_recovery_insert();

CREATE TRIGGER digital_human_recoveries_append_only
BEFORE UPDATE OR DELETE ON "digital_human_recoveries"
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();

ALTER TABLE "digital_human_recoveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "digital_human_recoveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "digital_human_recoveries"
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON "digital_human_recoveries" FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT SELECT, INSERT ON "digital_human_recoveries" TO aivoya_worker;

RESET ROLE;
