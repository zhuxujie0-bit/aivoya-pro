ALTER TABLE "knowledge_evidence"
  ADD COLUMN "paragraph_number" INTEGER,
  ADD COLUMN "table_number" INTEGER;

ALTER TABLE "knowledge_evidence" DROP CONSTRAINT "knowledge_evidence_locator_shape";

ALTER TABLE "knowledge_evidence" ADD CONSTRAINT "knowledge_evidence_locator_shape"
  CHECK ((
    ("locator_type" = 'PAGE' AND "page_number" > 0
      AND "paragraph_number" IS NULL AND "table_number" IS NULL
      AND "slide_number" IS NULL AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_offset" IS NULL AND "end_offset" IS NULL AND "start_ms" IS NULL AND "end_ms" IS NULL)
    OR
    ("locator_type" = 'PARAGRAPH' AND "paragraph_number" > 0
      AND "page_number" IS NULL AND "table_number" IS NULL
      AND "slide_number" IS NULL AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_offset" IS NULL AND "end_offset" IS NULL AND "start_ms" IS NULL AND "end_ms" IS NULL)
    OR
    ("locator_type" = 'TABLE' AND "table_number" > 0
      AND "page_number" IS NULL AND "paragraph_number" IS NULL
      AND "slide_number" IS NULL AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_offset" IS NULL AND "end_offset" IS NULL AND "start_ms" IS NULL AND "end_ms" IS NULL)
    OR
    ("locator_type" = 'SLIDE' AND "slide_number" > 0
      AND "page_number" IS NULL AND "paragraph_number" IS NULL AND "table_number" IS NULL
      AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_offset" IS NULL AND "end_offset" IS NULL AND "start_ms" IS NULL AND "end_ms" IS NULL)
    OR
    ("locator_type" = 'SHEET_CELL' AND length(trim("sheet_name")) > 0 AND length(trim("cell_range")) > 0
      AND "page_number" IS NULL AND "paragraph_number" IS NULL AND "table_number" IS NULL
      AND "slide_number" IS NULL AND "start_offset" IS NULL AND "end_offset" IS NULL AND "start_ms" IS NULL AND "end_ms" IS NULL)
    OR
    ("locator_type" = 'TEXT_RANGE' AND "start_offset" >= 0 AND "end_offset" > "start_offset"
      AND "page_number" IS NULL AND "paragraph_number" IS NULL AND "table_number" IS NULL
      AND "slide_number" IS NULL AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_ms" IS NULL AND "end_ms" IS NULL)
    OR
    ("locator_type" = 'TIME_RANGE' AND "start_ms" >= 0 AND "end_ms" > "start_ms"
      AND "page_number" IS NULL AND "paragraph_number" IS NULL AND "table_number" IS NULL
      AND "slide_number" IS NULL AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_offset" IS NULL AND "end_offset" IS NULL)
    OR
    ("locator_type" = 'WHOLE_FILE'
      AND "page_number" IS NULL AND "paragraph_number" IS NULL AND "table_number" IS NULL
      AND "slide_number" IS NULL AND "sheet_name" IS NULL AND "cell_range" IS NULL
      AND "start_offset" IS NULL AND "end_offset" IS NULL AND "start_ms" IS NULL AND "end_ms" IS NULL)
  ) IS TRUE);
