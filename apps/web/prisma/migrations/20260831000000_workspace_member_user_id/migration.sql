-- Link a WorkspaceMember (lead assignment target) to the canonical login account (User.id
-- in the apps/api auth DB). Enables "assigned to me" scoping: a signed-in user maps to their
-- own WorkspaceMember by userId. Nullable + backfilled lazily; no data migration required.
ALTER TABLE "WorkspaceMember" ADD COLUMN "userId" TEXT;
CREATE INDEX "WorkspaceMember_tenantId_userId_idx" ON "WorkspaceMember"("tenantId", "userId");
