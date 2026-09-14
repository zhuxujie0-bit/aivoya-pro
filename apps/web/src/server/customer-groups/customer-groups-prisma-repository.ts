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
  }
}

/** Exposed for callers that already hold a transaction client (kept symmetrical with crm repo). */
export type { GroupPrismaClient }
