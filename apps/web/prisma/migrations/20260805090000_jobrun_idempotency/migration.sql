-- Add optional idempotency key to JobRun (used by media jobs; NULLs remain distinct in SQLite unique indexes)
ALTER TABLE "JobRun" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "JobRun_tenantId_kind_idempotencyKey_key" ON "JobRun"("tenantId", "kind", "idempotencyKey");
