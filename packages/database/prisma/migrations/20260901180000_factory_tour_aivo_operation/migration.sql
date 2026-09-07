SET ROLE aivoya_owner;

ALTER TABLE "generation_records"
  ADD COLUMN "provider_operation_id" VARCHAR(512),
  ADD COLUMN "provider_request_key_hash" CHAR(64),
  ADD COLUMN "provider_request_fingerprint" CHAR(64),
  ADD COLUMN "provider_profile_version" VARCHAR(128),
  ADD CONSTRAINT "generation_records_provider_operation_tuple_check" CHECK (
    (
      provider_operation_id IS NULL
      AND provider_request_key_hash IS NULL
      AND provider_request_fingerprint IS NULL
      AND provider_profile_version IS NULL
    )
    OR (
      provider_operation_id IS NOT NULL
      AND btrim(provider_operation_id) <> ''
      AND provider_request_key_hash ~ '^[0-9a-f]{64}$'
      AND provider_request_fingerprint ~ '^[0-9a-f]{64}$'
      AND provider_profile_version IS NOT NULL
      AND btrim(provider_profile_version) <> ''
    )
  );

CREATE UNIQUE INDEX "generation_records_provider_operation_key"
  ON "generation_records"("tenant_id", "provider_key", "provider_operation_id");

CREATE OR REPLACE FUNCTION app_private.enforce_generation_record_lifecycle() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.provider_operation_id IS NOT NULL
      OR NEW.provider_request_key_hash IS NOT NULL
      OR NEW.provider_request_fingerprint IS NOT NULL
      OR NEW.provider_profile_version IS NOT NULL THEN
      RAISE EXCEPTION 'provider operation tuple must be empty on insert' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;

  IF ROW(
    NEW.id, NEW.tenant_id, NEW.background_job_id, NEW.purpose,
    NEW.prompt_template_key, NEW.prompt_template_version,
    NEW.request_hash, NEW.request_snapshot, NEW.reserved_units,
    NEW.created_by_id, NEW.created_at
  ) IS DISTINCT FROM ROW(
    OLD.id, OLD.tenant_id, OLD.background_job_id, OLD.purpose,
    OLD.prompt_template_key, OLD.prompt_template_version,
    OLD.request_hash, OLD.request_snapshot, OLD.reserved_units,
    OLD.created_by_id, OLD.created_at
  ) THEN
    RAISE EXCEPTION 'generation request and provenance fields are immutable' USING ERRCODE = '55000';
  END IF;

  IF ROW(
    NEW.provider_operation_id,
    NEW.provider_request_key_hash,
    NEW.provider_request_fingerprint,
    NEW.provider_profile_version
  ) IS DISTINCT FROM ROW(
    OLD.provider_operation_id,
    OLD.provider_request_key_hash,
    OLD.provider_request_fingerprint,
    OLD.provider_profile_version
  ) THEN
    IF OLD.provider_operation_id IS NOT NULL
      OR OLD.provider_request_key_hash IS NOT NULL
      OR OLD.provider_request_fingerprint IS NOT NULL
      OR OLD.provider_profile_version IS NOT NULL THEN
      RAISE EXCEPTION 'provider operation tuple is immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.status <> 'RUNNING' OR NEW.status <> 'RUNNING' THEN
      RAISE EXCEPTION 'provider operation tuple can only be recorded while RUNNING' USING ERRCODE = '55000';
    END IF;
    IF NEW.provider_operation_id IS NULL
      OR NEW.provider_request_key_hash IS NULL
      OR NEW.provider_request_fingerprint IS NULL
      OR NEW.provider_profile_version IS NULL THEN
      RAISE EXCEPTION 'provider operation tuple must be recorded atomically' USING ERRCODE = '55000';
    END IF;
  END IF;

  IF NOT (
    (OLD.status = 'PENDING' AND NEW.status IN ('RUNNING', 'FAILED'))
    OR (OLD.status = 'RUNNING' AND NEW.status IN ('RUNNING', 'SUCCEEDED', 'FAILED'))
    OR (OLD.status = 'FAILED' AND NEW.status = 'RUNNING')
  ) THEN
    RAISE EXCEPTION 'invalid generation status transition: % -> %', OLD.status, NEW.status USING ERRCODE = '55000';
  END IF;

  IF NEW.status = 'RUNNING' AND (
    NEW.provider_key IS NULL OR btrim(NEW.provider_key) = ''
    OR NEW.model IS NULL OR btrim(NEW.model) = ''
    OR NEW.started_at IS NULL OR NEW.completed_at IS NOT NULL OR NEW.error_code IS NOT NULL
    OR NEW.response_hash IS NOT NULL OR NEW.response_snapshot IS NOT NULL
    OR NEW.input_tokens IS NOT NULL OR NEW.output_tokens IS NOT NULL OR NEW.settled_units IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'invalid RUNNING generation shape' USING ERRCODE = '55000';
  END IF;

  IF NEW.status = 'SUCCEEDED' AND (
    NEW.provider_key IS NULL OR NEW.model IS NULL OR NEW.started_at IS NULL OR NEW.completed_at IS NULL
    OR NEW.response_hash IS NULL OR NEW.response_snapshot IS NULL
    OR NEW.input_tokens IS NULL OR NEW.output_tokens IS NULL OR NEW.settled_units IS NULL
    OR NEW.error_code IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'invalid SUCCEEDED generation shape' USING ERRCODE = '55000';
  END IF;

  IF NEW.status = 'FAILED' AND (
    NEW.completed_at IS NULL OR NEW.error_code IS NULL OR NEW.settled_units IS NULL
    OR NEW.response_hash IS NOT NULL OR NEW.response_snapshot IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'invalid FAILED generation shape' USING ERRCODE = '55000';
  END IF;

  IF NEW.input_tokens < 0 OR NEW.output_tokens < 0 OR NEW.settled_units < 0 THEN
    RAISE EXCEPTION 'generation usage must be nonnegative' USING ERRCODE = '23514';
  END IF;
  IF NEW.response_hash IS NOT NULL AND NEW.response_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid generation response hash' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS generation_records_lifecycle ON generation_records;
CREATE TRIGGER generation_records_lifecycle
BEFORE INSERT OR UPDATE ON generation_records
FOR EACH ROW EXECUTE FUNCTION app_private.enforce_generation_record_lifecycle();

GRANT UPDATE (
  provider_operation_id,
  provider_request_key_hash,
  provider_request_fingerprint,
  provider_profile_version
) ON generation_records TO aivoya_worker;

RESET ROLE;
