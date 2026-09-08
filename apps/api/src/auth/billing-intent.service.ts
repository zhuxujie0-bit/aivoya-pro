import { Inject, Injectable } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import type { CreateBillingIntentRequest } from '@aivoya/contracts'
import { createBillingIntent } from '@aivoya/database'
import { requestContextStore } from '@aivoya/observability'

import { AUTH_LOGIN_ABUSE_CONFIG } from './auth-login-abuse.service.js'
import type { SessionPrincipal } from './session-principal.js'

/**
 * Customer-facing billing-intent creation.
 *
 * Reuses the globally-provided NodeConfig (AUTH_LOGIN_ABUSE_CONFIG is exported by the
 * @Global() AuthLoginAbuseModule) to reach config.databaseUrl — the app connects as
 * aivoya_app, which has INSERT + RLS on billing_intents. No extra module wiring needed.
 */
@Injectable()
export class BillingIntentService {
  constructor(@Inject(AUTH_LOGIN_ABUSE_CONFIG) private readonly config: NodeConfig) {}

  async create(
    principal: SessionPrincipal,
    input: CreateBillingIntentRequest,
  ): Promise<{ id: string }> {
    const requestId = requestContextStore.require().requestId
    const result = await createBillingIntent(this.config.databaseUrl, {
      tenantId: principal.tenantId,
      actorId: principal.userId,
      kind: input.kind,
      packId: input.packId ?? null,
      targetPlanKey: input.targetPlanKey ?? null,
      quantity: input.quantity,
      note: input.note ?? null,
      now: new Date().toISOString(),
      requestId,
    })
    return { id: result.id }
  }
}
