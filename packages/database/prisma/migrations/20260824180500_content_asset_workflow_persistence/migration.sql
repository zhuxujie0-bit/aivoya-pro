SET ROLE aivoya_owner;

CREATE TYPE "ContentAssetWorkflowCheckpointStep" AS ENUM (
  'EVIDENCE',
  'IMAGE_GENERATION',
  'REGIONAL_COPY_ZH_CN',
  'REGIONAL_COPY_EN_US',
  'BROCHURE_SPEC_ZH_CN',
  'BROCHURE_SPEC_EN_US',
  'HTML_ZH_CN',
  'HTML_EN_US',
  'PDF_ZH_CN',
  'PDF_EN_US',
  'MANIFEST'
);

CREATE TYPE "ContentAssetWorkflowCheckpointStatus" AS ENUM (
  'PENDING',
  'RUNNING',
  'WAITING_PROVIDER',
  'SUCCEEDED',
  'FAILED',
  'SUBMISSION_UNKNOWN'
);

CREATE TYPE "ContentAssetWorkflowArtifactKind" AS ENUM (
  'INPUT_IMAGE',
  'EVIDENCE_BUNDLE',
  'PRODUCT_PROFILE',
  'GENERATED_IMAGE',
  'REGIONAL_COPY',
  'BROCHURE_SPEC',
  'HTML',
  'PDF',
  'MANIFEST'
);

CREATE TYPE "ContentAssetWorkflowArtifactSourceRole" AS ENUM (
  'INPUT',
  'EVIDENCE',
  'DERIVED_FROM',
  'RENDERED_FROM'
);

CREATE TABLE "content_asset_workflow_runs" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "background_job_id" UUID NOT NULL,
  "workflow_version" VARCHAR(128) NOT NULL,
  "input_fingerprint" CHAR(64) NOT NULL,
  "idempotency_key_hash" CHAR(64) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "content_asset_workflow_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "content_asset_workflow_runs_input_fingerprint_check"
    CHECK ("input_fingerprint" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "content_asset_workflow_runs_idempotency_key_hash_check"
    CHECK ("idempotency_key_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "content_asset_workflow_runs_job_identity_check"
    CHECK ("id" = "background_job_id")
);

CREATE TABLE "content_asset_workflow_checkpoints" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "workflow_run_id" UUID NOT NULL,
  "step" "ContentAssetWorkflowCheckpointStep" NOT NULL,
  "status" "ContentAssetWorkflowCheckpointStatus" NOT NULL DEFAULT 'PENDING',
  "job_generation" INTEGER NOT NULL DEFAULT 0,
  "attempt_number" INTEGER NOT NULL DEFAULT 0,
  "resource_version" INTEGER NOT NULL DEFAULT 0,
  "input_fingerprint" CHAR(64),
  "output_fingerprint" CHAR(64),
  "provider_id" VARCHAR(128),
  "model_id" VARCHAR(128),
  "model_version" VARCHAR(128),
  "profile_version" VARCHAR(128),
  "template_version" VARCHAR(128),
  "prompt_fingerprint" CHAR(64),
  "provider_request_key_hash" CHAR(64),
  "provider_operation_id" VARCHAR(512),
  "failure_code" VARCHAR(100),
  "started_at" TIMESTAMPTZ(6),
  "finished_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "content_asset_workflow_checkpoints_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "content_asset_workflow_checkpoints_counters_check"
    CHECK ("job_generation" >= 0 AND "attempt_number" >= 0 AND "resource_version" >= 0),
  CONSTRAINT "content_asset_workflow_checkpoints_hashes_check" CHECK (
    ("input_fingerprint" IS NULL OR "input_fingerprint" ~ '^[0-9a-f]{64}$') AND
    ("output_fingerprint" IS NULL OR "output_fingerprint" ~ '^[0-9a-f]{64}$') AND
    ("prompt_fingerprint" IS NULL OR "prompt_fingerprint" ~ '^[0-9a-f]{64}$') AND
    ("provider_request_key_hash" IS NULL OR "provider_request_key_hash" ~ '^[0-9a-f]{64}$')
  ),
  CONSTRAINT "content_asset_workflow_checkpoints_provider_identity_check" CHECK (
    ("provider_id" IS NULL AND "model_id" IS NULL AND "model_version" IS NULL AND
      "profile_version" IS NULL AND "prompt_fingerprint" IS NULL AND "provider_request_key_hash" IS NULL) OR
    ("provider_id" IS NOT NULL AND "model_id" IS NOT NULL AND "model_version" IS NOT NULL AND
      "profile_version" IS NOT NULL AND "prompt_fingerprint" IS NOT NULL AND "provider_request_key_hash" IS NOT NULL)
  ),
  CONSTRAINT "content_asset_workflow_checkpoints_state_shape_check" CHECK (
    ("status" = 'PENDING' OR ("input_fingerprint" IS NOT NULL AND "started_at" IS NOT NULL)) AND
    ("status" NOT IN ('WAITING_PROVIDER', 'SUBMISSION_UNKNOWN') OR
      ("provider_id" IS NOT NULL AND "model_id" IS NOT NULL AND "provider_request_key_hash" IS NOT NULL)) AND
    ("status" <> 'WAITING_PROVIDER' OR "provider_operation_id" IS NOT NULL) AND
    ("status" <> 'SUCCEEDED' OR ("output_fingerprint" IS NOT NULL AND "finished_at" IS NOT NULL)) AND
    ("status" NOT IN ('FAILED', 'SUBMISSION_UNKNOWN') OR
      ("failure_code" IS NOT NULL AND "finished_at" IS NOT NULL))
  )
);

