import { z } from 'zod'

import { getPrismaClient, type DatabaseClient } from '../client.js'

const TenantIdSchema = z.string().uuid()
const AgentOwnerRowSchema = z.object({ agent_id: z.string().trim().min(1).max(120) }).strict()

export class AgentMemoryOwnerCatalog {
  constructor(private readonly database: DatabaseClient = getPrismaClient()) {}

  async listAgentIds(tenantId: string): Promise<string[]> {
    const parsedTenantId = TenantIdSchema.parse(tenantId)
    return this.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${parsedTenantId}, true)`
      const rows = await tx.$queryRaw<Array<{ agent_id: string }>>`
        SELECT agent_id FROM app_private.list_agent_memory_owner_ids()
      `
      return rows.map((row) => AgentOwnerRowSchema.parse(row).agent_id)
    })
  }
}

