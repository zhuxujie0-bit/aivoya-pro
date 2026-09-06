CREATE TABLE "GrowthRunRecord" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "productId" TEXT,
    "productName" TEXT,
    "status" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GrowthRunRecord_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "GrowthRunRecord_tenantId_startedAt_idx"
  ON "GrowthRunRecord"("tenantId", "startedAt" DESC);

CREATE TABLE "GrowthRunStepRecord" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "agentKey" TEXT NOT NULL,
    "stepIndex" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "summary" TEXT,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "GrowthRunStepRecord_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GrowthRunStepRecord_runId_agentKey_key"
  ON "GrowthRunStepRecord"("runId", "agentKey");

CREATE INDEX "GrowthRunStepRecord_tenantId_runId_idx"
  ON "GrowthRunStepRecord"("tenantId", "runId");
