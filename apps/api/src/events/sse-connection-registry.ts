import type { NodeConfig } from '@aivoya/config'

export class SseConnectionLimitError extends Error {
  readonly code = 'SSE_CONNECTION_LIMIT'
}

export class SseConnectionRegistry {
  private readonly actors = new Map<string, number>()
  private readonly tenants = new Map<string, number>()
  private instanceCount = 0
  private readonly limits: { actor: number; tenant: number; instance: number }

  constructor(reliability: NodeConfig['reliability']) {
    this.limits = {
      actor: reliability.sseUserLimit,
      tenant: reliability.sseTenantLimit,
      instance: reliability.sseInstanceLimit,
    }
  }

  acquire(actorId: string, tenantId: string): () => void {
    if ((this.actors.get(actorId) ?? 0) >= this.limits.actor
      || (this.tenants.get(tenantId) ?? 0) >= this.limits.tenant
      || this.instanceCount >= this.limits.instance) {
      throw new SseConnectionLimitError('SSE connection limit reached')
    }

    this.actors.set(actorId, (this.actors.get(actorId) ?? 0) + 1)
    this.tenants.set(tenantId, (this.tenants.get(tenantId) ?? 0) + 1)
    this.instanceCount += 1
    let released = false
    return () => {
      if (released) return
      released = true
      decrement(this.actors, actorId)
      decrement(this.tenants, tenantId)
      this.instanceCount -= 1
    }
  }
}

function decrement(counts: Map<string, number>, key: string): void {
  const next = (counts.get(key) ?? 1) - 1
  if (next === 0) counts.delete(key)
  else counts.set(key, next)
}
