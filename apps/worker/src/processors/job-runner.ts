import { randomUUID } from 'node:crypto'
import { jobEnvelopeSchema, type JobEnvelope } from '@aivoya/contracts'
import type { NodeConfig } from '@aivoya/config'
import {
  EventStore,
  QuotaService,
  jobQuotaOperationKeys,
  withTenantTransaction,
  type Prisma,
} from '@aivoya/database'
import { UnrecoverableError, type Job } from 'bullmq'
import type { JobProcessor } from './echo.processor.js'
import { classifyJobError, JobExecutionError, type JobErrorClassification } from './job-errors.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

export class JobRunner {
  private readonly events = new EventStore()

  constructor(
    private readonly processors: Map<string, JobProcessor>,
    private readonly reliability: NodeConfig['reliability'],
    private readonly quota: QuotaService,
  ) {}

  async run(bullJob: Job<JobEnvelope>): Promise<void> {
    const envelope = jobEnvelopeSchema.parse(bullJob.data)
    const context = { tenantId: envelope.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() }
    const attemptNumber = bullJob.attemptsMade + 1
    const persisted = await withTenantTransaction(context, async (tx) => {
      const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
      if (job.generation !== envelope.generation || isTerminal(job.status)) return null
      if (job.status === 'ACCEPTED') {
        const queued = await tx.backgroundJob.updateMany({
          where: { id: job.id, generation: envelope.generation, status: 'ACCEPTED' },
          data: { status: 'QUEUED', resourceVersion: { increment: 1 } },
        })
        if (queued.count === 1) {
          const queuedJob = await tx.backgroundJob.findUniqueOrThrow({ where: { id: job.id } })
          await this.events.append(tx, this.eventInput(queuedJob, 'job.queued', {
            jobId: queuedJob.id,
            status: queuedJob.status,
          }))
        }
      }
      const transitioned = await tx.backgroundJob.updateMany({
        where: { id: job.id, generation: envelope.generation, status: 'QUEUED' },
        data: {
          status: 'RUNNING',
          startedAt: job.startedAt ?? new Date(),
          heartbeatAt: new Date(),
          progress: 0,
          resourceVersion: { increment: 1 },
        },
      })
      if (transitioned.count === 0) return null
      const updated = await tx.backgroundJob.findUniqueOrThrow({ where: { id: job.id } })
      await this.events.append(tx, this.eventInput(updated, 'job.running', {
        jobId: updated.id,
        status: updated.status,
        attempt: attemptNumber,
      }))
      return updated
    })
    if (persisted === null) return

    const processor = this.processors.get(envelope.type)
    if (!processor) {
      return this.fail(envelope, attemptNumber, persisted.maxAttempts,
        new JobExecutionError('JOB_TYPE_DISABLED', 'Job type is not enabled in this environment', false))
    }

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(new JobExecutionError(
      'JOB_TIMEOUT', `JOB_TIMEOUT after ${this.reliability.jobTimeoutMs}ms`, true,
    )), this.reliability.jobTimeoutMs)
    const heartbeat = setInterval(() => {
      void withTenantTransaction(context, (tx) => tx.backgroundJob.updateMany({
        where: { id: envelope.jobId, generation: envelope.generation, status: 'RUNNING' },
        data: { heartbeatAt: new Date() },
      })).catch(() => undefined)
    }, this.reliability.jobHeartbeatMs)

