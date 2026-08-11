import { z } from 'zod'

import type { Prisma } from '../generated/prisma/client.js'
import { getPrismaClient } from '../client.js'

const RequestIdSchema = z.union([
  z.string().uuid(),
  z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/i),
])

const AgentMemoryTransactionContextSchema = z.object({
  tenantId: z.string().uuid(),
  agentId: z.string().trim().min(1).max(120),
  actorId: z.string().uuid(),
  requestId: RequestIdSchema,
})

export type AgentMemoryTransactionContext = Readonly<
  z.infer<typeof AgentMemoryTransactionContextSchema>
>

export async function withAgentMemoryTransaction<T>(
  context: AgentMemoryTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const parsed = AgentMemoryTransactionContextSchema.parse(context)
  return getPrismaClient().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${parsed.tenantId}, true)`
    await tx.$queryRaw`SELECT set_config('app.agent_id', ${parsed.agentId}, true)`
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${parsed.actorId}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${parsed.requestId}, true)`
    return callback(tx)
  })
}

