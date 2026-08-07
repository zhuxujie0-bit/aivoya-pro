-- Add a database-visible email send key so reservation is atomic across
-- processes. Existing JSON-only journal rows are backfilled first.
ALTER TABLE "JobRun" ADD COLUMN "idempotencyKey" TEXT;

UPDATE "JobRun"
SET "idempotencyKey" = json_extract("payload", '$.key')
WHERE "kind" = 'email-send-idempotency'
  AND json_extract("payload", '$.key') IS NOT NULL;

-- Legacy code could create duplicates under concurrency. Keep the safest
-- durable receipt, then the newest deterministic row within that state.
DELETE FROM "JobRun"
WHERE "id" IN (
  SELECT "id"
  FROM (
    SELECT
      "id",
      ROW_NUMBER() OVER (
        PARTITION BY "tenantId", "kind", "idempotencyKey"
        ORDER BY
          CASE COALESCE(json_extract("payload", '$.state'), "status")
            WHEN 'completed' THEN 6
            WHEN 'done' THEN 6
            WHEN 'manual-review' THEN 5
            WHEN 'provider-accepted' THEN 4
            WHEN 'failed' THEN 3
            WHEN 'pending' THEN 2
            ELSE 1
          END DESC,
          "updatedAt" DESC,
          "createdAt" DESC,
          "id" DESC
      ) AS "receiptRank"
    FROM "JobRun"
    WHERE "kind" = 'email-send-idempotency'
      AND "idempotencyKey" IS NOT NULL
  ) AS "rankedReceipts"
  WHERE "receiptRank" > 1
);

CREATE UNIQUE INDEX "JobRun_tenantId_kind_idempotencyKey_key"
ON "JobRun"("tenantId", "kind", "idempotencyKey");