CREATE TABLE "content_asset_workflow_artifacts" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "workflow_run_id" UUID NOT NULL,
  "artifact_key" VARCHAR(160) NOT NULL,
  "kind" "ContentAssetWorkflowArtifactKind" NOT NULL,
  "locale" VARCHAR(16),
  "checkpoint_step" "ContentAssetWorkflowCheckpointStep",
  "schema_version" VARCHAR(128) NOT NULL,
  "artifact_version" VARCHAR(128) NOT NULL,
  "content_fingerprint" CHAR(64) NOT NULL,
  "sha256" CHAR(64) NOT NULL,
  "filename" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(127) NOT NULL,
  "byte_size" BIGINT NOT NULL,
  "storage_provider" VARCHAR(64) NOT NULL,
  "object_key" TEXT NOT NULL,
  "upload_id" UUID,
  "provider_id" VARCHAR(128),
  "model_id" VARCHAR(128),
  "model_version" VARCHAR(128),
  "profile_version" VARCHAR(128),
  "template_version" VARCHAR(128),
  "prompt_fingerprint" CHAR(64),
  "sources_sealed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "content_asset_workflow_artifacts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "content_asset_workflow_artifacts_hashes_check" CHECK (
    "content_fingerprint" ~ '^[0-9a-f]{64}$' AND
    "sha256" ~ '^[0-9a-f]{64}$' AND
    ("prompt_fingerprint" IS NULL OR "prompt_fingerprint" ~ '^[0-9a-f]{64}$')
  ),
  CONSTRAINT "content_asset_workflow_artifacts_bytes_check" CHECK ("byte_size" > 0),
  CONSTRAINT "content_asset_workflow_artifacts_locale_check" CHECK (
    (("kind" IN ('REGIONAL_COPY', 'BROCHURE_SPEC', 'HTML', 'PDF')) AND "locale" IN ('zh-CN', 'en-US')) OR
    (("kind" NOT IN ('REGIONAL_COPY', 'BROCHURE_SPEC', 'HTML', 'PDF')) AND "locale" IS NULL)
  ),
  CONSTRAINT "content_asset_workflow_artifacts_upload_check" CHECK (
    (("kind" = 'INPUT_IMAGE') AND "upload_id" IS NOT NULL) OR
    (("kind" <> 'INPUT_IMAGE') AND "upload_id" IS NULL)
  ),
  CONSTRAINT "content_asset_workflow_artifacts_checkpoint_check" CHECK (
    ("kind" = 'INPUT_IMAGE' AND "checkpoint_step" IS NULL) OR
    ("kind" IN ('EVIDENCE_BUNDLE', 'PRODUCT_PROFILE') AND "checkpoint_step" = 'EVIDENCE') OR
    ("kind" = 'GENERATED_IMAGE' AND "checkpoint_step" = 'IMAGE_GENERATION') OR
    ("kind" = 'REGIONAL_COPY' AND "locale" = 'zh-CN' AND "checkpoint_step" = 'REGIONAL_COPY_ZH_CN') OR
    ("kind" = 'REGIONAL_COPY' AND "locale" = 'en-US' AND "checkpoint_step" = 'REGIONAL_COPY_EN_US') OR
    ("kind" = 'BROCHURE_SPEC' AND "locale" = 'zh-CN' AND "checkpoint_step" = 'BROCHURE_SPEC_ZH_CN') OR
    ("kind" = 'BROCHURE_SPEC' AND "locale" = 'en-US' AND "checkpoint_step" = 'BROCHURE_SPEC_EN_US') OR
    ("kind" = 'HTML' AND "locale" = 'zh-CN' AND "checkpoint_step" = 'HTML_ZH_CN') OR
    ("kind" = 'HTML' AND "locale" = 'en-US' AND "checkpoint_step" = 'HTML_EN_US') OR
    ("kind" = 'PDF' AND "locale" = 'zh-CN' AND "checkpoint_step" = 'PDF_ZH_CN') OR
    ("kind" = 'PDF' AND "locale" = 'en-US' AND "checkpoint_step" = 'PDF_EN_US') OR
    ("kind" = 'MANIFEST' AND "checkpoint_step" = 'MANIFEST')
  )
);

