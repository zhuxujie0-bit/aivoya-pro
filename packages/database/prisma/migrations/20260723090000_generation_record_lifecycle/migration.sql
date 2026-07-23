SET ROLE aivoya_owner;

-- Generation requests and provenance are immutable, while execution state is
-- advanced by the tenant-scoped Worker through a deliberately small column set.
DROP TRIGGER IF EXISTS generation_records_append_only ON generation_records;

CREATE OR REPLACE FUNCTION app_private.enforce_generation_record_lifecycle() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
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

CREATE TRIGGER generation_records_lifecycle
BEFORE UPDATE ON generation_records
FOR EACH ROW EXECUTE FUNCTION app_private.enforce_generation_record_lifecycle();

CREATE TRIGGER generation_records_delete_rejected
BEFORE DELETE ON generation_records
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change();

REVOKE INSERT, UPDATE, DELETE ON generation_records FROM aivoya_worker;
GRANT SELECT ON generation_records TO aivoya_worker;
GRANT UPDATE (
  status, provider_key, model, response_hash, response_snapshot,
  input_tokens, output_tokens, settled_units, started_at, completed_at, error_code
) ON generation_records TO aivoya_worker;

RESET ROLE;
