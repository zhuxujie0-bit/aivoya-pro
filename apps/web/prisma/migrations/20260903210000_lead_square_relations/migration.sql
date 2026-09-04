-- Add the tenant-wide lead square and per-user relationship ledger to the Web legacy store.
CREATE TYPE "LeadSquareStatus" AS ENUM ('LISTED', 'HIDDEN');
CREATE TYPE "UserLeadRelationType" AS ENUM ('SEARCHED', 'CLAIMED', 'IMPORTED');
CREATE TYPE "UserLeadRelationStatus" AS ENUM ('ACTIVE', 'RELEASED');

ALTER TABLE "Lead"
ADD COLUMN "squareStatus" "LeadSquareStatus" NOT NULL DEFAULT 'LISTED';

ALTER TABLE "Contact"
ADD COLUMN "enrichedAt" TIMESTAMP(3);

CREATE TABLE "UserLeadRelation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "userId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "relationType" "UserLeadRelationType" NOT NULL,
    "status" "UserLeadRelationStatus" NOT NULL DEFAULT 'ACTIVE',
    "claimedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserLeadRelation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "UserLeadRelation_status_release_check" CHECK (
      ("status" = 'ACTIVE' AND "releasedAt" IS NULL)
      OR ("status" = 'RELEASED' AND "releasedAt" IS NOT NULL)
    ),
    CONSTRAINT "UserLeadRelation_claim_time_check" CHECK (
      ("relationType" = 'CLAIMED' AND "claimedAt" IS NOT NULL)
      OR ("relationType" <> 'CLAIMED' AND "claimedAt" IS NULL)
    )
);

CREATE UNIQUE INDEX "UserLeadRelation_tenantId_userId_leadId_relationType_key"
ON "UserLeadRelation"("tenantId", "userId", "leadId", "relationType");

CREATE INDEX "UserLeadRelation_user_active_updated_idx"
ON "UserLeadRelation"("tenantId", "userId", "status", "updatedAt" DESC, "leadId");

CREATE INDEX "UserLeadRelation_lead_active_type_idx"
ON "UserLeadRelation"("tenantId", "leadId", "status", "relationType");

CREATE UNIQUE INDEX "UserLeadRelation_one_active_claim_idx"
ON "UserLeadRelation"("tenantId", "leadId")
WHERE "relationType" = 'CLAIMED' AND "status" = 'ACTIVE';

ALTER TABLE "UserLeadRelation"
ADD CONSTRAINT "UserLeadRelation_tenantId_leadId_fkey"
FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead"("tenantId", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve existing creator provenance. Import-like sources become IMPORTED; all other creators
-- become SEARCHED because the legacy rows do not carry a stronger provenance classification.
INSERT INTO "UserLeadRelation" (
  "id", "tenantId", "userId", "leadId", "relationType", "status", "version", "createdAt", "updatedAt"
)
SELECT
  'backfill-creator-' || md5(l."tenantId" || ':' || l.id || ':' || l."createdByUserId"),
  l."tenantId",
  l."createdByUserId",
  l.id,
  CASE WHEN EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(l."sourceIds"::jsonb) AS source_id(value)
    WHERE source_id.value ~* '(csv|desktop|overseas|import)'
  ) OR EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(l."sourceIds"::jsonb) AS source_id(value)
    JOIN "SearchSource" search_source
      ON search_source."tenantId" = l."tenantId"
      AND (search_source.id = source_id.value OR search_source.id LIKE '%"' || source_id.value || '"]')
    WHERE search_source.operation = 'lead_import'
      OR search_source."providerId" ~* '(csv|desktop|overseas|import)'
  ) THEN 'IMPORTED'::"UserLeadRelationType" ELSE 'SEARCHED'::"UserLeadRelationType" END,
  'ACTIVE',
  1,
  l."createdAt",
  l."updatedAt"
FROM "Lead" l
WHERE NULLIF(BTRIM(l."createdByUserId"), '') IS NOT NULL
ON CONFLICT ("tenantId", "userId", "leadId", "relationType") DO NOTHING;

-- ownerMemberId is a WorkspaceMember id. Resolve it to the actor userId; unresolved historical
-- owners are deliberately not guessed and remain visible in the tenant square.
INSERT INTO "UserLeadRelation" (
  "id", "tenantId", "userId", "leadId", "relationType", "status", "claimedAt", "version", "createdAt", "updatedAt"
)
SELECT
  'backfill-owner-' || md5(l."tenantId" || ':' || l.id || ':' || wm."userId"),
  l."tenantId",
  wm."userId",
  l.id,
  'CLAIMED',
  'ACTIVE',
  l."updatedAt",
  1,
  l."createdAt",
  l."updatedAt"
FROM "Lead" l
JOIN "WorkspaceMember" wm
  ON wm."tenantId" = l."tenantId" AND wm.id = l."ownerMemberId"
WHERE NULLIF(BTRIM(l."ownerMemberId"), '') IS NOT NULL
  AND NULLIF(BTRIM(wm."userId"), '') IS NOT NULL
ON CONFLICT ("tenantId", "userId", "leadId", "relationType") DO NOTHING;

-- Rollback SQL (manual, data-destructive; execute only after an approved rollback window):
-- DROP TABLE "UserLeadRelation";
-- ALTER TABLE "Contact" DROP COLUMN "enrichedAt";
-- ALTER TABLE "Lead" DROP COLUMN "squareStatus";
-- DROP TYPE "UserLeadRelationStatus";
-- DROP TYPE "UserLeadRelationType";
-- DROP TYPE "LeadSquareStatus";
