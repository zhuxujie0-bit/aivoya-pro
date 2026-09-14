-- Named customer groups (checklist task 8). A group is PRIVATE to its creator: scoped by
-- (tenantId, userId), only its owner can see it or add members. Membership is a join table to
-- Lead, keyed by (tenantId, leadId) so it cascades with the lead and with the group. This
-- replaces the never-shipped "List" concept from the naming table with a real, persistent group.
CREATE TABLE "CustomerGroup" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CustomerGroup_pkey" PRIMARY KEY ("id")
);

-- One group name per owner (per tenant). Owner-scoped recency index for the group dropdown.
CREATE UNIQUE INDEX "CustomerGroup_tenantId_userId_name_key" ON "CustomerGroup" ("tenantId", "userId", "name");
CREATE INDEX "CustomerGroup_owner_updated_idx" ON "CustomerGroup" ("tenantId", "userId", "updatedAt" DESC);

CREATE TABLE "CustomerGroupMembership" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "groupId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "addedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerGroupMembership_pkey" PRIMARY KEY ("id")
);

-- A lead appears at most once per group (idempotent add). Reverse lookup by lead for group filtering.
CREATE UNIQUE INDEX "CustomerGroupMembership_tenantId_groupId_leadId_key" ON "CustomerGroupMembership" ("tenantId", "groupId", "leadId");
CREATE INDEX "CustomerGroupMembership_lead_idx" ON "CustomerGroupMembership" ("tenantId", "leadId");

ALTER TABLE "CustomerGroupMembership"
    ADD CONSTRAINT "CustomerGroupMembership_groupId_fkey"
    FOREIGN KEY ("groupId") REFERENCES "CustomerGroup" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CustomerGroupMembership"
    ADD CONSTRAINT "CustomerGroupMembership_tenantId_leadId_fkey"
    FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead" ("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
