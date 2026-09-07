CREATE TABLE IF NOT EXISTS "GrowthRunAutonomy" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "stopReason" TEXT,
    "product" JSONB NOT NULL,
    "intervalSeconds" INTEGER NOT NULL,
    "maxRounds" INTEGER NOT NULL,
    "maxBudgetMicros" BIGINT NOT NULL,
    "roundBudgetMicros" BIGINT NOT NULL,
    "maxContacts" INTEGER NOT NULL,
    "maxDurationSeconds" INTEGER NOT NULL,
    "roundsStarted" INTEGER NOT NULL DEFAULT 0,
    "roundsCompleted" INTEGER NOT NULL DEFAULT 0,
    "budgetReservedMicros" BIGINT NOT NULL DEFAULT 0,
    "contactsUsed" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "deadlineAt" TIMESTAMP(3) NOT NULL,
    "nextRunAt" TIMESTAMP(3),
    "lastRunId" TEXT,
    "stoppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GrowthRunAutonomy_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "GrowthRunAutonomy_tenantId_key"
  ON "GrowthRunAutonomy"("tenantId");

CREATE INDEX IF NOT EXISTS "GrowthRunAutonomy_status_nextRunAt_idx"
  ON "GrowthRunAutonomy"("status", "nextRunAt");
