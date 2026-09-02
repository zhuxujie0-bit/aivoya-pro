-- Evidence-derived reference images are frozen as INPUT_IMAGE artifacts without a FileUpload row:
-- their bytes live at the deterministic product-evidence object key and are keyed
-- 'input-evidence-image:<sha256>'. Keep the strong invariant for uploaded images (upload_id
-- required) and only allow NULL upload_id for that artifact_key prefix.
ALTER TABLE "content_asset_workflow_artifacts" DROP CONSTRAINT "content_asset_workflow_artifacts_upload_check";
ALTER TABLE "content_asset_workflow_artifacts" ADD CONSTRAINT "content_asset_workflow_artifacts_upload_check" CHECK (
  (("kind" = 'INPUT_IMAGE') AND ("upload_id" IS NOT NULL OR "artifact_key" LIKE 'input-evidence-image:%')) OR
  (("kind" <> 'INPUT_IMAGE') AND "upload_id" IS NULL)
);
