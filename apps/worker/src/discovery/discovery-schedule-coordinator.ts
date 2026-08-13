import { randomUUID } from 'node:crypto'

import {
  ActiveTenantCatalog,
  DiscoveryScheduleStore,
  withTenantTransaction,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'

import type {
  DiscoveryScheduleMaterializationResult,
  DiscoveryScheduleMaterializer,
} from './discovery-schedule-materializer.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

type TransactionRunner = <T>(
  context: TenantTransactionContext,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>

type Delay = (milliseconds: number, signal: AbortSignal) => Promise<void>

export type DiscoveryScheduleTickSummary = Readonly<{
  claimed: number
  admitted: number
  skipped: number
  paused: number
  retry: number
}>

export type DiscoveryScheduleCoordinatorDependencies = Readonly<{
  tenants: Pick<ActiveTenantCatalog, 'listActiveTenantIds'>
  schedules: Pick<DiscoveryScheduleStore, 'claimDue'>
  materializer: Pick<DiscoveryScheduleMaterializer, 'materialize'>
  owner: string
  leaseMs: number
  claimLimit: number
  intervalMs: number
  transactionRunner?: TransactionRunner
  now?: () => Date
  delay?: Delay
}>

export class DiscoveryScheduleCoordinator {
  private readonly runTransaction: TransactionRunner
  private readonly clock: () => Date
  private readonly delay: Delay

  constructor(private readonly dependencies: DiscoveryScheduleCoordinatorDependencies) {
    if (dependencies.owner.length < 1 || dependencies.owner.length > 120
      || !Number.isSafeInteger(dependencies.leaseMs) || dependencies.leaseMs <= 0
      || !Number.isSafeInteger(dependencies.claimLimit)
      || dependencies.claimLimit < 1 || dependencies.claimLimit > 100
      || !Number.isSafeInteger(dependencies.intervalMs) || dependencies.intervalMs <= 0) {
      throw new RangeError('invalid discovery schedule coordinator configuration')
    }
    this.runTransaction = dependencies.transactionRunner ?? withTenantTransaction
    this.clock = dependencies.now ?? (() => new Date())
    this.delay = dependencies.delay ?? abortableDelay
  }

  async tick(signal?: AbortSignal): Promise<DiscoveryScheduleTickSummary> {
    const summary = mutableSummary()
    const tenantIds = await this.dependencies.tenants.listActiveTenantIds()

    for (const tenantId of tenantIds) {
      if (signal?.aborted) break
      let claims
      try {
        const now = this.clock()
        claims = await this.runTransaction({
          tenantId,
          actorId: SYSTEM_ACTOR_ID,
          requestId: randomUUID(),
        }, (tx) => this.dependencies.schedules.claimDue(tx, {
          tenantId,
          owner: this.dependencies.owner,
          now,
          leaseMs: this.dependencies.leaseMs,
          limit: this.dependencies.claimLimit,
        }))
      } catch {
        summary.retry += 1
        continue
      }

      summary.claimed += claims.length
      for (const claim of claims) {
        if (signal?.aborted) return summary
        let result: DiscoveryScheduleMaterializationResult
        try {
          result = await this.dependencies.materializer.materialize(claim, signal)
        } catch {
          result = 'RETRY'
        }
        increment(summary, result)
      }
    }
    return summary
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        await this.tick(signal)
      } catch {
        // Catalog and transaction infrastructure can fail transiently. The
        // durable schedules remain unchanged, so retry on the normal cadence.
      }
      if (signal.aborted) return
      await this.delay(this.dependencies.intervalMs, signal)
    }
  }
}

type MutableSummary = {
  claimed: number
  admitted: number
  skipped: number
  paused: number
  retry: number
}

function mutableSummary(): MutableSummary {
  return { claimed: 0, admitted: 0, skipped: 0, paused: 0, retry: 0 }
}

function increment(summary: MutableSummary, result: DiscoveryScheduleMaterializationResult): void {
  switch (result) {
    case 'ADMITTED': summary.admitted += 1; break
    case 'SKIPPED': summary.skipped += 1; break
    case 'PAUSED': summary.paused += 1; break
    case 'RETRY': summary.retry += 1; break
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
