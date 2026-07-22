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
import { executeProcessorWithTimeout } from './processor-execution.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

type ExecutionToken = { attemptNumber: number; resourceVersion: number }
type ClaimedExecution = Readonly<{
  input: Prisma.JsonValue
  maxAttempts: number
  token: ExecutionToken
}>

class JobInfrastructureError extends Error {
  constructor(readonly cause: unknown) {
    super('Job execution infrastructure failed')
  }
}

export class JobRunner {
  private readonly events = new EventStore()

  constructor(
    private readonly processors: Map<string, JobProcessor>,
    private readonly reliability: NodeConfig['reliability'],
    private readonly quota: QuotaService,
  ) {}

  async run(bullJob: Job<JobEnvelope>): Promise<void> {
    const envelope = jobEnvelopeSchema.parse(bullJob.data)
    const context = executionContext(envelope.tenantId)
    const claimed = await this.claim(envelope, context)
    if (claimed === null) return

    const processor = this.processors.get(envelope.type)
    if (!processor) {
      return this.fail(envelope, claimed.token, claimed.maxAttempts,
        new JobExecutionError('JOB_TYPE_DISABLED', 'Job type is not enabled in this environment', false))
    }

    const controller = new AbortController()
    const heartbeat = setInterval(() => {
      void this.heartbeat(envelope, claimed.token).catch(() => undefined)
    }, this.reliability.jobHeartbeatMs)
    let result: Awaited<ReturnType<JobProcessor['execute']>>
    try {
      const processorPromise = processor.execute(claimed.input, {
        signal: controller.signal,
        reportProgress: async (progress) => {
          try {
            await this.progress(envelope, claimed.token, progress)
          } catch (caught) {
            throw new JobInfrastructureError(caught)
          }
        },
      })
      result = await executeProcessorWithTimeout(
        processorPromise,
        controller,
        this.reliability.jobTimeoutMs,
      )
    } catch (caught) {
      if (caught instanceof JobInfrastructureError) throw caught.cause
      return this.fail(envelope, claimed.token, claimed.maxAttempts, caught)
    } finally {
      clearInterval(heartbeat)
    }

    await this.succeed(envelope, claimed.token, result)
  }

