-- Persist tenant-scoped customs trade snapshots on the existing Company row.
-- Both columns are nullable so this migration is additive and reversible.
ALTER TABLE "Company" ADD COLUMN "tradeStats" JSONB;
ALTER TABLE "Company" ADD COLUMN "tradeCapturedAt" TIMESTAMP(3);
