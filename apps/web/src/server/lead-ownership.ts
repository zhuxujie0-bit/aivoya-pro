import { Prisma, type PrismaClient } from "@prisma/client"

import type { LeadOwnershipScope } from "./search-leads-api"

// Shared lead-ownership predicates. Extracted from the search-leads repository so the
// inbound-email repository can scope conversations by the same "created by me OR
// assigned to one of my workspace-member rows" rule without a cross-repository import.

// Resolve the WorkspaceMember ids linked to a login account, so leads assigned to any of
// that user's member rows count as "visible to me" alongside the ones they created.
export async function resolveOwnerMemberIds(
  client: PrismaClient,
  tenantId: string,
  userId: string,
): Promise<string[]> {
  const members = await client.workspaceMember.findMany({
    where: { tenantId, userId },
    select: { id: true },
  })
  return members.map((member) => member.id)
}

// Raw-SQL ownership predicate for a given Lead alias: null (admins) means no restriction.
export async function ownershipSql(
  client: PrismaClient,
  tenantId: string,
  scope: LeadOwnershipScope | null | undefined,
  alias: string,
): Promise<Prisma.Sql | null> {
  if (!scope) return null
  const memberIds = await resolveOwnerMemberIds(client, tenantId, scope.userId)
  const a = Prisma.raw(alias)
  const clauses: Prisma.Sql[] = [Prisma.sql`${a}."createdByUserId" = ${scope.userId}`]
  if (memberIds.length) clauses.push(Prisma.sql`${a}."ownerMemberId" IN (${Prisma.join(memberIds)})`)
  return Prisma.sql`(${Prisma.join(clauses, " OR ")})`
}

// Prisma-object ownership filter (for findMany where clauses): {} means no restriction.
export async function ownershipPrismaWhere(
  client: PrismaClient,
  tenantId: string,
  scope: LeadOwnershipScope | null | undefined,
): Promise<Prisma.LeadWhereInput> {
  if (!scope) return {}
  const memberIds = await resolveOwnerMemberIds(client, tenantId, scope.userId)
  return {
    OR: [
      { createdByUserId: scope.userId },
      ...(memberIds.length ? [{ ownerMemberId: { in: memberIds } }] : []),
    ],
  }
}
