-- Dashboard deal cards need a tenant-scoped amount and currency without introducing an order model.
ALTER TABLE "Deal" ADD COLUMN "amount" DECIMAL(18,2);
ALTER TABLE "Deal" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD';
