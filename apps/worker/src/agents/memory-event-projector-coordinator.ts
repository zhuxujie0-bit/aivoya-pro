import type { AgentMemoryRegistry } from './memory-profile-registry.js'
import type {
  AgentMemoryEventAdapter,
  RegisteredAgentMemoryProfile,
  UnifiedSystemEvent,
} from './memory-profile.js'

export interface MemoryProjectorTenantCatalog {
  listActiveTenantIds(): Promise<readonly string[]>
}

export interface RegisteredMemoryEventSource {
  listEvents(input: Readonly<{
    tenantId: string
    agentId: string
    adapterId: string
    adapterVersion: string
    eventName: string
    aggregateType: string
    limit: number
  }>): Promise<readonly UnifiedSystemEvent[]>
}

export type MemoryEventProjectionError = Readonly<{
  code: 'MEMORY_EVENT_PROJECTION_FAILED' | 'MEMORY_EVENT_TENANT_SCAN_FAILED' | 'MEMORY_EVENT_TICK_FAILED'
  tenantId?: string
  sourceEventId?: string
  agentId?: string
  profileVersion?: string
  adapterId?: string
  adapterVersion?: string
}>

export class MemoryEventProjectorCoordinator {
  constructor(private readonly dependencies: Readonly<{
    tenants: MemoryProjectorTenantCatalog
    registry: AgentMemoryRegistry
    events: RegisteredMemoryEventSource
    projector: Readonly<{
      project(
        registration: RegisteredAgentMemoryProfile,
        adapter: AgentMemoryEventAdapter,
        event: UnifiedSystemEvent,
      ): Promise<unknown>
    }>
    batchSize: number
    intervalMs: number
    onError: (error: MemoryEventProjectionError) => void
  }>) {
    if (!Number.isInteger(dependencies.batchSize) || dependencies.batchSize < 1 || dependencies.batchSize > 100) {
      throw new RangeError('memory event projection batch must be 1..100')
    }
    if (!Number.isInteger(dependencies.intervalMs)
      || dependencies.intervalMs < 10_000 || dependencies.intervalMs > 86_400_000) {
      throw new RangeError('memory event projection interval must be between 10 seconds and 1 day')
    }
  }

  async tick(): Promise<{ tenants: number; events: number; failedEvents: number }> {
    const tenantIds = await this.dependencies.tenants.listActiveTenantIds()
    let events = 0
    let failedEvents = 0
    for (const tenantId of tenantIds) {
      for (const registration of this.dependencies.registry.registrations()) {
        for (const adapter of registration.eventAdapters) {
          let selected: readonly UnifiedSystemEvent[]
          try {
            selected = await this.dependencies.events.listEvents({
              tenantId, agentId: registration.profile.agentId,
              adapterId: adapter.adapterId, adapterVersion: adapter.adapterVersion,
              eventName: adapter.selector.eventName, aggregateType: adapter.selector.aggregateType,
              limit: this.dependencies.batchSize,
            })
          } catch {
            this.dependencies.onError({
              code: 'MEMORY_EVENT_TENANT_SCAN_FAILED', tenantId,
              agentId: registration.profile.agentId,
              profileVersion: registration.profile.profileVersion,
              adapterId: adapter.adapterId, adapterVersion: adapter.adapterVersion,
            })
            continue
          }
          for (const event of selected) {
            events += 1
            try {
              await this.dependencies.projector.project(registration, adapter, event)
            } catch {
              failedEvents += 1
              this.dependencies.onError({
                code: 'MEMORY_EVENT_PROJECTION_FAILED', tenantId, sourceEventId: event.eventId,
                agentId: registration.profile.agentId,
                profileVersion: registration.profile.profileVersion,
                adapterId: adapter.adapterId, adapterVersion: adapter.adapterVersion,
              })
            }
          }
        }
      }
    }
    return { tenants: tenantIds.length, events, failedEvents }
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try { await this.tick() } catch {
        this.dependencies.onError({ code: 'MEMORY_EVENT_TICK_FAILED' })
      }
      await abortableDelay(this.dependencies.intervalMs, signal)
    }
  }
}

async function abortableDelay(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return
  await new Promise<void>((resolve) => {
    const timer = setTimeout(finish, milliseconds)
    signal.addEventListener('abort', finish, { once: true })
    function finish(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
  })
}
