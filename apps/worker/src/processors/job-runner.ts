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
import { classifyJobError, JobExecutionError, type JobErrorClassification } from './job-errors.js'
import type { JobProcessor, JobProcessorResult } from './job-processor.js'
import { executeProcessorWithTimeout } from './processor-execution.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

// startedAt 是 claim 事务里本次尝试真正开始的时刻，一路带到结算时写 job_attempts。
// 不带的话只能在结算时现取 new Date()，那样 startedAt 会等于 finishedAt、durationMs 恒为 0。
type ExecutionToken = Readonly<{ attemptNumber: number; startedAt: Date }>
type ClaimedExecution = Readonly<{
  type: string
  input: Prisma.JsonValue
  maxAttempts: number
  token: ExecutionToken
}>
export type JobRunnerHook = Readonly<{
  afterProcessorResultBeforeSuccess?(): Promise<void>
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
    private readonly hook: JobRunnerHook = {},
  ) {}

  async run(bullJob: Job<JobEnvelope>): Promise<void> {
    const envelope = jobEnvelopeSchema.parse(bullJob.data)
    const context = executionContext(envelope.tenantId)
    const claimed = await this.claim(envelope, context)
    if (claimed === null) return

    if (claimed.type !== envelope.type) {
      return this.fail(envelope, claimed.type, claimed.token, claimed.maxAttempts,
        new JobExecutionError('JOB_TYPE_MISMATCH', 'JOB_TYPE_MISMATCH', false))
    }

    const processor = this.processors.get(claimed.type)
    if (!processor) {
      return this.fail(envelope, claimed.type, claimed.token, claimed.maxAttempts,
        new JobExecutionError('JOB_TYPE_DISABLED', 'Job type is not enabled in this environment', false))
    }

    const controller = new AbortController()
    const heartbeat = setInterval(() => {
      void this.heartbeat(envelope, claimed.token).catch(() => undefined)
    }, this.reliability.jobHeartbeatMs)
    let result: Awaited<ReturnType<JobProcessor['execute']>>
    try {
      const processorPromise = processor.execute(claimed.input, {
        tenantId: envelope.tenantId,
        jobId: envelope.jobId,
        generation: envelope.generation,
        attemptNumber: claimed.token.attemptNumber,
        maxAttempts: claimed.maxAttempts,
        signal: controller.signal,
        reportProgress: async (progress) => {
          try {
            await this.progress(envelope, claimed.token, progress)
          } catch (caught) {
            if (isStaleExecution(caught)) controller.abort(caught)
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
      if (caught instanceof JobInfrastructureError) {
        if (isStaleExecution(caught.cause)) return
        throw caught.cause
      }
      return this.fail(envelope, claimed.type, claimed.token, claimed.maxAttempts, caught)
    } finally {
      clearInterval(heartbeat)
    }

    if (result.type !== claimed.type) {
      return this.fail(envelope, claimed.type, claimed.token, claimed.maxAttempts,
        new JobExecutionError('JOB_RESULT_TYPE_MISMATCH', 'JOB_RESULT_TYPE_MISMATCH', false))
    }
    await this.hook.afterProcessorResultBeforeSuccess?.()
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
        type: updated.type,
        input: updated.input,
        maxAttempts: updated.maxAttempts,
        token: { attemptNumber: updated.attemptCount, startedAt },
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
    await withTenantTransaction(context, async (tx) => {
      const changed = await tx.backgroundJob.updateMany({
        where: this.runningFence(envelope, token),
        data: { progress, heartbeatAt: new Date(), resourceVersion: { increment: 1 } },
      })
      if (changed.count === 0) {
        const current = await tx.backgroundJob.findUnique({
          where: { id: envelope.jobId },
          select: { generation: true, attemptCount: true, status: true },
        })
        if (current?.generation === envelope.generation
          && current.attemptCount === token.attemptNumber
          && isTerminal(current.status)) return
        throw new JobExecutionError('JOB_EXECUTION_STALE', 'JOB_EXECUTION_STALE', true)
      }
      const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
      await this.events.append(tx, this.eventInput(job, 'job.progress', { jobId: job.id, progress }))
    })
  }

  private async succeed(
    envelope: JobEnvelope,
    token: ExecutionToken,
    result: JobProcessorResult,
  ): Promise<void> {
    const context = executionContext(envelope.tenantId)
    await withTenantTransaction(context, async (tx) => {
      const changed = await tx.backgroundJob.updateMany({
        where: this.runningFence(envelope, token),
        data: {
          status: 'SUCCEEDED',
          result: result.payload,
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
      if (result.type === 'system.test.echo.v1') {
        await tx.echoJobResult.upsert({
          where: { backgroundJobId: envelope.jobId },
          create: {
            tenantId: envelope.tenantId,
            backgroundJobId: envelope.jobId,
            echoed: result.payload.echoed,
            completedAt: new Date(result.payload.completedAt),
          },
          update: {},
        })
      }
      await this.appendAttempt(tx, envelope, token, 'SUCCEEDED', null)
      const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
      await this.events.append(tx, this.eventInput(job, 'job.succeeded', {
        jobId: job.id,
        status: job.status,
      }))
    })
  }

  private async fail(
    envelope: JobEnvelope,
    expectedType: string,
    token: ExecutionToken,
    maxAttempts: number,
    caught: unknown,
  ): Promise<void> {
    const classified = classifyJobError(caught)
    const terminal = !classified.retryable || token.attemptNumber >= maxAttempts
    const context = executionContext(envelope.tenantId)
    const settlement = await withTenantTransaction(context, async (tx) => {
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
      if (transitioned.count === 0) return 'UNCHANGED' as const

      const productParse = expectedType === 'product.parse.v1'
        ? await tx.parseJob.findUnique({
            where: { tenantId_backgroundJobId: {
              tenantId: envelope.tenantId,
              backgroundJobId: envelope.jobId,
            } },
            select: {
              id: true,
              productId: true,
              productFileId: true,
              productFile: { select: { status: true } },
              _count: { select: { knowledgeVersions: true } },
            },
          })
        : null
      const generation = expectedType === 'content.generate-text.v1'
        ? await tx.generationRecord.findUnique({
            where: { tenantId_backgroundJobId: {
              tenantId: envelope.tenantId,
              backgroundJobId: envelope.jobId,
            } },
            select: {
              id: true,
              status: true,
              assetVersion: { select: { assetId: true, versionNumber: true } },
              _count: { select: { inputs: true } },
            },
          })
        : null

      if (productParse?.productFile.status === 'PARSED'
        && productParse._count.knowledgeVersions > 0) {
        await tx.backgroundJob.update({
          where: { id: envelope.jobId },
          data: {
            status: 'SUCCEEDED',
            result: {
              productId: productParse.productId,
              productFileId: productParse.productFileId,
              knowledgeVersionCount: productParse._count.knowledgeVersions,
            },
            progress: 100,
            finishedAt: new Date(),
            heartbeatAt: new Date(),
            errorCode: null,
            errorMessage: null,
          },
        })
        const keys = jobQuotaOperationKeys(envelope.jobId, envelope.generation)
        await this.quota.commit(tx, context, { operationKey: keys.commit, reserveOperationKey: keys.reserve })
        await this.appendAttempt(tx, envelope, token, 'SUCCEEDED', null)
        const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
        await this.events.append(tx, this.eventInput(job, 'job.succeeded', {
          jobId: job.id,
          status: job.status,
        }))
        return 'BUSINESS_SUCCEEDED' as const
      }

      if (generation?.status === 'SUCCEEDED'
        && generation.assetVersion
        && generation._count.inputs > 0) {
        await tx.backgroundJob.update({
          where: { id: envelope.jobId },
          data: {
            status: 'SUCCEEDED',
            result: {
              assetId: generation.assetVersion.assetId,
              assetVersionNumber: generation.assetVersion.versionNumber,
              generationRecordId: generation.id,
            },
            progress: 100,
            finishedAt: new Date(),
            heartbeatAt: new Date(),
            errorCode: null,
            errorMessage: null,
          },
        })
        const keys = jobQuotaOperationKeys(envelope.jobId, envelope.generation)
        await this.quota.commit(tx, context, { operationKey: keys.commit, reserveOperationKey: keys.reserve })
        await this.appendAttempt(tx, envelope, token, 'SUCCEEDED', null)
        const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
        await this.events.append(tx, this.eventInput(job, 'job.succeeded', {
          jobId: job.id,
          status: job.status,
        }))
        return 'BUSINESS_SUCCEEDED' as const
      }

      const integrityFailure = generation?.status === 'SUCCEEDED'
        && (!generation.assetVersion || generation._count.inputs === 0)
      const effectiveTerminal = terminal || integrityFailure
      const effectiveError = integrityFailure
        ? { retryable: false, code: 'GENERATION_INTEGRITY_ERROR', safeMessage: 'GENERATION_INTEGRITY_ERROR' }
        : classified
      if (generation && (generation.status === 'PENDING' || generation.status === 'RUNNING')) {
        await tx.generationRecord.updateMany({
          where: { id: generation.id, status: { in: ['PENDING', 'RUNNING'] } },
          data: {
            status: 'FAILED',
            errorCode: effectiveError.code,
            completedAt: new Date(),
            settledUnits: 0n,
          },
        })
      }
      if (integrityFailure) {
        await tx.backgroundJob.update({
          where: { id: envelope.jobId },
          data: {
            status: 'DEAD',
            errorCode: effectiveError.code,
            errorMessage: effectiveError.safeMessage,
            finishedAt: new Date(),
            heartbeatAt: new Date(),
          },
        })
      }

      await this.appendAttempt(tx, envelope, token, effectiveTerminal ? 'DEAD' : 'RETRY', effectiveError, caught)
      if (effectiveTerminal) {
        if (productParse) {
          await tx.productFile.updateMany({
            where: { id: productParse.productFileId, status: 'PROCESSING' },
            data: { status: 'FAILED' },
          })
        }
        const keys = jobQuotaOperationKeys(envelope.jobId, envelope.generation)
        await this.quota.release(tx, context, { operationKey: keys.release, reserveOperationKey: keys.reserve })
        await tx.deadLetterEntry.create({
          data: {
            tenantId: envelope.tenantId,
            backgroundJobId: envelope.jobId,
            generation: envelope.generation,
            reasonCode: effectiveError.code,
            errorClass: caught instanceof Error ? caught.name : 'UnknownError',
            safeError: { code: effectiveError.code, message: effectiveError.safeMessage },
          },
        })
        const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
        await this.events.append(tx, this.eventInput(job, 'job.failed', {
          jobId: job.id,
          status: job.status,
          errorCode: effectiveError.code,
        }))
      }
      return {
        outcome: effectiveTerminal ? 'DEAD' as const : 'RETRY' as const,
        error: effectiveError,
      }
    })

    if (settlement === 'UNCHANGED' || settlement === 'BUSINESS_SUCCEEDED') return
    if (settlement.outcome === 'DEAD') {
      throw new UnrecoverableError(`${settlement.error.code}: ${settlement.error.safeMessage}`)
    }
    throw new Error(`${settlement.error.code}: ${settlement.error.safeMessage}`)
  }

  private runningFence(envelope: JobEnvelope, token: ExecutionToken) {
    return {
      tenantId: envelope.tenantId,
      id: envelope.jobId,
      generation: envelope.generation,
      status: 'RUNNING' as const,
      attemptCount: token.attemptNumber,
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
    // 这一行是"已封口"的：结算事务里一次性 INSERT，之后不再 UPDATE，
    // 所以不存在半开的尝试记录。代价是崩溃/被杀的进程不会留下任何 attempt 行 —— 那种
    // 情况下证据在 background_jobs 的 heartbeatAt 停摆上，由 reconciler 认领。
    const finishedAt = new Date()
    return tx.jobAttempt.create({
      data: {
        tenantId: envelope.tenantId,
        backgroundJobId: envelope.jobId,
        generation: envelope.generation,
        attemptNumber: token.attemptNumber,
        workerId: process.env.HOSTNAME ?? `worker-${process.pid}`,
        startedAt: token.startedAt,
        finishedAt,
        outcome,
        errorClass: error === null ? null : caught instanceof Error ? caught.name : 'UnknownError',
        errorCode: error?.code ?? null,
        errorMessage: error?.safeMessage ?? null,
        durationMs: Math.max(0, finishedAt.getTime() - token.startedAt.getTime()),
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

function isStaleExecution(caught: unknown): caught is JobExecutionError {
  return caught instanceof JobExecutionError && caught.code === 'JOB_EXECUTION_STALE'
}
