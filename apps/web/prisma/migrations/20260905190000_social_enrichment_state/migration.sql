-- Persist the result of the paid social lookup so an empty result is not purchased repeatedly.
-- All columns are nullable: existing Company rows keep their prior meaning and remain additive.
ALTER TABLE "Company" ADD COLUMN "socialEnrichmentStatus" TEXT;
ALTER TABLE "Company" ADD COLUMN "socialEnrichmentCheckedAt" TIMESTAMP(3);
ALTER TABLE "Company" ADD COLUMN "socialEnrichmentRetryAt" TIMESTAMP(3);
