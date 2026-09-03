SET ROLE aivoya_owner;

CREATE TYPE "ProductEvidenceBusinessOutcome" AS ENUM (
  'COMPLETE', 'PARTIAL', 'NEEDS_REVIEW', 'NEEDS_OCR', 'NEEDS_VISION', 'UNUSABLE'
);

ALTER TABLE "parse_jobs"
  ADD COLUMN "request_fingerprint" CHAR(64),
  ADD COLUMN "request_snapshot" JSONB,
  ADD COLUMN "result_snapshot" JSONB,
  ADD COLUMN "result_fingerprint" CHAR(64),
  ADD COLUMN "business_outcome" "ProductEvidenceBusinessOutcome";

ALTER TABLE "parse_jobs"
  DROP CONSTRAINT IF EXISTS "parse_jobs_request_fingerprint_shape",
  DROP CONSTRAINT IF EXISTS "parse_jobs_result_snapshot_shape";

ALTER TABLE "parse_jobs"
  ADD CONSTRAINT "parse_jobs_request_fingerprint_shape" CHECK (
    ("request_fingerprint" IS NULL AND "request_snapshot" IS NULL)
    OR
    ("request_fingerprint" IS NOT NULL
      AND "request_fingerprint" ~ '^[0-9a-f]{64}$'
      AND "request_snapshot" IS NOT NULL
      AND jsonb_typeof("request_snapshot") = 'object')
  ),
  ADD CONSTRAINT "parse_jobs_result_snapshot_shape" CHECK (
    ("result_snapshot" IS NULL AND "result_fingerprint" IS NULL AND "business_outcome" IS NULL)
    OR
    ("result_snapshot" IS NOT NULL
      AND jsonb_typeof("result_snapshot") = 'object'
      AND "result_fingerprint" IS NOT NULL
      AND "result_fingerprint" ~ '^[0-9a-f]{64}$'
      AND "business_outcome" IS NOT NULL)
  );

ALTER TABLE "parse_jobs"
  ADD CONSTRAINT "parse_jobs_request_snapshot_size" CHECK (
    "request_snapshot" IS NULL OR octet_length("request_snapshot"::text) <= 1048576
  ),
  ADD CONSTRAINT "parse_jobs_result_snapshot_size" CHECK (
    "result_snapshot" IS NULL OR octet_length("result_snapshot"::text) <= 1048576
  );

DROP INDEX IF EXISTS "parse_jobs_tenant_id_product_file_id_pipeline_version_key";
CREATE INDEX "parse_jobs_tenant_id_product_file_id_pipeline_version_idx"
  ON "parse_jobs" ("tenant_id", "product_file_id", "pipeline_version");
CREATE INDEX "parse_jobs_tenant_id_product_file_id_request_fingerprint_idx"
  ON "parse_jobs" ("tenant_id", "product_file_id", "request_fingerprint");
CREATE UNIQUE INDEX "parse_jobs_v1_identity_key"
  ON "parse_jobs" ("tenant_id", "product_file_id", "pipeline_version")
  WHERE "request_fingerprint" IS NULL;
CREATE UNIQUE INDEX "parse_jobs_v2_request_key"
  ON "parse_jobs" ("tenant_id", "product_file_id", "request_fingerprint")
  WHERE "request_fingerprint" IS NOT NULL;

CREATE OR REPLACE FUNCTION app_private.guard_parse_job_snapshots() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF OLD.request_fingerprint IS NULL AND NEW.request_fingerprint IS NOT NULL THEN
    RAISE EXCEPTION 'legacy V1 parse job cannot be upgraded with V2 request provenance' USING ERRCODE = '55000';
  END IF;

  IF OLD.pipeline_version = 'v1' AND NEW.pipeline_version = 'v2' THEN
    RAISE EXCEPTION 'legacy V1 parse job cannot become a V2 parse job' USING ERRCODE = '55000';
  END IF;

  IF OLD.request_fingerprint IS NOT NULL
    AND (NEW.request_fingerprint IS DISTINCT FROM OLD.request_fingerprint
      OR NEW.request_snapshot IS DISTINCT FROM OLD.request_snapshot) THEN
    RAISE EXCEPTION 'parse job request snapshot is immutable' USING ERRCODE = '55000';
  END IF;

  IF OLD.result_snapshot IS NOT NULL
    AND (NEW.result_snapshot IS DISTINCT FROM OLD.result_snapshot
      OR NEW.result_fingerprint IS DISTINCT FROM OLD.result_fingerprint
      OR NEW.business_outcome IS DISTINCT FROM OLD.business_outcome) THEN
    RAISE EXCEPTION 'parse job result snapshot is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER parse_jobs_snapshots_immutable
BEFORE UPDATE OF pipeline_version, request_fingerprint, request_snapshot, result_snapshot, result_fingerprint, business_outcome
ON "parse_jobs"
FOR EACH ROW EXECUTE FUNCTION app_private.guard_parse_job_snapshots();

RESET ROLE;