  private async claim(
    envelope: JobEnvelope,
    context: ReturnType<typeof executionContext>,
  ): Promise<ClaimedExecution | null> {
    return withTenantTransaction(context, async (tx) => {
      const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
      if (job.tenantId !== envelope.tenantId || job.generation !== envelope.generation || isTerminal(job.status)) return null
      if (job.status === 'ACCEPTED') {
        const queued = await tx.backgroundJob.updateMany({
          where: { tenantId: envelope.tenantId, id: job.id, generation: envelope.generation, status: 'ACCEPTED' },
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

      const startedAt = new Date()
      const transitioned = await tx.backgroundJob.updateMany({
        where: {
          tenantId: envelope.tenantId,
          id: job.id,
          generation: envelope.generation,
          status: 'QUEUED',
          attemptCount: job.attemptCount,
        },
        data: {
          status: 'RUNNING',
          startedAt: job.startedAt ?? startedAt,
          heartbeatAt: startedAt,
          progress: 0,
          attemptCount: { increment: 1 },
          resourceVersion: { increment: 1 },
        },
      })
      if (transitioned.count === 0) return null

      const updated = await tx.backgroundJob.findUniqueOrThrow({ where: { id: job.id } })
      await this.events.append(tx, this.eventInput(updated, 'job.running', {
        jobId: updated.id,
        status: updated.status,
        attempt: updated.attemptCount,
      }))
      return {
        input: updated.input,
        maxAttempts: updated.maxAttempts,
        token: { attemptNumber: updated.attemptCount, resourceVersion: updated.resourceVersion },
      }
    })
  }

  private async heartbeat(envelope: JobEnvelope, token: ExecutionToken): Promise<void> {
    const context = executionContext(envelope.tenantId)
    await withTenantTransaction(context, (tx) => tx.backgroundJob.updateMany({
        where: this.runningFence(envelope, token),
        data: { heartbeatAt: new Date() },
      }))
  }

  private async progress(envelope: JobEnvelope, token: ExecutionToken, progress: number): Promise<void> {
    const context = executionContext(envelope.tenantId)
    const resourceVersion = await withTenantTransaction(context, async (tx) => {
      const changed = await tx.backgroundJob.updateMany({
        where: this.runningFence(envelope, token),
        data: { progress, heartbeatAt: new Date(), resourceVersion: { increment: 1 } },
      })
      if (changed.count === 0) return null
      const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
      await this.events.append(tx, this.eventInput(job, 'job.progress', { jobId: job.id, progress }))
      return job.resourceVersion
    })
    if (resourceVersion !== null) token.resourceVersion = resourceVersion
  }

  private async succeed(
    envelope: JobEnvelope,
    token: ExecutionToken,
    result: Awaited<ReturnType<JobProcessor['execute']>>,
  ): Promise<void> {
    const context = executionContext(envelope.tenantId)
    await withTenantTransaction(context, async (tx) => {
      const changed = await tx.backgroundJob.updateMany({
        where: this.runningFence(envelope, token),
        data: {
          status: 'SUCCEEDED',
          result,
          progress: 100,
          finishedAt: new Date(),
          heartbeatAt: new Date(),
          resourceVersion: { increment: 1 },
          errorCode: null,
          errorMessage: null,
        },
      })
      if (changed.count === 0) return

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
      await this.appendAttempt(tx, envelope, token, 'SUCCEEDED', null)
      const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
      await this.events.append(tx, this.eventInput(job, 'job.succeeded', {
        jobId: job.id,
        status: job.status,
        result,
      }))
    })
  }

  private async fail(
    envelope: JobEnvelope,
    token: ExecutionToken,
    maxAttempts: number,
    caught: unknown,
  ): Promise<void> {
    const classified = classifyJobError(caught)
    const terminal = !classified.retryable || token.attemptNumber >= maxAttempts
    const context = executionContext(envelope.tenantId)
    const changed = await withTenantTransaction(context, async (tx) => {
      const transitioned = await tx.backgroundJob.updateMany({
        where: this.runningFence(envelope, token),
        data: {
          status: terminal ? 'DEAD' : 'QUEUED',
          errorCode: classified.code,
          errorMessage: classified.safeMessage,
          finishedAt: terminal ? new Date() : null,
          heartbeatAt: terminal ? new Date() : null,
          resourceVersion: { increment: 1 },
        },
      })
      if (transitioned.count === 0) return false

      await this.appendAttempt(tx, envelope, token, terminal ? 'DEAD' : 'RETRY', classified, caught)
      if (terminal) {
        const keys = jobQuotaOperationKeys(envelope.jobId, envelope.generation)
        await this.quota.release(tx, context, { operationKey: keys.release, reserveOperationKey: keys.reserve })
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
        const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
        await this.events.append(tx, this.eventInput(job, 'job.failed', {
          jobId: job.id,
          status: job.status,
          errorCode: classified.code,
        }))
      }
      return true
    })

    if (!changed) return
    if (terminal) throw new UnrecoverableError(`${classified.code}: ${classified.safeMessage}`)
    throw new Error(`${classified.code}: ${classified.safeMessage}`)
  }

  private runningFence(envelope: JobEnvelope, token: ExecutionToken) {
    return {
      tenantId: envelope.tenantId,
      id: envelope.jobId,
      generation: envelope.generation,
      status: 'RUNNING' as const,
      attemptCount: token.attemptNumber,
      resourceVersion: token.resourceVersion,
    }
  }

  private appendAttempt(
    tx: Prisma.TransactionClient,
    envelope: JobEnvelope,
    token: ExecutionToken,
    outcome: string,
    error: JobErrorClassification | null,
    caught?: unknown,
  ) {
    return tx.jobAttempt.create({
      data: {
        tenantId: envelope.tenantId,
        backgroundJobId: envelope.jobId,
        generation: envelope.generation,
        attemptNumber: token.attemptNumber,
        workerId: process.env.HOSTNAME ?? `worker-${process.pid}`,
        startedAt: new Date(),
        finishedAt: new Date(),
        outcome,
        errorClass: error === null ? null : caught instanceof Error ? caught.name : 'UnknownError',
        errorCode: error?.code ?? null,
        errorMessage: error?.safeMessage ?? null,
        durationMs: 0,
      },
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

function executionContext(tenantId: string) {
  return { tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() }
}

function isTerminal(status: string): boolean {
  return ['SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED'].includes(status)
}