CREATE TABLE "content_asset_workflow_artifact_sources" (
  "tenant_id" UUID NOT NULL,
  "artifact_id" UUID NOT NULL,
  "source_artifact_id" UUID NOT NULL,
  "role" "ContentAssetWorkflowArtifactSourceRole" NOT NULL,
  "source_fingerprint" CHAR(64) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cawas_pkey"
    PRIMARY KEY ("tenant_id", "artifact_id", "source_artifact_id"),
  CONSTRAINT "content_asset_workflow_artifact_sources_not_self_check"
    CHECK ("artifact_id" <> "source_artifact_id"),
  CONSTRAINT "content_asset_workflow_artifact_sources_fingerprint_check"
    CHECK ("source_fingerprint" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "cawr_tenant_id_key"
  ON "content_asset_workflow_runs"("tenant_id", "id");
CREATE UNIQUE INDEX "cawr_job_key"
  ON "content_asset_workflow_runs"("tenant_id", "background_job_id");
CREATE UNIQUE INDEX "cawr_idempotency_key"
  ON "content_asset_workflow_runs"("tenant_id", "idempotency_key_hash");
CREATE INDEX "cawr_created_idx"
  ON "content_asset_workflow_runs"("tenant_id", "created_at" DESC, "id" DESC);

CREATE UNIQUE INDEX "cawc_tenant_id_key"
  ON "content_asset_workflow_checkpoints"("tenant_id", "id");
CREATE UNIQUE INDEX "cawc_run_step_key"
  ON "content_asset_workflow_checkpoints"("tenant_id", "workflow_run_id", "step");
CREATE UNIQUE INDEX "cawc_provider_request_key"
  ON "content_asset_workflow_checkpoints"("tenant_id", "provider_id", "provider_request_key_hash");
CREATE UNIQUE INDEX "cawc_provider_operation_key"
  ON "content_asset_workflow_checkpoints"("tenant_id", "provider_id", "provider_operation_id");
CREATE INDEX "cawc_run_status_idx"
  ON "content_asset_workflow_checkpoints"("tenant_id", "workflow_run_id", "status", "updated_at");

CREATE UNIQUE INDEX "cawa_tenant_id_key"
  ON "content_asset_workflow_artifacts"("tenant_id", "id");
CREATE UNIQUE INDEX "cawa_run_key_version_key"
  ON "content_asset_workflow_artifacts"("tenant_id", "workflow_run_id", "artifact_key", "artifact_version");
CREATE INDEX "cawa_run_kind_locale_idx"
  ON "content_asset_workflow_artifacts"("tenant_id", "workflow_run_id", "kind", "locale", "created_at");
CREATE INDEX "cawa_upload_idx"
  ON "content_asset_workflow_artifacts"("tenant_id", "upload_id");
CREATE INDEX "cawas_source_idx"
  ON "content_asset_workflow_artifact_sources"("tenant_id", "source_artifact_id");

ALTER TABLE "content_asset_workflow_runs"
  ADD CONSTRAINT "cawr_tenant_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "content_asset_workflow_runs"
  ADD CONSTRAINT "cawr_job_fkey"
  FOREIGN KEY ("tenant_id", "background_job_id")
  REFERENCES "background_jobs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "content_asset_workflow_checkpoints"
  ADD CONSTRAINT "cawc_tenant_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "content_asset_workflow_checkpoints"
  ADD CONSTRAINT "cawc_run_fkey"
  FOREIGN KEY ("tenant_id", "workflow_run_id")
  REFERENCES "content_asset_workflow_runs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "content_asset_workflow_artifacts"
  ADD CONSTRAINT "cawa_tenant_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "content_asset_workflow_artifacts"
  ADD CONSTRAINT "cawa_run_fkey"
  FOREIGN KEY ("tenant_id", "workflow_run_id")
  REFERENCES "content_asset_workflow_runs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "content_asset_workflow_artifacts"
  ADD CONSTRAINT "cawa_upload_fkey"
  FOREIGN KEY ("tenant_id", "upload_id")
  REFERENCES "file_uploads"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "content_asset_workflow_artifact_sources"
  ADD CONSTRAINT "cawas_tenant_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "content_asset_workflow_artifact_sources"
  ADD CONSTRAINT "cawas_artifact_fkey"
  FOREIGN KEY ("tenant_id", "artifact_id")
  REFERENCES "content_asset_workflow_artifacts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "content_asset_workflow_artifact_sources"
  ADD CONSTRAINT "cawas_source_fkey"
  FOREIGN KEY ("tenant_id", "source_artifact_id")
  REFERENCES "content_asset_workflow_artifacts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION app_private.reject_content_asset_workflow_append_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER content_asset_workflow_runs_append_only
BEFORE UPDATE OR DELETE ON "content_asset_workflow_runs"
FOR EACH ROW EXECUTE FUNCTION app_private.reject_content_asset_workflow_append_only();

CREATE FUNCTION app_private.guard_content_asset_workflow_artifact_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.sources_sealed_at IS NULL
    AND NEW.sources_sealed_at IS NOT NULL
    AND (to_jsonb(OLD) - 'sources_sealed_at') = (to_jsonb(NEW) - 'sources_sealed_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only after source sealing', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER content_asset_workflow_artifacts_lifecycle
BEFORE UPDATE OR DELETE ON "content_asset_workflow_artifacts"
FOR EACH ROW EXECUTE FUNCTION app_private.guard_content_asset_workflow_artifact_change();

CREATE TRIGGER content_asset_workflow_artifact_sources_append_only
BEFORE UPDATE OR DELETE ON "content_asset_workflow_artifact_sources"
FOR EACH ROW EXECUTE FUNCTION app_private.reject_content_asset_workflow_append_only();

CREATE FUNCTION app_private.guard_content_asset_workflow_checkpoint_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id
    OR NEW.workflow_run_id <> OLD.workflow_run_id
    OR NEW.step <> OLD.step
    OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'content asset checkpoint identity is immutable' USING ERRCODE = '55000';
  END IF;

  IF OLD.status = 'SUCCEEDED' THEN
    RAISE EXCEPTION 'succeeded content asset checkpoint is immutable' USING ERRCODE = '55000';
  END IF;

  IF OLD.status = 'PENDING' AND NEW.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'content asset checkpoint must start before transition' USING ERRCODE = '55000';
  END IF;

  IF OLD.status = 'SUBMISSION_UNKNOWN' AND NEW.status <> 'WAITING_PROVIDER' THEN
    RAISE EXCEPTION 'uncertain provider submission requires recovery before retry' USING ERRCODE = '55000';
  END IF;

  IF OLD.status = 'WAITING_PROVIDER' AND NEW.status NOT IN ('WAITING_PROVIDER', 'SUCCEEDED', 'FAILED') THEN
    RAISE EXCEPTION 'waiting provider checkpoint transition is invalid' USING ERRCODE = '55000';
  END IF;

  IF OLD.status = 'FAILED' AND NEW.status NOT IN ('FAILED', 'RUNNING') THEN
    RAISE EXCEPTION 'failed checkpoint may only restart explicitly' USING ERRCODE = '55000';
  END IF;

  IF OLD.status <> 'PENDING' AND (
    NEW.input_fingerprint IS DISTINCT FROM OLD.input_fingerprint
    OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
    OR NEW.model_id IS DISTINCT FROM OLD.model_id
    OR NEW.model_version IS DISTINCT FROM OLD.model_version
    OR NEW.profile_version IS DISTINCT FROM OLD.profile_version
    OR NEW.template_version IS DISTINCT FROM OLD.template_version
    OR NEW.prompt_fingerprint IS DISTINCT FROM OLD.prompt_fingerprint
    OR NEW.provider_request_key_hash IS DISTINCT FROM OLD.provider_request_key_hash
  ) THEN
    RAISE EXCEPTION 'content asset checkpoint inputs are immutable after start' USING ERRCODE = '55000';
  END IF;

  IF NEW.resource_version <> OLD.resource_version + 1 THEN
    RAISE EXCEPTION 'content asset checkpoint resource version must increment by one' USING ERRCODE = '40001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER content_asset_workflow_checkpoints_guard
BEFORE UPDATE ON "content_asset_workflow_checkpoints"
FOR EACH ROW EXECUTE FUNCTION app_private.guard_content_asset_workflow_checkpoint_update();

CREATE FUNCTION app_private.guard_content_asset_workflow_artifact_source()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  target_run UUID;
  target_sources_sealed_at TIMESTAMPTZ(6);
  source_run UUID;
  stored_fingerprint CHAR(64);
BEGIN
  SELECT workflow_run_id, sources_sealed_at INTO target_run, target_sources_sealed_at
  FROM public.content_asset_workflow_artifacts
  WHERE tenant_id = NEW.tenant_id AND id = NEW.artifact_id;

  SELECT workflow_run_id, content_fingerprint INTO source_run, stored_fingerprint
  FROM public.content_asset_workflow_artifacts
  WHERE tenant_id = NEW.tenant_id AND id = NEW.source_artifact_id;

  IF target_run IS NULL OR source_run IS NULL OR target_run <> source_run THEN
    RAISE EXCEPTION 'artifact source must belong to the same workflow run' USING ERRCODE = '23514';
  END IF;
  IF target_sources_sealed_at IS NOT NULL THEN
    RAISE EXCEPTION 'artifact sources are closed after artifact creation transaction' USING ERRCODE = '55000';
  END IF;
  IF stored_fingerprint <> NEW.source_fingerprint THEN
    RAISE EXCEPTION 'artifact source fingerprint mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER content_asset_workflow_artifact_sources_guard
BEFORE INSERT ON "content_asset_workflow_artifact_sources"
FOR EACH ROW EXECUTE FUNCTION app_private.guard_content_asset_workflow_artifact_source();

ALTER TABLE "content_asset_workflow_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "content_asset_workflow_runs" FORCE ROW LEVEL SECURITY;
ALTER TABLE "content_asset_workflow_checkpoints" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "content_asset_workflow_checkpoints" FORCE ROW LEVEL SECURITY;
ALTER TABLE "content_asset_workflow_artifacts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "content_asset_workflow_artifacts" FORCE ROW LEVEL SECURITY;
ALTER TABLE "content_asset_workflow_artifact_sources" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "content_asset_workflow_artifact_sources" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "content_asset_workflow_runs"
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());
CREATE POLICY tenant_isolation ON "content_asset_workflow_checkpoints"
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());
CREATE POLICY tenant_isolation ON "content_asset_workflow_artifacts"
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());
CREATE POLICY tenant_isolation ON "content_asset_workflow_artifact_sources"
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON "content_asset_workflow_runs", "content_asset_workflow_checkpoints",
  "content_asset_workflow_artifacts", "content_asset_workflow_artifact_sources"
  FROM PUBLIC, aivoya_app, aivoya_worker;

GRANT SELECT, INSERT ON "content_asset_workflow_runs", "content_asset_workflow_checkpoints",
  "content_asset_workflow_artifacts"
  TO aivoya_app;
GRANT SELECT ON "content_asset_workflow_artifact_sources" TO aivoya_app;

GRANT SELECT ON "content_asset_workflow_runs" TO aivoya_worker;
GRANT SELECT, INSERT, UPDATE ON "content_asset_workflow_checkpoints" TO aivoya_worker;
GRANT SELECT, INSERT ON "content_asset_workflow_artifacts", "content_asset_workflow_artifact_sources"
  TO aivoya_worker;
GRANT UPDATE ("sources_sealed_at") ON "content_asset_workflow_artifacts" TO aivoya_worker;

RESET ROLE;
