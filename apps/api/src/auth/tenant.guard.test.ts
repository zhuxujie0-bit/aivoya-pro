import { randomUUID } from 'node:crypto'
import type { ExecutionContext } from '@nestjs/common'
import { requestContextStore, type RequestContext } from '@aivoya/observability'
import type { Request } from 'express'
import { describe, expect, it } from 'vitest'
import type { AuthContext } from './auth-context.js'
import { TenantGuard } from './tenant.guard.js'

const auth = (): AuthContext => ({
  actorId: randomUUID(),
  tenantId: randomUUID(),
  membershipId: randomUUID(),
  sessionId: randomUUID(),
  permissions: [],
})

const context = (current: AuthContext): RequestContext => ({
  requestId: randomUUID(),
  traceId: randomUUID(),
  source: 'api',
  actorId: current.actorId,
  tenantId: current.tenantId,
  membershipId: current.membershipId,
  sessionId: current.sessionId,
  permissions: current.permissions,
})

function executionContext(current: AuthContext): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ auth: current }) as Request }),
  } as ExecutionContext
}

describe('TenantGuard trusted context validation', () => {
  it.each(['actorId', 'tenantId', 'membershipId', 'sessionId'] as const)(
    'denies when the established %s is missing',
    async (field) => {
      const principal = auth()
      const missing = { ...context(principal), [field]: null }

      await requestContextStore.run(missing, async () => {
        await expect(new TenantGuard().canActivate(executionContext(principal)))
          .rejects.toMatchObject({ response: { code: 'TENANT_ACCESS_DENIED' } })
      })
    },
  )

  it.each(['actorId', 'tenantId', 'membershipId', 'sessionId'] as const)(
    'denies when the established %s does not match request.auth',
    async (field) => {
      const principal = auth()
      const mismatched = { ...context(principal), [field]: randomUUID() }

      await requestContextStore.run(mismatched, async () => {
        await expect(new TenantGuard().canActivate(executionContext(principal)))
          .rejects.toMatchObject({ response: { code: 'TENANT_ACCESS_DENIED' } })
      })
    },
  )
})
