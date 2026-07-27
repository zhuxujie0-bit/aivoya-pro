import { randomUUID } from 'node:crypto'
import type { NodeConfig } from '@aivoya/config'
import { jobEnvelopeSchema, type JobEnvelope } from '@aivoya/contracts'
import {
  ActiveTenantCatalog,
  EventStore,
  OutboxStore,
  withTenantTransaction,
  type ClaimedOutbox,
} from '@aivoya/database'
import type { Queue } from 'bullmq'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

export type TenantCatalog = Pick<ActiveTenantCatalog, 'listActiveTenantIds'>
export type DispatchSummary = { claimed: number; dispatched: number; failed: number }
export type DispatchHook = {
  afterClaim?(input: { rows: readonly ClaimedOutbox[]; leaseMs: number }): Promise<void>
  afterQueueAdd?(): Promise<void>
  afterTick?(summary: Readonly<DispatchSummary>): Promise<void>
  beforeSleep?(delayMs: number): Promise<void>
}

export class OutboxDispatcher {
  private readonly store: OutboxStore
  private readonly events = new EventStore()

  constructor(
    private readonly queue: Queue<JobEnvelope>,
    private readonly tenants: TenantCatalog,
    private readonly owner: string,
    private readonly reliability: NodeConfig['reliability'],
    private readonly hook: DispatchHook = {},
  ) {
    this.store = new OutboxStore({
      batchSize: reliability.outboxBatchSize,
      leaseMs: reliability.outboxLeaseMs,
      maxAttempts: reliability.outboxMaxAttempts,
      maxAgeMs: reliability.outboxMaxAgeHours * 60 * 60 * 1_000,
      maxDelayMs: reliability.outboxMaxDelayMs,
    })
  }

  async tick(): Promise<DispatchSummary> {
    const summary: DispatchSummary = { claimed: 0, dispatched: 0, failed: 0 }
    for (const tenantId of await this.tenants.listActiveTenantIds()) {
      const context = { tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() }
      const rows = await withTenantTransaction(context, (tx) => this.store.claimBatch(tx, {
        owner: this.owner,
        now: new Date(),
      }))
      summary.claimed += rows.length
      await this.hook.afterClaim?.({ rows, leaseMs: this.reliability.outboxLeaseMs })

      for (const row of rows) {
        try {
          const envelope = jobEnvelopeSchema.parse(row.internalPayload)
          assertDispatchBinding(row, tenantId, envelope)
          await this.queue.add(envelope.type, envelope, {
            jobId: `${envelope.jobId}-${envelope.generation}`,
          })
          await this.hook.afterQueueAdd?.()
          await withTenantTransaction(context, async (tx) => {
            const updated = await tx.backgroundJob.updateMany({
              where: {
                id: envelope.jobId,
                generation: envelope.generation,
                status: 'ACCEPTED',
              },
              data: { status: 'QUEUED', resourceVersion: { increment: 1 } },
            })
            if (updated.count === 1) {
              const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
              await this.events.append(tx, {
                tenantId,
                visibility: 'TENANT',
                name: 'job.queued',
                schemaVersion: 1,
                aggregateType: 'background_job',
                aggregateId: job.id,
                resourceVersion: job.resourceVersion,
                publicPayload: { jobId: job.id, status: job.status },
                requestId: job.requestId,
                ...(job.correlationId === null ? {} : { correlationId: job.correlationId }),
                occurredAt: new Date(),
              })
            }
            await this.store.markDispatched(tx, row.id, this.owner)
          })
          summary.dispatched += 1
        } catch (caught) {
          const error = caught instanceof Error ? caught : new Error(String(caught))
          try {
            await withTenantTransaction(context, (tx) => this.store.recordFailure(tx, {
              id: row.id,
              owner: this.owner,
              error,
              now: new Date(),
            }))
          } catch (recordingError) {
            const ownsActiveClaim = await withTenantTransaction(
              context,
              (tx) => this.store.ownsActiveClaim(tx, {
                id: row.id,
                owner: this.owner,
                now: new Date(),
              }),
            )
            if (ownsActiveClaim) throw recordingError
          }
          summary.failed += 1
        }
      }
    }
    await this.hook.afterTick?.(summary)
    return summary
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      await this.tick()
      if (signal.aborted) return
      await this.hook.beforeSleep?.(this.reliability.outboxPollMs)
      await abortableDelay(this.reliability.outboxPollMs, signal)
    }
  }
}

function assertDispatchBinding(
  row: ClaimedOutbox,
  tenantId: string,
  envelope: JobEnvelope,
): void {
  if (row.tenantId !== tenantId
    || envelope.tenantId !== tenantId
    || row.backgroundJobId !== envelope.jobId
    || row.eventType !== envelope.type
    || row.schemaVersion !== envelope.schemaVersion) {
    throw new Error('Outbox dispatch binding mismatch')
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
