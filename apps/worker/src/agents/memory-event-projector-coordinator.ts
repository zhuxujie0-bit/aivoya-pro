import { CORE_AGENTS } from './agent-catalog.js'
import type { KnowledgeCorrectionEvent, XiweiCorrectionProjector } from './xiwei-correction-projector.js'

export interface MemoryProjectorTenantCatalog {
  listActiveTenantIds(): Promise<readonly string[]>
}

export interface HumanCorrectionEventSource {
  listHumanCorrections(tenantId: string, limit: number): Promise<readonly KnowledgeCorrectionEvent[]>
}

export type MemoryEventProjectionError = Readonly<{
  code: 'MEMORY_EVENT_PROJECTION_FAILED' | 'MEMORY_EVENT_TENANT_SCAN_FAILED' | 'MEMORY_EVENT_TICK_FAILED'
  tenantId?: string
  sourceEventId?: string
  agentId: 'xiwei'
}>

export class MemoryEventProjectorCoordinator {
  constructor(private readonly dependencies: Readonly<{
    tenants: MemoryProjectorTenantCatalog
    events: HumanCorrectionEventSource
    projector: Pick<XiweiCorrectionProjector, 'project'>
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
      let corrections: readonly KnowledgeCorrectionEvent[]
      try {
        corrections = await this.dependencies.events.listHumanCorrections(
          tenantId,
          this.dependencies.batchSize,
        )
      } catch {
        this.dependencies.onError({
          code: 'MEMORY_EVENT_TENANT_SCAN_FAILED', tenantId, agentId: CORE_AGENTS.xiwei.id,
        })
        continue
      }
      for (const correction of corrections) {
        events += 1
        try {
          await this.dependencies.projector.project(correction)
        } catch {
          failedEvents += 1
          this.dependencies.onError({
            code: 'MEMORY_EVENT_PROJECTION_FAILED',
            tenantId,
            sourceEventId: correction.eventId,
            agentId: CORE_AGENTS.xiwei.id,
          })
        }
      }
    }
    return { tenants: tenantIds.length, events, failedEvents }
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        await this.tick()
      } catch {
        this.dependencies.onError({ code: 'MEMORY_EVENT_TICK_FAILED', agentId: CORE_AGENTS.xiwei.id })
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
