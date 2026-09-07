-- AlterTable
ALTER TABLE "ImportYetiCompanyProfile"
ADD COLUMN "salesBriefJson" JSONB,
ADD COLUMN "salesBriefModel" TEXT,
ADD COLUMN "salesBriefGeneratedAt" TIMESTAMP(3);
