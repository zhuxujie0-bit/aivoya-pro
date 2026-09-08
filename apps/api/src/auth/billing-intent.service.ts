import { Injectable } from '@nestjs/common'
import type { CreateBillingIntentRequest } from '@aivoya/contracts'
import { withTenantTransaction } from '@aivoya/database'
import { requestContextStore } from '@aivoya/observability'

import type { SessionPrincipal } from './session-principal.js'

/**
 * Customer-facing billing-intent creation.
 *
 * Uses `withTenantTransaction` (the runtime aivoya_app connection with app.tenant_id set) +
 * Prisma to insert the intent — the same pattern as MeService. This needs NO NodeConfig
 * injection, so it doesn't depend on any token outside AuthModule's own scope.
 */
@Injectable()
export class BillingIntentService {
  async create(
    principal: SessionPrincipal,
    input: CreateBillingIntentRequest,
  ): Promise<{ id: string }> {
    const requestId = requestContextStore.require().requestId
    const row = await withTenantTransaction(
      { tenantId: principal.tenantId, actorId: principal.userId, requestId },
      (tx) =>
        tx.billingIntent.create({
          data: {
            tenantId: principal.tenantId,
            kind: input.kind,
            packId: input.packId ?? null,
            targetPlanKey: input.targetPlanKey ?? null,
            quantity: input.quantity,
            note: input.note ?? null,
            status: 'pending',
            createdById: principal.userId,
          },
          select: { id: true },
        }),
    )
    return { id: row.id }
  }
}
