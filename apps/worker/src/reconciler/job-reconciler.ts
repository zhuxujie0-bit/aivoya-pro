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
      const scanStartedAt = new Date()
      let cursor: { createdAt: Date; id: string } | undefined

      while (true) {
        const jobs = await withTenantTransaction(context, (tx) => tx.backgroundJob.findMany({
          where: {
            status: { in: ['ACCEPTED', 'QUEUED', 'RUNNING'] },
            AND: [
              { createdAt: { lte: scanStartedAt } },
              ...(cursor === undefined ? [] : [{ OR: [
                { createdAt: { gt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { gt: cursor.id } },
              ] }]),
            ],
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: 500,
        }))

        for (const job of jobs) {
          summary.inspected += 1
          const queueJob = await this.queue.getJob(`${job.id}-${job.generation}`)
          const heartbeatStale = job.status === 'RUNNING'
            && (job.heartbeatAt?.getTime() ?? 0) < Date.now() - this.reliability.jobStaleAfterMs
          // 心跳过期优先于队列视图。worker 被 kill / 重启时，BullMQ 留在 Redis 里的那条 job
          // 记录并不会消失；把它当成「任务还活着」的证据，僵死任务就永远回收不掉——真机现象：
          // 一个 RUNNING 任务在 worker 重启那一刻被打断，心跳停了 75 分钟，reconciler 每轮都
          // 因为「队列里还有它」而跳过，界面一直转圈且无从叫停。心跳才是执行体活着的证据。
          if (!heartbeatStale && (queueJob !== undefined || job.status === 'RUNNING')) continue

          const repaired = await withTenantTransaction(context, async (tx) => {
            let stale = 0
            if (heartbeatStale) {
              const updated = await tx.backgroundJob.updateMany({
                where: {
                  id: job.id,
                  generation: job.generation,
                  status: 'RUNNING',
                  heartbeatAt: job.heartbeatAt,
                },
                data: {
                  status: 'QUEUED',
                  errorCode: 'WORKER_HEARTBEAT_EXPIRED',
                  heartbeatAt: null,
                  resourceVersion: { increment: 1 },
                },
              })
              stale = updated.count
              if (stale === 0) return { stale: 0, rebuilt: 0 }
            }
            const resetAt = new Date()
            const reset = await tx.outboxEvent.updateMany({
              where: {
                backgroundJobId: job.id,
                dedupeKey: `job:${job.id}:${job.generation}`,
                OR: [
                  { status: { in: ['DISPATCHED', 'PENDING'] } },
                  { status: 'CLAIMED', leaseUntil: { lte: resetAt } },
                ],
              },
              data: { status: 'PENDING', availableAt: resetAt, leaseOwner: null, leaseUntil: null },
            })
            return { stale, rebuilt: reset.count }
          })
          summary.stale += repaired.stale
          summary.rebuilt += repaired.rebuilt
        }

        if (jobs.length < 500) break
        const last = jobs.at(-1)!
        cursor = { createdAt: last.createdAt, id: last.id }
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
