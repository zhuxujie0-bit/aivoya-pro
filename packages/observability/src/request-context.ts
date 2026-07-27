import { AsyncLocalStorage } from 'node:async_hooks'
import type { PermissionKey } from '@aivoya/contracts'

export type RequestContext = {
  requestId: string
  traceId: string
  source: 'api' | 'worker' | 'dispatcher' | 'reconciler' | 'system'
  spanId?: string
  correlationId?: string
  causationId?: string
  actorId: string | null
  tenantId: string | null
  membershipId: string | null
  sessionId: string | null
  permissions: readonly PermissionKey[]
  jobId?: string
  jobType?: string
  generation?: number
  attempt?: number
}

export interface RequestContextStore {
  run<T>(context: RequestContext, callback: () => T): T
  get(): RequestContext | undefined
  require(): RequestContext
  assign(patch: Partial<RequestContext>): RequestContext
}

class NodeRequestContextStore implements RequestContextStore {
  readonly #storage = new AsyncLocalStorage<RequestContext>()

  run<T>(context: RequestContext, callback: () => T): T {
    return this.#storage.run(Object.freeze({ ...context }), callback)
  }

  get(): RequestContext | undefined {
    return this.#storage.getStore()
  }

  require(): RequestContext {
    const context = this.get()
    if (!context) throw new Error('REQUEST_CONTEXT_MISSING')
    return context
  }

  assign(patch: Partial<RequestContext>): RequestContext {
    const current = this.require()
    const next = Object.freeze({ ...current, ...patch })
    this.#storage.enterWith(next)
    return next
  }
}

export const requestContextStore: RequestContextStore = new NodeRequestContextStore()
