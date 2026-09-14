import {
  CustomerGroupError,
  type CustomerGroupRepository,
  type CustomerGroupSummary,
} from "./customer-groups-api"

interface StoredGroup {
  id: string
  tenantId: string
  userId: string
  name: string
  updatedAt: number
  members: Set<string>
}

/**
 * In-memory `CustomerGroupRepository` for tests. Enforces the same invariants as the Prisma
 * repository: per-owner unique names, private ownership (a group is only reachable by its creator),
 * and idempotent membership. `knownLeadIds` optionally restricts which leads can be added, mirroring
 * the Prisma repo's tenant-scoped lead check (unknown ids are silently skipped).
 */
export function createInMemoryCustomerGroupRepository(options: {
  knownLeadIds?: Iterable<string>
} = {}): CustomerGroupRepository {
  const groups = new Map<string, StoredGroup>()
  const knownLeadIds = options.knownLeadIds ? new Set(options.knownLeadIds) : null
  let sequence = 0

  function summarize(group: StoredGroup): CustomerGroupSummary {
    return { id: group.id, name: group.name, memberCount: group.members.size }
  }

  function ownedGroup(tenantId: string, userId: string, groupId: string): StoredGroup {
    const group = groups.get(groupId)
    if (!group || group.tenantId !== tenantId || group.userId !== userId) {
      throw new CustomerGroupError("not_found", "group not found")
    }
    return group
  }

  return {
    async listGroups(tenantId, userId) {
      return [...groups.values()]
        .filter((group) => group.tenantId === tenantId && group.userId === userId)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map(summarize)
    },

    async createGroup({ tenantId, userId, name }) {
      const duplicate = [...groups.values()].some(
        (group) => group.tenantId === tenantId && group.userId === userId && group.name === name,
      )
      if (duplicate) throw new CustomerGroupError("duplicate", "group name already exists")
      sequence += 1
      const group: StoredGroup = {
        id: `group_${sequence}`,
        tenantId,
        userId,
        name,
        updatedAt: sequence,
        members: new Set(),
      }
      groups.set(group.id, group)
      return summarize(group)
    },

    async addMembers({ tenantId, userId, groupId, leadIds }) {
      const group = ownedGroup(tenantId, userId, groupId)
      for (const leadId of leadIds) {
        if (knownLeadIds && !knownLeadIds.has(leadId)) continue
        group.members.add(leadId)
      }
      sequence += 1
      group.updatedAt = sequence
      return summarize(group)
    },

    async removeMember({ tenantId, userId, groupId, leadId }) {
      const group = ownedGroup(tenantId, userId, groupId)
      group.members.delete(leadId)
      sequence += 1
      group.updatedAt = sequence
      return summarize(group)
    },
  }
}
