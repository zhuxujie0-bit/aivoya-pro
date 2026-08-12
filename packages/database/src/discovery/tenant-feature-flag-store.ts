import { z } from 'zod'

import type { Prisma } from '../generated/prisma/client.js'

export const LIVE_BUYER_DISCOVERY_FEATURE_KEY = 'lieying.live_buyer_discovery' as const

const inputSchema = z.object({
  tenantId: z.string().uuid(),
  key: z.string().min(1).max(96),
}).strict()

export class TenantFeatureFlagStore {
  async isEnabled(
    tx: Prisma.TransactionClient,
    input: Readonly<{ tenantId: string; key: string }>,
  ): Promise<boolean> {
    const parsed = inputSchema.parse(input)
    const flag = await tx.tenantFeatureFlag.findFirst({
      where: {
        tenantId: parsed.tenantId,
        key: parsed.key,
        enabled: true,
        tenant: { status: 'ACTIVE' },
      },
      select: { enabled: true },
    })
    return flag?.enabled === true
  }
}
