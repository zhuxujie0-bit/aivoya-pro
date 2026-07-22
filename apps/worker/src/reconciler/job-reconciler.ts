import { randomUUID } from 'node:crypto'
import type { NodeConfig } from '@aivoya/config'
import type { JobEnvelope } from '@aivoya/contracts'
import { withTenantTransaction } from '@aivoya/database'
import type { Queue } from 'bullmq'
import type { TenantCatalog } from '../outbox/outbox-dispatcher.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

export type ReconcileSummary = Readonly<{ inspected: number; rebuilt: number; stale: number }>

/** Repairs Redis's rebuildable delivery view from the durable job and Outbox state. */
export class JobReconciler {
  constructor(
    private readonly queue: Queue<JobEnvelope>,
    private readonly tenants: TenantCatalog,
    private readonly reliability: NodeConfig['reliability'],
  ) {}

  async tick(): Promise<ReconcileSummary> {
    const summary = { inspected: 0, rebuilt: 0, stale: 0 }
    for (const tenantId of await this.tenants.listActiveTenantIds()) {
      const context = { tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() }
      const jobs = await withTenantTransaction(context, (tx) => tx.backgroundJob.findMany({
        where: { status: { in: ['ACCEPTED', 'QUEUED', 'RUNNING'] } },
        orderBy: { updatedAt: 'asc' },
        take: 500,
      }))

      for (const job of jobs) {
        summary.inspected += 1
        const queueJob = await this.queue.getJob(`${job.id}-${job.generation}`)
        const heartbeatStale = job.status === 'RUNNING'
          && (job.heartbeatAt?.getTime() ?? 0) < Date.now() - this.reliability.jobStaleAfterMs
        if (queueJob !== undefined || (job.status === 'RUNNING' && !heartbeatStale)) continue

        const repaired = await withTenantTransaction(context, async (tx) => {
          let stale = 0
          if (heartbeatStale) {
            const updated = await tx.backgroundJob.updateMany({
              where: { id: job.id, generation: job.generation, status: 'RUNNING' },
              data: {
                status: 'QUEUED',
                errorCode: 'WORKER_HEARTBEAT_EXPIRED',
                heartbeatAt: null,
                resourceVersion: { increment: 1 },
              },
            })
            stale = updated.count
          }
          const reset = await tx.outboxEvent.updateMany({
            where: {
              backgroundJobId: job.id,
              dedupeKey: `job:${job.id}:${job.generation}`,
              status: { in: ['DISPATCHED', 'PENDING', 'CLAIMED'] },
            },
            data: { status: 'PENDING', availableAt: new Date(), leaseOwner: null, leaseUntil: null },
          })
          return { stale, rebuilt: reset.count }
        })
        summary.stale += repaired.stale
        summary.rebuilt += repaired.rebuilt
      }
    }
    return summary
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      await this.tick()
      if (signal.aborted) return
      await abortableDelay(this.reliability.reconcileIntervalMs, signal)
    }
  }
}

function abortableDelay(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, delayMs)
    signal.addEventListener('abort', finish, { once: true })
  })
}
