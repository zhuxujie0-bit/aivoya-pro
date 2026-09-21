import { randomUUID } from 'node:crypto'
import type { NodeConfig } from '@aivoya/config'
import type { JobEnvelope } from '@aivoya/contracts'
import { withTenantTransaction } from '@aivoya/database'
import type { Queue } from 'bullmq'
import type { TenantCatalog } from '../outbox/outbox-dispatcher.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

export type ReconcileSummary = Readonly<{
  inspected: number
  rebuilt: number
  stale: number
  /** 宿主任务已终结、却还停在半开状态的 checkpoint 数量（见 releaseOrphanedCheckpoints）。 */
  releasedCheckpoints: number
}>

/** Repairs Redis's rebuildable delivery view from the durable job and Outbox state. */
export class JobReconciler {
  constructor(
    private readonly queue: Queue<JobEnvelope>,
    private readonly tenants: TenantCatalog,
    private readonly reliability: NodeConfig['reliability'],
  ) {}

  async tick(): Promise<ReconcileSummary> {
    const summary = { inspected: 0, rebuilt: 0, stale: 0, releasedCheckpoints: 0 }
    for (const tenantId of await this.tenants.listActiveTenantIds()) {
      const context = { tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() }
      summary.releasedCheckpoints += await this.releaseOrphanedCheckpoints(context)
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

  /**
   * 把「宿主任务已经终结、自己却还停在半开状态」的 checkpoint 收进终态。
   *
   * 内容资产的每个付费阶段都有一条 checkpoint，RUNNING / WAITING_PROVIDER 期间它持有那次付费
   * 请求的 requestKeyHash。任务一旦异常终结（重试耗尽变 DEAD、或用户取消），worker 只是靠
   * runningFence 失配自行退出，checkpoint 就永远留在原地——而 startCheckpoint 见到一个
   * 「被弃用任务持有的在飞请求」会直接拒绝新任务并要求「重试那个任务来安全地解决它」，
   * 可那个任务已经终结、永远不会被重试。结果是同一批输入再也生成不出任何东西，且没有任何
   * 自愈路径，只能改库。实测撞到过一次（取消一次生成之后，那批图连续三次生成全部 DEAD 在
   * CONTENT_ASSET_PROVIDER_RECOVERY_REQUIRED）。
   *
   * 取消路径上 ProductionContentAssetWorkflow.cancelJob 已经会就地清一次，让用户当场重试就能用；
   * 这里是覆盖所有终结方式（尤其是 DEAD）的周期兜底，两者互补。
   *
   * 只收 RUNNING 与 WAITING_PROVIDER：PENDING 没开工、也不持有 key（触发器亦只允许它转
   * RUNNING）；SUBMISSION_UNKNOWN 按 guard_content_asset_workflow_checkpoint_update 的规定必须
   * 先转 WAITING_PROVIDER 做供应商侧恢复，不能在这里跳过。
   */
  private async releaseOrphanedCheckpoints(
    context: Readonly<{ tenantId: string; actorId: string; requestId: string }>,
  ): Promise<number> {
    return await withTenantTransaction(context, async (tx) => {
      const orphaned = await tx.contentAssetWorkflowCheckpoint.findMany({
        where: {
          status: { in: ['RUNNING', 'WAITING_PROVIDER'] },
          workflowRun: { backgroundJob: { status: { in: ['DEAD', 'CANCELLED'] } } },
        },
        select: { id: true },
        take: 500,
      })
      if (orphaned.length === 0) return 0
      const released = await tx.contentAssetWorkflowCheckpoint.updateMany({
        where: {
          id: { in: orphaned.map(({ id }) => id) },
          status: { in: ['RUNNING', 'WAITING_PROVIDER'] },
        },
        data: {
          status: 'FAILED',
          failureCode: 'CONTENT_ASSET_OWNER_JOB_TERMINAL',
          finishedAt: new Date(),
          resourceVersion: { increment: 1 },
        },
      })
      return released.count
    })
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
