import type { NodeConfig } from '@aivoya/config'

export class SseConnectionLimitError extends Error {
  readonly code = 'SSE_CONNECTION_LIMIT'
}

export interface SseConnectionLifecycle {
  notifyShutdown(): Promise<void>
  close(): Promise<void>
}

export class SseConnectionRegistry {
  private readonly actors = new Map<string, number>()
  private readonly tenants = new Map<string, number>()
  private readonly connections = new Map<symbol, SseConnectionLifecycle>()
  private instanceCount = 0
  private readonly limits: { actor: number; tenant: number; instance: number }

  constructor(reliability: NodeConfig['reliability']) {
    this.limits = {
      actor: reliability.sseUserLimit,
      tenant: reliability.sseTenantLimit,
      instance: reliability.sseInstanceLimit,
    }
  }

  acquire(actorId: string, tenantId: string, lifecycle?: SseConnectionLifecycle): () => void {
    if ((this.actors.get(actorId) ?? 0) >= this.limits.actor
      || (this.tenants.get(tenantId) ?? 0) >= this.limits.tenant
      || this.instanceCount >= this.limits.instance) {
      throw new SseConnectionLimitError('SSE connection limit reached')
    }

    this.actors.set(actorId, (this.actors.get(actorId) ?? 0) + 1)
    this.tenants.set(tenantId, (this.tenants.get(tenantId) ?? 0) + 1)
    this.instanceCount += 1
    const connectionId = Symbol('sse-connection')
    if (lifecycle) this.connections.set(connectionId, lifecycle)
    let released = false
    return () => {
      if (released) return
      released = true
      decrement(this.actors, actorId)
      decrement(this.tenants, tenantId)
      this.instanceCount -= 1
      this.connections.delete(connectionId)
    }
  }

  async broadcastShutdown(): Promise<void> {
    await settleAll([...this.connections.values()].map((connection) => connection.notifyShutdown()))
  }

  async closeAll(): Promise<void> {
    await settleAll([...this.connections.values()].map((connection) => connection.close()))
  }
}

async function settleAll(operations: Promise<void>[]): Promise<void> {
  const failures = (await Promise.allSettled(operations))
    .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
    .map((result) => result.reason)
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1) throw new AggregateError(failures, 'SSE connection shutdown failed')
}

function decrement(counts: Map<string, number>, key: string): void {
  const next = (counts.get(key) ?? 1) - 1
  if (next === 0) counts.delete(key)
  else counts.set(key, next)
}
