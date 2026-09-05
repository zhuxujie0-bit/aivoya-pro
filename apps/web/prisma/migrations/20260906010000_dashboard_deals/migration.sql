-- T9: the dashboard's final conversion-funnel stage needs an auditable source.
CREATE TABLE "Deal" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'won',
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Deal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Deal_tenantId_status_closedAt_idx" ON "Deal"("tenantId", "status", "closedAt");
CREATE INDEX "Deal_tenantId_leadId_idx" ON "Deal"("tenantId", "leadId");
