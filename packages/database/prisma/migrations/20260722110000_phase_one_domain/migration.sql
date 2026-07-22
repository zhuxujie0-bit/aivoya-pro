SET ROLE aivoya_owner;

-- CreateEnum
CREATE TYPE "ProductStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "FileUploadStatus" AS ENUM ('INITIATED', 'UPLOADING', 'VERIFYING', 'COMPLETED', 'ABORTED', 'EXPIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "ProductFileKind" AS ENUM ('DOCUMENT', 'IMAGE', 'VIDEO', 'ARCHIVE', 'OTHER');

-- CreateEnum
CREATE TYPE "ProductFileStatus" AS ENUM ('READY', 'PROCESSING', 'PARSED', 'FAILED', 'DELETED');

-- CreateEnum
CREATE TYPE "KnowledgeDimension" AS ENUM ('FACTS', 'ADVANTAGES', 'BENEFITS', 'ROLES', 'SCENARIOS', 'LIMITS', 'CREDIBILITY');

-- CreateEnum
CREATE TYPE "KnowledgeStatus" AS ENUM ('ACTIVE', 'DOUBTED', 'DELETED');

-- CreateEnum
CREATE TYPE "KnowledgeOrigin" AS ENUM ('AI_EXTRACTED', 'HUMAN_REVISED', 'ROLLBACK');

-- CreateEnum
CREATE TYPE "EvidenceLocatorType" AS ENUM ('PAGE', 'TEXT_RANGE', 'TIME_RANGE', 'SHEET_CELL', 'SLIDE', 'WHOLE_FILE');

-- CreateEnum
CREATE TYPE "AssetFolderStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AssetKind" AS ENUM ('COPY', 'IMAGE', 'POSTER', 'VIDEO', 'DIGITAL_HUMAN', 'DOCUMENT');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AssetChannel" AS ENUM ('EMAIL', 'LINKEDIN', 'WHATSAPP', 'LANDING_PAGE', 'GENERAL');

-- CreateEnum
CREATE TYPE "GenerationPurpose" AS ENUM ('VALUE_PROPOSITION', 'EMAIL', 'LINKEDIN', 'WHATSAPP', 'PRODUCT_INTRODUCTION');