    try {
      const result = await processor.execute(persisted.input, {
        signal: controller.signal,
        reportProgress: (progress) => this.progress(envelope, progress),
      })
      controller.signal.throwIfAborted()
      await withTenantTransaction(context, async (tx) => {
        const keys = jobQuotaOperationKeys(envelope.jobId, envelope.generation)
        await this.quota.commit(tx, context, { operationKey: keys.commit, reserveOperationKey: keys.reserve })
        await tx.echoJobResult.upsert({
          where: { backgroundJobId: envelope.jobId },
          create: {
            tenantId: envelope.tenantId,
            backgroundJobId: envelope.jobId,
            echoed: result.echoed,
            completedAt: new Date(result.completedAt),
          },
          update: {},
        })
        const changed = await tx.backgroundJob.updateMany({
          where: { id: envelope.jobId, generation: envelope.generation, status: 'RUNNING' },
          data: {
            status: 'SUCCEEDED',
            result,
            progress: 100,
            finishedAt: new Date(),
            heartbeatAt: new Date(),
            attemptCount: { increment: 1 },
            resourceVersion: { increment: 1 },
            errorCode: null,
            errorMessage: null,
          },
        })
        await this.appendAttempt(tx, envelope, attemptNumber, 'SUCCEEDED', null)
        if (changed.count === 1) {
          const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
          await this.events.append(tx, this.eventInput(job, 'job.succeeded', { jobId: job.id, status: job.status, result }))
        }
      })
    } catch (caught) {
      await this.fail(
        envelope,
        attemptNumber,
        persisted.maxAttempts,
        controller.signal.aborted ? controller.signal.reason : caught,
      )
    } finally {
      clearTimeout(timeout)
      clearInterval(heartbeat)
    }
  }

  private async progress(envelope: JobEnvelope, progress: number): Promise<void> {
    const context = { tenantId: envelope.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() }
    await withTenantTransaction(context, async (tx) => {
      const job = await tx.backgroundJob.update({
        where: { id: envelope.jobId },
        data: { progress, heartbeatAt: new Date(), resourceVersion: { increment: 1 } },
      })
      await this.events.append(tx, this.eventInput(job, 'job.progress', { jobId: job.id, progress }))
    })
  }

  private async fail(
    envelope: JobEnvelope,
    attemptNumber: number,
    maxAttempts: number,
    caught: unknown,
  ): Promise<never> {
    const classified = classifyJobError(caught)
    const terminal = !classified.retryable || attemptNumber >= maxAttempts
    const context = { tenantId: envelope.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() }
    await withTenantTransaction(context, async (tx) => {
      await this.appendAttempt(tx, envelope, attemptNumber, terminal ? 'DEAD' : 'RETRY', classified)
      if (terminal) {
        const keys = jobQuotaOperationKeys(envelope.jobId, envelope.generation)
        await this.quota.release(tx, context, { operationKey: keys.release, reserveOperationKey: keys.reserve })
      }
      const job = await tx.backgroundJob.update({
        where: { id: envelope.jobId },
        data: {
          status: terminal ? 'DEAD' : 'QUEUED',
          attemptCount: { increment: 1 },
          errorCode: classified.code,
          errorMessage: classified.safeMessage,
          finishedAt: terminal ? new Date() : null,
          resourceVersion: { increment: 1 },
        },
      })
      if (terminal) {
        await tx.deadLetterEntry.create({
          data: {
            tenantId: envelope.tenantId,
            backgroundJobId: envelope.jobId,
            generation: envelope.generation,
            reasonCode: classified.code,
            errorClass: caught instanceof Error ? caught.name : 'UnknownError',
            safeError: { code: classified.code, message: classified.safeMessage },
          },
        })
        await this.events.append(tx, this.eventInput(job, 'job.failed', {
          jobId: job.id,
          status: job.status,
          errorCode: classified.code,
        }))
      }
    })
    if (terminal) throw new UnrecoverableError(`${classified.code}: ${classified.safeMessage}`)
    throw new Error(`${classified.code}: ${classified.safeMessage}`)
  }

  private appendAttempt(
    tx: Prisma.TransactionClient,
    envelope: JobEnvelope,
    attempt: number,
    outcome: string,
    error: JobErrorClassification | null,
  ) {
    return tx.jobAttempt.createMany({
      data: [{
        tenantId: envelope.tenantId,
        backgroundJobId: envelope.jobId,
        generation: envelope.generation,
        attemptNumber: attempt,
        workerId: process.env.HOSTNAME ?? `worker-${process.pid}`,
        startedAt: new Date(),
        finishedAt: new Date(),
        outcome,
        errorClass: error ? 'JobExecutionError' : null,
        errorCode: error?.code ?? null,
        errorMessage: error?.safeMessage ?? null,
        durationMs: 0,
      }],
      skipDuplicates: true,
    })
  }

  private eventInput(
    job: { tenantId: string; id: string; resourceVersion: number; requestId: string; correlationId: string | null },
    name: 'job.queued' | 'job.running' | 'job.progress' | 'job.succeeded' | 'job.failed',
    publicPayload: Record<string, unknown>,
  ) {
    return {
      tenantId: job.tenantId,
      visibility: 'TENANT' as const,
      name,
      schemaVersion: 1 as const,
      aggregateType: 'background_job' as const,
      aggregateId: job.id,
      resourceVersion: job.resourceVersion,
      publicPayload: publicPayload as Prisma.InputJsonObject,
      requestId: job.requestId,
      ...(job.correlationId === null ? {} : { correlationId: job.correlationId }),
      occurredAt: new Date(),
    }
  }
}

function isTerminal(status: string): boolean {
  return ['SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED'].includes(status)
}
