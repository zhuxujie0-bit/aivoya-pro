ALTER TABLE "knowledge_evidence"
  ADD COLUMN "archive_entry_path" VARCHAR(512);

ALTER TABLE "knowledge_evidence"
  ADD CONSTRAINT "knowledge_evidence_archive_entry_path_safe"
  CHECK (
    "archive_entry_path" IS NULL
    OR (
      length("archive_entry_path") BETWEEN 1 AND 512
      AND "archive_entry_path" !~ '[[:cntrl:]]'
      AND "archive_entry_path" !~ '^[A-Za-z]:'
      AND "archive_entry_path" NOT LIKE '/%'
      AND "archive_entry_path" NOT LIKE '%/'
      AND "archive_entry_path" NOT LIKE '%//%'
      AND position(E'\\' IN "archive_entry_path") = 0
      AND "archive_entry_path" !~ '(^|/)\.{1,2}(/|$)'
    )
  ) NOT VALID;

ALTER TABLE "knowledge_evidence"
  VALIDATE CONSTRAINT "knowledge_evidence_archive_entry_path_safe";
