import { Prisma, type PrismaClient } from "@prisma/client"

import {
  CustomerGroupError,
  type CustomerGroupRepository,
  type CustomerGroupSummary,
} from "./customer-groups-api"

type GroupPrismaClient = PrismaClient | Prisma.TransactionClient

/** Prisma-backed `CustomerGroupRepository`. All reads/writes are scoped to (tenantId, userId). */
export function createPrismaCustomerGroupRepository(client: PrismaClient): CustomerGroupRepository {
  async function summarize(group: { id: string; name: string }): Promise<CustomerGroupSummary> {
    const memberCount = await client.customerGroupMembership.count({ where: { groupId: group.id } })
    return { id: group.id, name: group.name, memberCount }
  }

  /** Load a group only if it belongs to this user; otherwise it does not exist to them. */
  async function ownedGroup(tenantId: string, userId: string, groupId: string) {
    const group = await client.customerGroup.findFirst({
      where: { id: groupId, tenantId, userId },
      select: { id: true, name: true },
    })
    if (!group) throw new CustomerGroupError("not_found", "group not found")
    return group
  }

  return {
    async listGroups(tenantId, userId) {
      const groups = await client.customerGroup.findMany({
        where: { tenantId, userId },
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          name: true,
          _count: { select: { memberships: true } },
        },
      })
      return groups.map((group) => ({ id: group.id, name: group.name, memberCount: group._count.memberships }))
    },

    async createGroup({ tenantId, userId, name }) {
      try {
        const group = await client.customerGroup.create({
          data: { tenantId, userId, name },
          select: { id: true, name: true },
        })
        return { id: group.id, name: group.name, memberCount: 0 }
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new CustomerGroupError("duplicate", "group name already exists")
        }
        throw error
      }
    },

    async addMembers({ tenantId, userId, groupId, leadIds }) {
      const group = await ownedGroup(tenantId, userId, groupId)
      // Only attach leads that actually exist in this tenant — prevents FK violations and
      // stops a caller from smuggling another tenant's lead id into their group.
      const existing = await client.lead.findMany({
        where: { tenantId, id: { in: [...leadIds] } },
        select: { id: true },
      })
      if (existing.length > 0) {
        await client.customerGroupMembership.createMany({
          data: existing.map((lead) => ({ tenantId, groupId, leadId: lead.id, addedByUserId: userId })),
          skipDuplicates: true,
        })
        // Touch the group so it sorts to the top of the recency-ordered dropdown.
        await client.customerGroup.update({ where: { id: groupId }, data: { updatedAt: new Date() } })
      }
      return summarize(group)
    },

    async removeMember({ tenantId, userId, groupId, leadId }) {
      const group = await ownedGroup(tenantId, userId, groupId)
      await client.customerGroupMembership.deleteMany({ where: { tenantId, groupId, leadId } })
      return summarize(group)
    },

    async renameGroup({ tenantId, userId, groupId, name }) {
      // Ownership first: a group that isn't this user's simply doesn't exist to them, so we must
      // answer `not_found` rather than leaking a duplicate-name signal about someone else's group.
      await ownedGroup(tenantId, userId, groupId)
      try {
        // `updatedAt` is @updatedAt, so a rename also refreshes the group's position in the
        // recency-ordered dropdown — same effect as addMembers' explicit touch.
        const group = await client.customerGroup.update({
          where: { id: groupId },
          data: { name },
          select: { id: true, name: true },
        })
        return summarize(group)
      } catch (error) {
        // @@unique([tenantId, userId, name]) — renaming onto one of the user's own group names.
        // Renaming to the group's current name hits the same row and is therefore not a conflict.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new CustomerGroupError("duplicate", "group name already exists")
        }
        throw error
      }
    },

    async deleteGroup({ tenantId, userId, groupId }) {
      await ownedGroup(tenantId, userId, groupId)
      await client.$transaction(async (transaction) => {
        // The groupId FK is ON DELETE CASCADE, so the database would clear these rows on its own.
        // We still delete them explicitly: it keeps the intent readable, keeps the behaviour if the
        // schema ever moves to Prisma-emulated referential integrity, and scopes the delete by
        // tenantId. Only the join rows go — Lead is never deleted, so the customers stay in the
        // library and can be regrouped elsewhere.
        await transaction.customerGroupMembership.deleteMany({ where: { tenantId, groupId } })
        // deleteMany (not delete) re-asserts ownership in the same statement and stays idempotent
        // if a concurrent request already removed the group — no P2025 to translate.
        await transaction.customerGroup.deleteMany({ where: { id: groupId, tenantId, userId } })
      })
    },
  }
}

/** Exposed for callers that already hold a transaction client (kept symmetrical with crm repo). */
export type { GroupPrismaClient }