-- CreateEnum
CREATE TYPE "GenerationStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "status" "ProductStatus" NOT NULL DEFAULT 'ACTIVE',
    "cover_asset_id" UUID,
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_uploads" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "provider_key" VARCHAR(64) NOT NULL,
    "provider_upload_id" VARCHAR(512) NOT NULL,
    "object_key" TEXT NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "declared_mime_type" VARCHAR(127) NOT NULL,
    "declared_size" BIGINT NOT NULL,
    "declared_sha256" CHAR(64),
    "detected_mime_type" VARCHAR(127),
    "verified_size" BIGINT,
    "sha256" CHAR(64),
    "status" "FileUploadStatus" NOT NULL DEFAULT 'INITIATED',
    "part_size" BIGINT NOT NULL,
    "part_count" INTEGER NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "completed_at" TIMESTAMPTZ(6),
    "consumed_at" TIMESTAMPTZ(6),
    "consumer_type" VARCHAR(32),
    "consumer_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "file_uploads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_files" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "upload_id" UUID NOT NULL,
    "object_key" TEXT NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(127) NOT NULL,
    "size" BIGINT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "kind" "ProductFileKind" NOT NULL,
    "status" "ProductFileStatus" NOT NULL DEFAULT 'READY',
    "supersedes_file_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "product_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parse_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_file_id" UUID NOT NULL,
    "background_job_id" UUID NOT NULL,
    "pipeline_version" VARCHAR(64) NOT NULL,
    "requested_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parse_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_entries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "dimension" "KnowledgeDimension" NOT NULL,
    "status" "KnowledgeStatus" NOT NULL DEFAULT 'ACTIVE',
    "current_version_number" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "knowledge_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "title" VARCHAR(240) NOT NULL,
    "body" TEXT NOT NULL,
    "confidence" INTEGER NOT NULL,
    "origin" "KnowledgeOrigin" NOT NULL,
    "source_parse_job_id" UUID,
    "restored_from_version_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_evidence" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "knowledge_version_id" UUID NOT NULL,
    "product_file_id" UUID NOT NULL,
    "locator_type" "EvidenceLocatorType" NOT NULL,
    "page_number" INTEGER,
    "slide_number" INTEGER,
    "sheet_name" VARCHAR(160),
    "cell_range" VARCHAR(64),
    "start_offset" INTEGER,
    "end_offset" INTEGER,
    "start_ms" INTEGER,
    "end_ms" INTEGER,
    "excerpt" TEXT NOT NULL,
    "excerpt_sha256" CHAR(64) NOT NULL,
    "confidence" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brand_profiles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL DEFAULT 'Default',
    "current_version_number" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "brand_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brand_profile_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "voice" TEXT NOT NULL,
    "forbidden_claims" JSONB NOT NULL,
    "required_disclaimers" JSONB NOT NULL,
    "company_facts" JSONB NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "brand_profile_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_folders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" VARCHAR(160) NOT NULL,
    "normalized_name" VARCHAR(160) NOT NULL,
    "status" "AssetFolderStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "asset_folders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_assets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "folder_id" UUID,
    "product_id" UUID,
    "kind" "AssetKind" NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'DRAFT',
    "current_version_number" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "content_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_asset_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "upload_id" UUID,
    "title" VARCHAR(240) NOT NULL,
    "body" TEXT,
    "language" VARCHAR(16),
    "channel" "AssetChannel",
    "market" VARCHAR(80),
    "target_role" VARCHAR(160),
    "object_key" TEXT,
    "mime_type" VARCHAR(127),
    "size" BIGINT,
    "sha256" CHAR(64),
    "duration_ms" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "generation_record_id" UUID,
    "change_note" VARCHAR(500),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_asset_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_records" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "background_job_id" UUID NOT NULL,
    "purpose" "GenerationPurpose" NOT NULL,
    "status" "GenerationStatus" NOT NULL DEFAULT 'PENDING',
    "provider_key" VARCHAR(64),
    "model" VARCHAR(160),
    "prompt_template_key" VARCHAR(120) NOT NULL,
    "prompt_template_version" VARCHAR(64) NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "request_snapshot" JSONB NOT NULL,
    "response_hash" CHAR(64),
    "response_snapshot" JSONB,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "reserved_units" BIGINT,
    "settled_units" BIGINT,
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "error_code" VARCHAR(100),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generation_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_inputs" (
    "tenant_id" UUID NOT NULL,
    "generation_record_id" UUID NOT NULL,
    "knowledge_version_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generation_inputs_pkey" PRIMARY KEY ("tenant_id","generation_record_id","knowledge_version_id")
);

