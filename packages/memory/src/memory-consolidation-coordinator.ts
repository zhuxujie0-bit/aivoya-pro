import { randomUUID } from 'node:crypto'

import type { MemoryAccessContext } from './contracts.js'
import type { ConsolidationSummary } from './memory-consolidator.js'

export interface MemoryTenantCatalog {
  listActiveTenantIds(): Promise<readonly string[]>
}

export interface MemoryOwnerCatalog {
  listAgentIds(tenantId: string): Promise<readonly string[]>
}

export interface MemoryConsolidationRunner {
  run(context: MemoryAccessContext, now?: Date): Promise<ConsolidationSummary>
}

export type MemoryConsolidationError = Readonly<{
  code: 'MEMORY_CONSOLIDATION_AGENT_FAILED' | 'MEMORY_CONSOLIDATION_TICK_FAILED'
  tenantId?: string
  agentId?: string
}>

export type MemoryConsolidationTickSummary = Readonly<{
  tenants: number
  agents: number
  failedAgents: number
}>

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

export class MemoryConsolidationCoordinator {
  private readonly tenants: MemoryTenantCatalog
  private readonly owners: MemoryOwnerCatalog
  private readonly consolidator: MemoryConsolidationRunner
  private readonly intervalMs: number
  private readonly onError: (error: MemoryConsolidationError) => void

  constructor(input: Readonly<{
    tenants: MemoryTenantCatalog
    owners: MemoryOwnerCatalog
    consolidator: MemoryConsolidationRunner
    intervalMs: number
    onError: (error: MemoryConsolidationError) => void
  }>) {
    if (!Number.isInteger(input.intervalMs) || input.intervalMs < 10_000 || input.intervalMs > 86_400_000) {
      throw new RangeError('memory consolidation interval must be between 10 seconds and 1 day')
    }
    this.tenants = input.tenants
    this.owners = input.owners
    this.consolidator = input.consolidator
    this.intervalMs = input.intervalMs
    this.onError = input.onError
  }

  async tick(now = new Date()): Promise<MemoryConsolidationTickSummary> {
    const tenantIds = await this.tenants.listActiveTenantIds()
    let agents = 0
    let failedAgents = 0

    for (const tenantId of tenantIds) {
      const agentIds = await this.owners.listAgentIds(tenantId)
      for (const agentId of agentIds) {
        agents += 1
        try {
          await this.consolidator.run({
            tenantId,
            agentId,
            actorKind: 'LONG_LIVED',
            actorId: SYSTEM_ACTOR_ID,
            requestId: randomUUID(),
          }, now)
        } catch {
          failedAgents += 1
          this.onError({ code: 'MEMORY_CONSOLIDATION_AGENT_FAILED', tenantId, agentId })
        }
      }
    }

    return { tenants: tenantIds.length, agents, failedAgents }
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        await this.tick()
      } catch {
        this.onError({ code: 'MEMORY_CONSOLIDATION_TICK_FAILED' })
      }
      await abortableDelay(this.intervalMs, signal)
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
