import { z } from 'zod'
import type { Prisma } from './generated/prisma/client.js'
import { getPrismaClient } from './client.js'

const RequestIdSchema = z.union([
  z.string().uuid(),
  z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/i),
])

const TenantTransactionContextSchema = z.object({
  tenantId: z.string().uuid(),
  actorId: z.string().uuid(),
  requestId: RequestIdSchema,
})

export type TenantTransactionContext = Readonly<
  z.infer<typeof TenantTransactionContextSchema>
>

export async function withTenantTransaction<T>(
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const parsed = TenantTransactionContextSchema.parse(context)

  return getPrismaClient().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${parsed.tenantId}, true)`
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${parsed.actorId}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${parsed.requestId}, true)`
    return callback(tx)
  })
}