-- CreateIndex
CREATE INDEX "products_tenant_id_status_updated_at_idx" ON "products"("tenant_id", "status", "updated_at" DESC);
CREATE INDEX "products_tenant_id_created_at_id_idx" ON "products"("tenant_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "products_tenant_id_id_key" ON "products"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "file_uploads_tenant_id_status_expires_at_idx" ON "file_uploads"("tenant_id", "status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "file_uploads_tenant_id_id_key" ON "file_uploads"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "file_uploads_tenant_id_object_key_key" ON "file_uploads"("tenant_id", "object_key");

-- CreateIndex
CREATE UNIQUE INDEX "file_uploads_tenant_id_provider_upload_id_key" ON "file_uploads"("tenant_id", "provider_upload_id");

-- CreateIndex
CREATE UNIQUE INDEX "file_uploads_tenant_id_consumer_type_consumer_id_key" ON "file_uploads"("tenant_id", "consumer_type", "consumer_id");

-- CreateIndex
CREATE INDEX "product_files_tenant_id_product_id_status_idx" ON "product_files"("tenant_id", "product_id", "status");
CREATE INDEX "product_files_tenant_id_product_id_created_at_id_idx" ON "product_files"("tenant_id", "product_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "product_files_tenant_id_supersedes_file_id_idx" ON "product_files"("tenant_id", "supersedes_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_files_tenant_id_id_key" ON "product_files"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_files_tenant_id_upload_id_key" ON "product_files"("tenant_id", "upload_id");

-- CreateIndex
CREATE INDEX "parse_jobs_tenant_id_product_id_created_at_idx" ON "parse_jobs"("tenant_id", "product_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "parse_jobs_tenant_id_id_key" ON "parse_jobs"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "parse_jobs_tenant_id_background_job_id_key" ON "parse_jobs"("tenant_id", "background_job_id");

-- CreateIndex
CREATE UNIQUE INDEX "parse_jobs_tenant_id_product_file_id_pipeline_version_key" ON "parse_jobs"("tenant_id", "product_file_id", "pipeline_version");

-- CreateIndex
CREATE INDEX "knowledge_entries_tenant_id_product_id_dimension_status_idx" ON "knowledge_entries"("tenant_id", "product_id", "dimension", "status");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_entries_tenant_id_id_key" ON "knowledge_entries"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "knowledge_versions_tenant_id_source_parse_job_id_idx" ON "knowledge_versions"("tenant_id", "source_parse_job_id");

-- CreateIndex
CREATE INDEX "knowledge_versions_tenant_id_restored_from_version_id_idx" ON "knowledge_versions"("tenant_id", "restored_from_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_versions_tenant_id_id_key" ON "knowledge_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_versions_tenant_id_entry_id_version_number_key" ON "knowledge_versions"("tenant_id", "entry_id", "version_number");

-- CreateIndex
CREATE INDEX "knowledge_evidence_tenant_id_knowledge_version_id_idx" ON "knowledge_evidence"("tenant_id", "knowledge_version_id");

-- CreateIndex
CREATE INDEX "knowledge_evidence_tenant_id_product_file_id_idx" ON "knowledge_evidence"("tenant_id", "product_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_evidence_tenant_id_id_key" ON "knowledge_evidence"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "brand_profiles_tenant_id_id_key" ON "brand_profiles"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "brand_profiles_tenant_id_key" ON "brand_profiles"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "brand_profile_versions_tenant_id_id_key" ON "brand_profile_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "brand_profile_versions_tenant_id_profile_id_version_number_key" ON "brand_profile_versions"("tenant_id", "profile_id", "version_number");

-- CreateIndex
CREATE INDEX "asset_folders_tenant_id_status_idx" ON "asset_folders"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "asset_folders_tenant_id_id_key" ON "asset_folders"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_folders_tenant_id_parent_id_normalized_name_key" ON "asset_folders"("tenant_id", "parent_id", "normalized_name");

-- CreateIndex
CREATE INDEX "content_assets_tenant_id_folder_id_status_updated_at_idx" ON "content_assets"("tenant_id", "folder_id", "status", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "content_assets_tenant_id_product_id_idx" ON "content_assets"("tenant_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "content_assets_tenant_id_id_key" ON "content_assets"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "content_asset_versions_tenant_id_id_key" ON "content_asset_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "content_asset_versions_tenant_id_asset_id_version_number_key" ON "content_asset_versions"("tenant_id", "asset_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "content_asset_versions_tenant_id_upload_id_key" ON "content_asset_versions"("tenant_id", "upload_id");

-- CreateIndex
CREATE UNIQUE INDEX "content_asset_versions_tenant_id_generation_record_id_key" ON "content_asset_versions"("tenant_id", "generation_record_id");

-- CreateIndex
CREATE INDEX "generation_records_tenant_id_status_created_at_idx" ON "generation_records"("tenant_id", "status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "generation_records_tenant_id_id_key" ON "generation_records"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "generation_records_tenant_id_background_job_id_key" ON "generation_records"("tenant_id", "background_job_id");

-- CreateIndex
CREATE INDEX "generation_inputs_tenant_id_knowledge_version_id_idx" ON "generation_inputs"("tenant_id", "knowledge_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "generation_inputs_tenant_id_generation_record_id_ordinal_key" ON "generation_inputs"("tenant_id", "generation_record_id", "ordinal");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_uploads" ADD CONSTRAINT "file_uploads_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_files" ADD CONSTRAINT "product_files_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_files" ADD CONSTRAINT "product_files_tenant_id_upload_id_fkey" FOREIGN KEY ("tenant_id", "upload_id") REFERENCES "file_uploads"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_files" ADD CONSTRAINT "product_files_tenant_id_supersedes_file_id_fkey" FOREIGN KEY ("tenant_id", "supersedes_file_id") REFERENCES "product_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parse_jobs" ADD CONSTRAINT "parse_jobs_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parse_jobs" ADD CONSTRAINT "parse_jobs_tenant_id_product_file_id_fkey" FOREIGN KEY ("tenant_id", "product_file_id") REFERENCES "product_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parse_jobs" ADD CONSTRAINT "parse_jobs_tenant_id_background_job_id_fkey" FOREIGN KEY ("tenant_id", "background_job_id") REFERENCES "background_jobs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_entries" ADD CONSTRAINT "knowledge_entries_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_versions" ADD CONSTRAINT "knowledge_versions_tenant_id_entry_id_fkey" FOREIGN KEY ("tenant_id", "entry_id") REFERENCES "knowledge_entries"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_versions" ADD CONSTRAINT "knowledge_versions_tenant_id_source_parse_job_id_fkey" FOREIGN KEY ("tenant_id", "source_parse_job_id") REFERENCES "parse_jobs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_versions" ADD CONSTRAINT "knowledge_versions_tenant_id_restored_from_version_id_fkey" FOREIGN KEY ("tenant_id", "restored_from_version_id") REFERENCES "knowledge_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_evidence" ADD CONSTRAINT "knowledge_evidence_tenant_id_knowledge_version_id_fkey" FOREIGN KEY ("tenant_id", "knowledge_version_id") REFERENCES "knowledge_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_evidence" ADD CONSTRAINT "knowledge_evidence_tenant_id_product_file_id_fkey" FOREIGN KEY ("tenant_id", "product_file_id") REFERENCES "product_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brand_profiles" ADD CONSTRAINT "brand_profiles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brand_profile_versions" ADD CONSTRAINT "brand_profile_versions_tenant_id_profile_id_fkey" FOREIGN KEY ("tenant_id", "profile_id") REFERENCES "brand_profiles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_folders" ADD CONSTRAINT "asset_folders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_folders" ADD CONSTRAINT "asset_folders_tenant_id_parent_id_fkey" FOREIGN KEY ("tenant_id", "parent_id") REFERENCES "asset_folders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_assets" ADD CONSTRAINT "content_assets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_assets" ADD CONSTRAINT "content_assets_tenant_id_folder_id_fkey" FOREIGN KEY ("tenant_id", "folder_id") REFERENCES "asset_folders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_assets" ADD CONSTRAINT "content_assets_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_asset_versions" ADD CONSTRAINT "content_asset_versions_tenant_id_asset_id_fkey" FOREIGN KEY ("tenant_id", "asset_id") REFERENCES "content_assets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_asset_versions" ADD CONSTRAINT "content_asset_versions_tenant_id_upload_id_fkey" FOREIGN KEY ("tenant_id", "upload_id") REFERENCES "file_uploads"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_asset_versions" ADD CONSTRAINT "content_asset_versions_tenant_id_generation_record_id_fkey" FOREIGN KEY ("tenant_id", "generation_record_id") REFERENCES "generation_records"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_records" ADD CONSTRAINT "generation_records_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_records" ADD CONSTRAINT "generation_records_tenant_id_background_job_id_fkey" FOREIGN KEY ("tenant_id", "background_job_id") REFERENCES "background_jobs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_inputs" ADD CONSTRAINT "generation_inputs_tenant_id_generation_record_id_fkey" FOREIGN KEY ("tenant_id", "generation_record_id") REFERENCES "generation_records"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_inputs" ADD CONSTRAINT "generation_inputs_tenant_id_knowledge_version_id_fkey" FOREIGN KEY ("tenant_id", "knowledge_version_id") REFERENCES "knowledge_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Domain checks Prisma cannot express.
ALTER TABLE "products" ADD CONSTRAINT "products_version_positive" CHECK ("version" > 0);

ALTER TABLE "file_uploads" ADD CONSTRAINT "file_uploads_sizes_positive"
  CHECK ("declared_size" > 0 AND ("verified_size" IS NULL OR "verified_size" > 0) AND "part_size" > 0);
ALTER TABLE "file_uploads" ADD CONSTRAINT "file_uploads_declared_sha256_shape"
  CHECK ("declared_sha256" IS NULL OR "declared_sha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "file_uploads" ADD CONSTRAINT "file_uploads_part_count_range"
  CHECK ("part_count" BETWEEN 1 AND 10000);
ALTER TABLE "file_uploads" ADD CONSTRAINT "file_uploads_completed_shape"
  CHECK (
    "status" <> 'COMPLETED'
    OR ("completed_at" IS NOT NULL AND "detected_mime_type" IS NOT NULL AND "verified_size" IS NOT NULL AND "sha256" IS NOT NULL)
  );
ALTER TABLE "file_uploads" ADD CONSTRAINT "file_uploads_consumption_shape"
  CHECK (
    ("consumed_at" IS NULL AND "consumer_type" IS NULL AND "consumer_id" IS NULL)
    OR
    ("status" = 'COMPLETED' AND "consumed_at" IS NOT NULL AND "consumer_type" IN ('PRODUCT_FILE', 'CONTENT_ASSET_VERSION') AND "consumer_id" IS NOT NULL)
  );

ALTER TABLE "product_files" ADD CONSTRAINT "product_files_size_positive" CHECK ("size" > 0);
ALTER TABLE "knowledge_entries" ADD CONSTRAINT "knowledge_entries_versions_nonnegative"
  CHECK ("current_version_number" >= 0 AND "version" > 0);
ALTER TABLE "knowledge_versions" ADD CONSTRAINT "knowledge_versions_values_valid"
  CHECK ("version_number" > 0 AND "confidence" BETWEEN 0 AND 100);
ALTER TABLE "knowledge_evidence" ADD CONSTRAINT "knowledge_evidence_confidence_range"
  CHECK ("confidence" BETWEEN 0 AND 100);
ALTER TABLE "knowledge_evidence" ADD CONSTRAINT "knowledge_evidence_locator_shape"
  CHECK ((
    ("locator_type" = 'PAGE' AND "page_number" > 0
      AND "slide_number" IS NULL AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_offset" IS NULL AND "end_offset" IS NULL AND "start_ms" IS NULL AND "end_ms" IS NULL)
    OR
    ("locator_type" = 'SLIDE' AND "slide_number" > 0
      AND "page_number" IS NULL AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_offset" IS NULL AND "end_offset" IS NULL AND "start_ms" IS NULL AND "end_ms" IS NULL)
    OR
    ("locator_type" = 'SHEET_CELL' AND length(trim("sheet_name")) > 0 AND length(trim("cell_range")) > 0
      AND "page_number" IS NULL AND "slide_number" IS NULL
      AND "start_offset" IS NULL AND "end_offset" IS NULL AND "start_ms" IS NULL AND "end_ms" IS NULL)
    OR
    ("locator_type" = 'TEXT_RANGE' AND "start_offset" >= 0 AND "end_offset" > "start_offset"
      AND "page_number" IS NULL AND "slide_number" IS NULL AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_ms" IS NULL AND "end_ms" IS NULL)
    OR
    ("locator_type" = 'TIME_RANGE' AND "start_ms" >= 0 AND "end_ms" > "start_ms"
      AND "page_number" IS NULL AND "slide_number" IS NULL AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_offset" IS NULL AND "end_offset" IS NULL)
    OR
    ("locator_type" = 'WHOLE_FILE'
      AND "page_number" IS NULL AND "slide_number" IS NULL AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_offset" IS NULL AND "end_offset" IS NULL AND "start_ms" IS NULL AND "end_ms" IS NULL)
  ) IS TRUE);

ALTER TABLE "brand_profiles" ADD CONSTRAINT "brand_profiles_versions_nonnegative"
  CHECK ("current_version_number" >= 0 AND "version" > 0);
ALTER TABLE "brand_profile_versions" ADD CONSTRAINT "brand_profile_versions_version_positive"
  CHECK ("version_number" > 0);
ALTER TABLE "asset_folders" ADD CONSTRAINT "asset_folders_version_positive" CHECK ("version" > 0);
ALTER TABLE "content_assets" ADD CONSTRAINT "content_assets_versions_nonnegative"
  CHECK ("current_version_number" >= 0 AND "version" > 0);
ALTER TABLE "content_asset_versions" ADD CONSTRAINT "content_asset_versions_version_positive"
  CHECK ("version_number" > 0);
ALTER TABLE "content_asset_versions" ADD CONSTRAINT "content_asset_versions_payload_shape"
  CHECK (
    ("body" IS NOT NULL AND "object_key" IS NULL AND "mime_type" IS NULL AND "size" IS NULL AND "sha256" IS NULL
      AND "duration_ms" IS NULL AND "width" IS NULL AND "height" IS NULL)
    OR
    ("body" IS NULL AND "object_key" IS NOT NULL AND "mime_type" IS NOT NULL AND "size" > 0 AND "sha256" IS NOT NULL
      AND ("duration_ms" IS NULL OR "duration_ms" >= 0)
      AND ("width" IS NULL OR "width" > 0) AND ("height" IS NULL OR "height" > 0))
  );
ALTER TABLE "generation_records" ADD CONSTRAINT "generation_records_usage_nonnegative"
  CHECK (
    ("input_tokens" IS NULL OR "input_tokens" >= 0)
    AND ("output_tokens" IS NULL OR "output_tokens" >= 0)
    AND ("reserved_units" IS NULL OR "reserved_units" >= 0)
    AND ("settled_units" IS NULL OR "settled_units" >= 0)
  );
ALTER TABLE "generation_inputs" ADD CONSTRAINT "generation_inputs_ordinal_nonnegative" CHECK ("ordinal" >= 0);

-- PostgreSQL UNIQUE treats NULL parent IDs as distinct, so roots need a partial index.
CREATE UNIQUE INDEX "asset_folders_tenant_root_normalized_name_key"
  ON "asset_folders" ("tenant_id", "normalized_name") WHERE "parent_id" IS NULL;

-- Immutable evidence, version, and provenance records are append-only.
CREATE OR REPLACE FUNCTION app_private.reject_immutable_row_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

DO $triggers$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'knowledge_versions', 'knowledge_evidence', 'brand_profile_versions',
    'content_asset_versions', 'generation_records', 'generation_inputs'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_row_change()',
      table_name || '_append_only', table_name
    );
  END LOOP;
END;
$triggers$;

-- Every tenant-owned table is protected even from its owner unless a bypass role is used.
DO $rls$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'products', 'file_uploads', 'product_files', 'parse_jobs',
    'knowledge_entries', 'knowledge_versions', 'knowledge_evidence',
    'brand_profiles', 'brand_profile_versions', 'asset_folders',
    'content_assets', 'content_asset_versions', 'generation_records', 'generation_inputs'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_private.current_tenant_id()) WITH CHECK (tenant_id = app_private.current_tenant_id())',
      table_name
    );
  END LOOP;
END;
$rls$;

REVOKE ALL ON "products", "file_uploads", "product_files", "parse_jobs",
  "knowledge_entries", "knowledge_versions", "knowledge_evidence",
  "brand_profiles", "brand_profile_versions", "asset_folders",
  "content_assets", "content_asset_versions", "generation_records", "generation_inputs"
  FROM aivoya_app, aivoya_worker;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  "products", "file_uploads", "product_files", "knowledge_entries",
  "brand_profiles", "asset_folders", "content_assets"
  TO aivoya_app;
GRANT SELECT, INSERT ON
  "parse_jobs", "knowledge_versions", "knowledge_evidence", "brand_profile_versions",
  "content_asset_versions", "generation_records", "generation_inputs"
  TO aivoya_app;

GRANT SELECT ON
  "products", "brand_profiles", "brand_profile_versions", "asset_folders"
  TO aivoya_worker;
GRANT SELECT, UPDATE ("status", "updated_at") ON "file_uploads" TO aivoya_worker;
GRANT SELECT, INSERT, UPDATE ON
  "product_files", "parse_jobs", "knowledge_entries", "content_assets"
  TO aivoya_worker;
GRANT SELECT, INSERT ON
  "knowledge_versions", "knowledge_evidence", "content_asset_versions",
  "generation_records", "generation_inputs"
  TO aivoya_worker;

RESET ROLE;
