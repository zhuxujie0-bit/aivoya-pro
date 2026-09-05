CREATE TABLE "CompanyTradeDetailSnapshot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "companyId" TEXT NOT NULL,
    "importYetiSlug" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "firstShipmentDate" TEXT,
    "lastShipmentDate" TEXT,
    "activeYears" DOUBLE PRECISION,
    "monthsSinceLastShipment" DOUBLE PRECISION,
    "trend" TEXT,
    "monthlyTeuRecent" DOUBLE PRECISION,
    "monthlyTeuPrior" DOUBLE PRECISION,
    "totalShipments" DOUBLE PRECISION,
    "chinaShipmentSharePct" DOUBLE PRECISION,
    "suppliers" JSONB,
    "newSupplierSignal" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "CompanyTradeDetailSnapshot_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CompanyTradeDetailSnapshot_companyId_fkey"
      FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CompanyTradeDetailSnapshot_tenantId_importYetiSlug_key"
  ON "CompanyTradeDetailSnapshot"("tenantId", "importYetiSlug");
CREATE INDEX "CompanyTradeDetailSnapshot_tenantId_companyId_capturedAt_idx"
  ON "CompanyTradeDetailSnapshot"("tenantId", "companyId", "capturedAt");
