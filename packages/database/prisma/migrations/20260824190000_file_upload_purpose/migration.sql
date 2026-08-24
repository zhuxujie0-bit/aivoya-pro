SET ROLE aivoya_owner;

CREATE TYPE "FileUploadPurpose" AS ENUM ('GENERIC', 'CONTENT_ASSET_WORKFLOW');

ALTER TABLE "file_uploads"
  ADD COLUMN "purpose" "FileUploadPurpose" NOT NULL DEFAULT 'GENERIC';

CREATE FUNCTION app_private.guard_file_upload_purpose_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.purpose IS DISTINCT FROM OLD.purpose THEN
    RAISE EXCEPTION 'file upload purpose is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER file_upload_purpose_immutable
BEFORE UPDATE OF purpose ON "file_uploads"
FOR EACH ROW EXECUTE FUNCTION app_private.guard_file_upload_purpose_immutable();

RESET ROLE;
