import { randomUUID } from 'node:crypto'
import {
  CONTENT_ASSET_GENERATION_RESPONSE_SCHEMA_VERSION,
  FACTORY_TOUR_AIVO_PROFILE_VERSION,
  FIXED_CONTENT_ASSET_JOB_TYPE,
  PRODUCT_PREPARE_EVIDENCE_JOB_TYPE,
  contentAssetGenerationTruthLabelFromProviderIds,
  jobEnvelopeSchema,
  type JobEnvelope,
} from '@aivoya/contracts'
import type { NodeConfig } from '@aivoya/config'
import {
  EventStore,
  GenerationStore,
  QuotaService,
  jobQuotaOperationKeys,
  withTenantTransaction,
  type Prisma,
} from '@aivoya/database'
import { UnrecoverableError, type Job } from 'bullmq'
import {
  FixedGenerationSnapshotError,
  parseFixedGenerationRequestSnapshot,
} from '../content-assets/fixed/index.js'
import {
  ContentAssetModuleOutputError,
  getFixedContentAssetModule,
  getPipelineContentAssetModule,
  type ContentAssetModuleOutput,
} from '../content-assets/modules/index.js'
import { classifyJobError, JobExecutionError, type JobErrorClassification } from './job-errors.js'
import type { JobProcessor, JobProcessorResult } from './job-processor.js'
import { executeProcessorWithTimeout } from './processor-execution.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

/**
 * Stable reason code for the product.parse.v1 reconciliation branch in `fail()` (see the comment
 * there): the knowledge-extraction transaction committed durably, but the run left `fail()` unable
 * to tell whether the processor finished everything and lost a bookkeeping race, or threw partway
 * through before writing the Xiwei snapshot. Kept as one named constant rather than an inline
 * literal so the result/event/attempt writers below cannot drift apart on the wording.
 */
const PRODUCT_PARSE_RECONCILIATION_REASON = 'KNOWLEDGE_COMMITTED_BEFORE_SNAPSHOT_OR_BOOKKEEPING'

/**
 * Honest provider/model identity for content-asset jobs' outer GenerationRecord (the
 * `generation_records` row the DB trigger in 20260723090000_generation_record_lifecycle governs).
 * Fixed-generation identity is refined from its immutable request snapshot at claim time:
 * FACTORY_TOUR records Aivo and DIGITAL_HUMAN records HeyGen v3. The brochure pipeline is a
 * multi-stage, multi-provider pipeline
 *    (vision/image-generation/regional-copy) whose per-stage provenance is already tracked with real
 *    granularity on ContentAssetWorkflowArtifact/ContentAssetWorkflowCheckpoint (providerId/modelId
 *    per artifact). This outer record aggregates the whole job, so it is labelled as the pipeline
 *    orchestrator itself, not any one sub-provider it may or may not have called.
 */
const CONTENT_ASSET_GENERATION_PROVIDER_IDENTITY = {
  'content.asset.workflow.v1': {
    providerKey: 'content-asset-pipeline',
    model: 'brochure-workflow-orchestrator/1',
  },
} as const satisfies Record<'content.asset.workflow.v1', {
  providerKey: string
  model: string
}>

export function fixedContentAssetGenerationProviderIdentity(snapshot: unknown): Readonly<{
  providerKey: string
  model: string
}> {
  const request = parseFixedGenerationRequestSnapshot(snapshot)
  return request.generationType === 'FACTORY_TOUR'
    ? { providerKey: 'aivo-public-api', model: FACTORY_TOUR_AIVO_PROFILE_VERSION }
    : { providerKey: 'heygen', model: 'heygen-v3' }
}

/**
 * Default `generations` dependency for tests that construct JobRunner directly and never exercise a
 * content-asset job type (none of this repo's current JobRunner tests do). Fails loudly rather than
 * silently if that ever changes, instead of faking a working GenerationStore.
 */
const UNCONFIGURED_GENERATIONS: Pick<GenerationStore, 'beginProcessing'> = {
  async beginProcessing(): Promise<never> {
    throw new Error('JOB_RUNNER_GENERATIONS_NOT_CONFIGURED')
  },
}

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
type FailSettlement =
  | 'UNCHANGED'
  | 'BUSINESS_SUCCEEDED'
  | Readonly<{ outcome: 'DEAD' | 'RETRY' | 'BLOCKED'; error: JobErrorClassification }>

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
    private readonly generations: Pick<GenerationStore, 'beginProcessing'> = UNCONFIGURED_GENERATIONS,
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
      void this.heartbeat(envelope, claimed.token).catch((caught) => {
        // 只对「这次执行已失效」做中断；其它心跳写入失败（例如瞬时连接问题）照旧忽略，
        // 不能让一次抖动打断一个健康的任务。
        if (isStaleExecution(caught)) controller.abort(caught)
      })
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
        reportProgress: async (progress, checkpoint) => {
          try {
            await this.progress(envelope, claimed.token, progress, checkpoint)
          } catch (caught) {
            if (isStaleExecution(caught)) controller.abort(caught)
            throw new JobInfrastructureError(caught)
          }
        },
      })
      result = await executeProcessorWithTimeout(
        processorPromise,
        controller,
        this.timeoutMsFor(claimed.type),
      )
    } catch (caught) {
      if (caught instanceof JobInfrastructureError) {
        if (isStaleExecution(caught.cause)) return
        throw caught.cause
      }
      // 心跳发现这次执行已失效并 abort 了 pipeline：终态由写它的那一方负责（取消接口写
      // CANCELLED、reconciler 写 QUEUED），这里再走 fail 只会多一条无人需要的失败记录。
      // fail 自己也带 runningFence，真走到那里也改不动这条 job，但那条路径会记事件、算重试，
      // 语义上就不是「这次执行被叫停」了。
      if (isStaleExecution(controller.signal.reason)) return
      return this.fail(envelope, claimed.type, claimed.token, claimed.maxAttempts, caught)
    } finally {
      clearInterval(heartbeat)
    }

    if (result.type !== claimed.type) {
      return this.fail(envelope, claimed.type, claimed.token, claimed.maxAttempts,
        new JobExecutionError('JOB_RESULT_TYPE_MISMATCH', 'JOB_RESULT_TYPE_MISMATCH', false))
    }
    await this.hook.afterProcessorResultBeforeSuccess?.()
    try {
      await this.succeed(envelope, claimed.token, result)
    } catch (caught) {
      // succeed() failing (materialization conflict, quota commit error, an unexpected DB error —
      // anything thrown out of its transaction) used to propagate straight out of run() uncaught:
      // the job stayed RUNNING forever with no error_code, indistinguishable from a healthy job
      // still in flight. Route it through the same fail() path a processor throw takes instead, so
      // every way JobRunner can fail to finish a job converges on one place that is responsible for
      // reaching a terminal, visible state (see fail()'s own settlement-failure fallback below).
      return this.fail(envelope, claimed.type, claimed.token, claimed.maxAttempts, caught)
    }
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

      // content.generate-text.v1's processor (TextGenerationProcessor.prepare) owns its own RUNNING
      // transition via GenerationStore.beginProcessing, once it has frozen its GenerationInputs — see
      // apps/worker/src/processors/text-generation.processor.ts. It must not be transitioned here too:
      // a bare update with no provider/model violates the generation_records_lifecycle trigger
      // (packages/database/prisma/migrations/20260723090000_generation_record_lifecycle), and racing
      // the processor's own transition risks the trigger's PENDING/RUNNING/FAILED state machine.
      //
      // The two content-asset job types freeze their GenerationInputs at job *creation* time
      // (ProductionContentAssetWorkflow), so unlike text-generation there is no processor-side gating
      // step to wait for. JobRunner already owns every other piece of their GenerationRecord lifecycle
      // (loadRunningGeneration/finalizeGenerationSuccess below), so it transitions RUNNING here too,
      // atomically with the BackgroundJob RUNNING transition above — but through the canonical
      // GenerationStore.beginProcessing helper (honest provider/model, trigger-compliant shape)
      // instead of a bare update.
      if (job.type === 'content.asset.workflow.v1' || job.type === FIXED_CONTENT_ASSET_JOB_TYPE) {
        const generation = await tx.generationRecord.findUnique({
          where: { tenantId_backgroundJobId: { tenantId: envelope.tenantId, backgroundJobId: job.id } },
          select: { id: true, requestSnapshot: true, startedAt: true },
        })
        // Legacy content.asset.workflow.v1 jobs predate canonical GenerationRecord materialization
        // (see materializeContentAsset's own `if (!generation) return` tolerance) and have none to
        // transition.
          if (generation) {
            const identity = job.type === FIXED_CONTENT_ASSET_JOB_TYPE
              ? fixedContentAssetGenerationProviderIdentity(generation.requestSnapshot)
              : CONTENT_ASSET_GENERATION_PROVIDER_IDENTITY[job.type]
          await this.generations.beginProcessing(tx, {
            generationRecordId: generation.id,
            generation: envelope.generation,
            providerKey: identity.providerKey,
            model: identity.model,
            // Aivo's request body contains signed source URLs. Keep the first fixed-generation
            // attempt's signing instant stable across retries so the same Idempotency-Key also
            // replays an identical body after a crash between paid submit and operation-id save.
            startedAt: job.type === FIXED_CONTENT_ASSET_JOB_TYPE
              && fixedContentAssetGenerationProviderIdentity(generation.requestSnapshot).providerKey === 'aivo-public-api'
              ? generation.startedAt ?? startedAt
              : startedAt,
          })
        }
      }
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
    const changed = await withTenantTransaction(context, (tx) => tx.backgroundJob.updateMany({
        where: this.runningFence(envelope, token),
        data: { heartbeatAt: new Date() },
      }))
    // 栅栏没匹配上 = 这次执行已经不是那条 job 的当前执行：被用户取消、被 reconciler 判为
    // 心跳过期而回收、或被新一代接管。以前这里只是静默失败，于是取消要等到下一次进度上报
    // 才被发现——而图像那一步单次 provider 调用就可能占满 90 秒，用户点了取消要干等。
    // 抛出去让调用点 abort，取消便在一个心跳周期内生效。
    if (changed.count === 0) {
      throw new JobExecutionError('JOB_EXECUTION_STALE', 'JOB_EXECUTION_STALE', true)
    }
  }

  private async progress(
    envelope: JobEnvelope,
    token: ExecutionToken,
    progress: number,
    checkpoint?: Record<string, unknown>,
  ): Promise<void> {
    const context = executionContext(envelope.tenantId)
    await withTenantTransaction(context, async (tx) => {
      const changed = await tx.backgroundJob.updateMany({
        where: this.runningFence(envelope, token),
        data: { progress, heartbeatAt: new Date(), resourceVersion: { increment: 1 } },
        // Deliberately NOT writing `checkpoint` into `result` here: apps/api's GET /jobs/:id
        // (packages/database/src/jobs/job-store.ts's getView()) runs `jobViewSchema.parse()` on
        // `result` unconditionally, at every status, not just SUCCEEDED — the web catalogue-review
        // page polls that endpoint while the job is still RUNNING. An interim, differently-shaped
        // checkpoint object in `result` would fail that parse and break the live poll. The
        // job.progress event below (already schema-free JSON — see EventStore) is the safe home for
        // this instead: operator/reconciler-facing, never read back through jobViewSchema.
      })
      if (changed.count === 0) {
        const current = await tx.backgroundJob.findUnique({
          where: { id: envelope.jobId },
          select: { generation: true, attemptCount: true, status: true },
        })
        // 同代同尝试且已经是 SUCCEEDED：那是本次执行自己刚写下的终态，一条迟到的进度上报
        // 不该被当成异常。但 CANCELLED / DEAD / BLOCKED 只可能由外部写入（取消接口、
        // reconciler 回收），那是一个必须中断的信号，不能在这里静默咽下去。
        if (current?.generation === envelope.generation
          && current.attemptCount === token.attemptNumber
          && current.status === 'SUCCEEDED') return
        throw new JobExecutionError('JOB_EXECUTION_STALE', 'JOB_EXECUTION_STALE', true)
      }
      const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
      await this.events.append(tx, this.eventInput(job, 'job.progress', {
        jobId: job.id,
        progress,
        ...(checkpoint === undefined ? {} : { checkpoint }),
      }))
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
          result: persistedResult(result),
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
      if (result.type === 'content.asset.workflow.v1') {
        await this.materializeContentAsset(tx, envelope, result.payload)
      }
      if (result.type === FIXED_CONTENT_ASSET_JOB_TYPE) {
        await this.materializeFixedContentAsset(tx, envelope, result.payload)
      }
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

  /**
   * Shared by materializeContentAsset (brochure pipeline) and materializeFixedContentAsset
   * (FACTORY_TOUR/DIGITAL_HUMAN): every content-asset job type freezes exactly one GenerationRecord
   * 1:1 with its BackgroundJob at creation time (see ProductionContentAssetWorkflow), and only ever
   * materializes once it's RUNNING with at least one frozen GenerationInput.
   */
  private async loadRunningGeneration(
    tx: Prisma.TransactionClient,
    envelope: JobEnvelope,
  ): Promise<Readonly<{
    id: string
    status: string
    requestSnapshot: Prisma.JsonValue
    createdById: string
    _count: Readonly<{ inputs: number }>
  }> | null> {
    return tx.generationRecord.findUnique({
      where: { tenantId_backgroundJobId: {
        tenantId: envelope.tenantId,
        backgroundJobId: envelope.jobId,
      } },
      select: {
        id: true,
        status: true,
        requestSnapshot: true,
        createdById: true,
        _count: { select: { inputs: true } },
      },
    })
  }

  /** ContentAssetVersion has a unique (tenantId, generationRecordId): a second materialization attempt must fail, not overwrite. */
  private async assertNoExistingContentAssetVersion(
    tx: Prisma.TransactionClient,
    tenantId: string,
    generationRecordId: string,
  ): Promise<void> {
    const existing = await tx.contentAssetVersion.findUnique({
      where: { tenantId_generationRecordId: { tenantId, generationRecordId } },
      select: { id: true },
    })
    if (existing) {
      throw new JobExecutionError('CONTENT_ASSET_MATERIALIZATION_CONFLICT', 'CONTENT_ASSET_MATERIALIZATION_CONFLICT', false)
    }
  }

  /** Transitions the GenerationRecord to SUCCEEDED and folds the materialized asset ids into the stored job result. */
  private async finalizeGenerationSuccess(
    tx: Prisma.TransactionClient,
    envelope: JobEnvelope,
    generationId: string,
    responseHash: string,
    responseSnapshot: Prisma.InputJsonObject,
    resultPayload: Record<string, unknown>,
    assetId: string,
    assetVersionId: string,
    usage: Readonly<{ inputTokens: number; outputTokens: number }> = {
      inputTokens: 0,
      outputTokens: 0,
    },
  ): Promise<void> {
    const completedAt = new Date()
    const transitioned = await tx.generationRecord.updateMany({
      where: { id: generationId, tenantId: envelope.tenantId, status: 'RUNNING' },
      data: {
        status: 'SUCCEEDED', responseHash, responseSnapshot, completedAt,
        // The trigger requires non-null token usage. DIGITAL_HUMAN passes the recorded Luna usage;
        // deterministic/pipeline-only outer records use the honest zero default.
        inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, settledUnits: 0n,
      },
    })
    if (transitioned.count !== 1) {
      throw new JobExecutionError('CONTENT_ASSET_GENERATION_STATE_INVALID', 'CONTENT_ASSET_GENERATION_STATE_INVALID', false)
    }
    await tx.backgroundJob.update({
      where: { id: envelope.jobId },
      data: { result: { ...resultPayload, contentAssetId: assetId, contentAssetVersionId: assetVersionId } },
    })
  }

  private async materializeContentAsset(
    tx: Prisma.TransactionClient,
    envelope: JobEnvelope,
    payload: Extract<JobProcessorResult, { type: 'content.asset.workflow.v1' }>['payload'],
  ): Promise<void> {
    const generation = await this.loadRunningGeneration(tx, envelope)
    // Legacy content-asset jobs predate canonical GenerationRecord materialization.
    if (!generation) return
    if (generation.status !== 'RUNNING' || generation._count.inputs === 0) {
      throw new JobExecutionError('CONTENT_ASSET_GENERATION_STATE_INVALID', 'CONTENT_ASSET_GENERATION_STATE_INVALID', false)
    }
    const request = parseFixedGenerationSnapshot(generation.requestSnapshot)
    // Both generation types carry a target locale now (POSTER used to materialize with `locale:
    // null` — the raw generated image, with no text, was never actually locale-specific — but now
    // that materialization renders locale-specific poster text, POSTER needs to know which one too).
    const locale = request.locale?.toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN'
    await this.assertNoExistingContentAssetVersion(tx, envelope.tenantId, generation.id)

    // Registry dispatch instead of an inline `generationType === 'POSTER' ? ... : ...` branch: the
    // pipeline itself already ran once for this job (generation-type-blind — see orchestration/
    // pipeline.ts's header comment) and produced both a PDF and a poster PNG per locale; the module
    // matching this request's generationType (PRODUCT_MANUAL or POSTER — see content-assets/
    // modules/) picks its own artifact out of that shared result and declares its own
    // assetKind/title/changeNote, so this method never re-derives them from generationType itself.
    const module = getPipelineContentAssetModule(request.generationType)
    let materialized: ContentAssetModuleOutput
    try {
      materialized = await module.select({
        locale,
        pdfArtifacts: payload.pdfArtifacts,
        posterArtifacts: payload.posterArtifacts ?? [],
        generatedImageArtifactId: payload.generatedImageArtifactId,
        findPdfArtifact: (artifactId) => tx.contentAssetWorkflowArtifact.findFirst({
          where: {
            tenantId: envelope.tenantId,
            workflowRunId: envelope.jobId,
            id: artifactId,
            kind: 'PDF',
            locale,
          },
          select: {
            id: true,
            filename: true,
            mimeType: true,
            byteSize: true,
            sha256: true,
            objectKey: true,
            contentFingerprint: true,
          },
        }),
      })
    } catch (error) {
      if (error instanceof ContentAssetModuleOutputError) {
        throw new JobExecutionError(error.code, error.code, false)
      }
      throw error
    }

    // Honest truth signal for the materialized asset: derived from the providerId actually recorded
    // against every model-generating checkpoint of THIS run (EVIDENCE_BUNDLE/GENERATED_IMAGE/
    // REGIONAL_COPY are the only artifact kinds the workflow ever writes a providerId for — see
    // validateContentAssetWorkflowCheckpointProvenance in @aivoya/contracts). Both the vision,
    // image-generation, and regional-copy ports are constructed once at worker startup from whichever
    // provider keys are configured then (see apps/worker/src/content-assets/runtime/index.ts), so
    // every checkpoint in a single run shares the same real/placeholder-ness per provider — but this
    // still checks all of them, not just the one artifact this particular request materializes,
    // because different provider keys can independently be configured or missing (e.g. only
    // OPENAI_IMAGE_API_KEY set): any one placeholder means the whole asset is not fully the product
    // of configured paid providers. Read from ContentAssetWorkflowArtifact, never from
    // process.env/config — this cannot be spoofed by a caller and cannot go stale with configuration
    // changed after the run completed.
    const modeledArtifacts = await tx.contentAssetWorkflowArtifact.findMany({
      where: {
        tenantId: envelope.tenantId,
        workflowRunId: envelope.jobId,
        kind: { in: ['EVIDENCE_BUNDLE', 'GENERATED_IMAGE', 'REGIONAL_COPY'] },
      },
      select: { providerId: true },
    })
    const truthLabel = contentAssetGenerationTruthLabelFromProviderIds(
      modeledArtifacts.map(({ providerId }) => providerId),
    )

    const assetId = randomUUID()
    const assetVersionId = randomUUID()
    await tx.contentAsset.create({ data: {
      id: assetId,
      tenantId: envelope.tenantId,
      productId: request.productId,
      kind: materialized.assetKind,
      status: 'DRAFT',
      currentVersionNumber: 1,
      createdById: generation.createdById,
      updatedById: generation.createdById,
    } })
    await tx.contentAssetVersion.create({ data: {
      id: assetVersionId,
      tenantId: envelope.tenantId,
      assetId,
      versionNumber: 1,
      title: materialized.title,
      language: locale,
      market: request.targetMarket,
      objectKey: materialized.objectKey,
      mimeType: materialized.mimeType,
      size: materialized.byteSize,
      sha256: materialized.sha256,
      generationRecordId: generation.id,
      changeNote: materialized.changeNote,
      createdById: generation.createdById,
    } })
    await this.finalizeGenerationSuccess(tx, envelope, generation.id, materialized.sha256, {
      schemaVersion: CONTENT_ASSET_GENERATION_RESPONSE_SCHEMA_VERSION,
      truthLabel,
      generationType: request.generationType,
      sourceArtifactId: materialized.sourceArtifactId,
      contentAssetId: assetId,
      contentAssetVersionId: assetVersionId,
    }, payload, assetId, assetVersionId)
  }

  /**
   * FACTORY_TOUR/DIGITAL_HUMAN materialization: unlike the brochure pipeline there is no
   * ContentAssetWorkflowArtifact row to re-check — the processor (FixedContentAssetProcessor)
   * already wrote the object, read it back, and verified sha256+byte length before returning, so
   * this trusts payload.objectKey/mimeType/sha256/byteSize/filename directly (the same trust model
   * materializeContentAsset uses for its own `artifact` row, which is likewise never re-read from
   * S3 here). What IS re-verified: the GenerationRecord this job froze must still match
   * payload.generationRecordId/generationType/truthLabel, and byteSize must be positive, so a
   * mismatched or tampered result still fails closed instead of materializing a bad ContentAsset.
   */
  private async materializeFixedContentAsset(
    tx: Prisma.TransactionClient,
    envelope: JobEnvelope,
    payload: Extract<JobProcessorResult, { type: typeof FIXED_CONTENT_ASSET_JOB_TYPE }>['payload'],
  ): Promise<void> {
    const generation = await this.loadRunningGeneration(tx, envelope)
    if (!generation) {
      throw new JobExecutionError('CONTENT_ASSET_GENERATION_STATE_INVALID', 'CONTENT_ASSET_GENERATION_STATE_INVALID', false)
    }
    if (generation.status !== 'RUNNING'
      || generation._count.inputs === 0
      || generation.id !== payload.generationRecordId) {
      throw new JobExecutionError('CONTENT_ASSET_GENERATION_STATE_INVALID', 'CONTENT_ASSET_GENERATION_STATE_INVALID', false)
    }

    let request
    try {
      request = parseFixedGenerationRequestSnapshot(generation.requestSnapshot)
    } catch (error) {
      if (error instanceof FixedGenerationSnapshotError) {
        throw new JobExecutionError(error.message, error.message, false)
      }
      throw error
    }
    const byteSize = BigInt(payload.byteSize)
    const liveDigitalHuman = request.generationType === 'DIGITAL_HUMAN'
      && request.truthLabel === 'UNVERIFIED'
      && payload.generationType === 'DIGITAL_HUMAN'
      && payload.truthLabel === 'PROVIDER_GENERATED'
      && payload.storageProvider === 's3-compatible'
      && payload.mimeType === 'video/mp4'
      && payload.videoId === payload.provenance.render.videoId
      && payload.provenance.render.providerId === 'heygen'
      && payload.executionBinding.jobId === envelope.jobId
      && payload.executionBinding.generationRecordId === generation.id
      && payload.executionBinding.generation === envelope.generation
      && payload.provenance.knowledge.every(({ versionId, evidenceIds }) =>
        request.knowledgeVersionIds.includes(versionId)
        && evidenceIds.every((id) => request.evidenceIds.includes(id)))
    const liveFactoryTour = request.generationType === 'FACTORY_TOUR'
      && request.truthLabel === 'PROVIDER_GENERATED'
      && payload.generationType === 'FACTORY_TOUR'
      && payload.truthLabel === 'PROVIDER_GENERATED'
      && payload.provenance.providerId === 'aivo-public-api'
      && payload.provenance.profileVersion === FACTORY_TOUR_AIVO_PROFILE_VERSION
      && payload.media.durationMs > 0
    if ((!liveDigitalHuman && !liveFactoryTour) || byteSize <= 0n) {
      throw new JobExecutionError('CONTENT_ASSET_OUTPUT_INVALID', 'CONTENT_ASSET_OUTPUT_INVALID', false)
    }

    await this.assertNoExistingContentAssetVersion(tx, envelope.tenantId, generation.id)

    // Registry dispatch instead of an inline `generationType === 'FACTORY_TOUR' ? ... : ...` branch
    // for title/changeNote/kind — the module matching this request's generationType (FACTORY_TOUR or
    // DIGITAL_HUMAN — see content-assets/modules/) declares them; this method just reads them.
    const module = getFixedContentAssetModule(request.generationType)
    const assetId = randomUUID()
    const assetVersionId = randomUUID()
    await tx.contentAsset.create({ data: {
      id: assetId,
      tenantId: envelope.tenantId,
      productId: request.productId,
      kind: module.assetKind,
      status: 'DRAFT',
      currentVersionNumber: 1,
      createdById: generation.createdById,
      updatedById: generation.createdById,
    } })
    await tx.contentAssetVersion.create({ data: {
      id: assetVersionId,
      tenantId: envelope.tenantId,
      assetId,
      versionNumber: 1,
      title: module.titleFor(null),
      objectKey: payload.objectKey,
      mimeType: payload.mimeType,
      size: byteSize,
      sha256: payload.sha256,
      ...('media' in payload ? {
        durationMs: payload.media.durationMs,
        width: payload.media.width,
        height: payload.media.height,
      } : {}),
      generationRecordId: generation.id,
      changeNote: module.changeNote,
      createdById: generation.createdById,
    } })
    const responseSnapshot: Prisma.InputJsonObject = liveDigitalHuman ? {
      schemaVersion: CONTENT_ASSET_GENERATION_RESPONSE_SCHEMA_VERSION,
      truthLabel: 'PROVIDER_GENERATED',
      generationType: 'DIGITAL_HUMAN',
      videoId: payload.videoId,
      executionBinding: payload.executionBinding,
      provenance: payload.provenance,
      objectStorage: {
        providerId: payload.storageProvider,
        objectKey: payload.objectKey,
        mimeType: payload.mimeType,
        sha256: payload.sha256,
        byteSize: payload.byteSize,
      },
      contentAssetId: assetId,
      contentAssetVersionId: assetVersionId,
    } : {
      schemaVersion: CONTENT_ASSET_GENERATION_RESPONSE_SCHEMA_VERSION,
      truthLabel: payload.truthLabel,
      generationType: request.generationType,
      ...(payload.provenance ? { provenance: payload.provenance } : {}),
      ...('media' in payload ? { media: payload.media } : {}),
      contentAssetId: assetId,
      contentAssetVersionId: assetVersionId,
    }
    await this.finalizeGenerationSuccess(
      tx,
      envelope,
      generation.id,
      payload.sha256,
      responseSnapshot,
      payload,
      assetId,
      assetVersionId,
      liveDigitalHuman
        ? payload.provenance.script.tokenUsage
        : { inputTokens: 0, outputTokens: 0 },
    )
  }

  private async fail(
    envelope: JobEnvelope,
    expectedType: string,
    token: ExecutionToken,
    maxAttempts: number,
    caught: unknown,
  ): Promise<void> {
    const classified = classifyJobError(caught)
    const blocked = classified.blocked === true
    const terminal = blocked || !classified.retryable || token.attemptNumber >= maxAttempts
    const context = executionContext(envelope.tenantId)
    let settlement: FailSettlement
    try {
      settlement = await withTenantTransaction(context, async (tx) => {
      const transitioned = await tx.backgroundJob.updateMany({
        where: this.runningFence(envelope, token),
        data: {
          status: blocked ? 'BLOCKED' : terminal ? 'DEAD' : 'QUEUED',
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
        || expectedType === 'content.asset.workflow.v1'
        || expectedType === FIXED_CONTENT_ASSET_JOB_TYPE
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
        // Reconciled from durably committed state, not from the processor's own return value —
        // the run got here via a throw, so it never reached the xiwei-snapshot-writing step.
        // This is intentionally a subset of productParseJobResultSchema
        // (packages/contracts/src/jobs.ts): xiweiSnapshotFingerprint/xiweiSnapshotSha256 are
        // optional there specifically so this shape stays valid to read back.
        //
        // fail() cannot tell "processor finished everything and merely lost the timeout/lock
        // race on bookkeeping" (see the integration test 'converges to success when a product
        // knowledge commit wins the timeout lock race') apart from "processor threw partway
        // through, after the knowledge-extraction transaction committed but before it finished"
        // (background job 4d3d7941-ae5c-5644-a970-2238037528da, a real, previously-silent
        // instance) — both leave identical committed state. Converging to SUCCEEDED for both
        // stays correct (it preserves the legitimate race case and avoids re-running paid
        // provider work), but the caught error must not be discarded: `classified` is the
        // real error that sent this run into fail() in the first place, so it is recorded
        // on the attempt row, in the job result, and in the emitted event, instead of being
        // replaced with the misleadingly clean `null`/`job.succeeded`-only shape this branch
        // used to write.
        await tx.backgroundJob.update({
          where: { id: envelope.jobId },
          data: {
            status: 'SUCCEEDED',
            result: {
              productId: productParse.productId,
              productFileId: productParse.productFileId,
              knowledgeVersionCount: productParse._count.knowledgeVersions,
              // Lets any reader of the job result (API, UI, analytics) distinguish this salvaged
              // completion from a clean one without needing job_attempts/system_events access.
              // Deliberately just a boolean here, not the error detail: this field is part of
              // the API-facing productParseJobResultSchema, and the underlying error code/message
              // is an internal diagnostic, not something to surface to end users through the
              // product's job-result API. The full detail lives in the job.succeeded event below
              // and in the job_attempts row, both operator/audit-facing, not API-facing.
              reconciled: true,
            },
            progress: 100,
            finishedAt: new Date(),
            heartbeatAt: new Date(),
            // background_jobs.errorCode/errorMessage are deliberately left null here, matching
            // every other SUCCEEDED job: apps/web/src/components/pages/products/UploadPanel.tsx
            // and apps/web/src/pages/CatalogCandidatesReview.tsx both gate their "failed" UI on
            // job.status (DEAD/CANCELLED/BLOCKED), not on errorCode, so this doesn't change what
            // they render — but overloading a SUCCEEDED job's top-level errorCode with the
            // reconciled-away error would break the "SUCCEEDED implies errorCode is null"
            // invariant every other SUCCEEDED job in this codebase holds, for a consumer that
            // does not exist yet. The real error is preserved below, where nothing depends on
            // that invariant: the job_attempts row (queried by nothing but this class and its
            // own tests) and the job.succeeded event payload (operator/audit channel).
            errorCode: null,
            errorMessage: null,
          },
        })
        const keys = jobQuotaOperationKeys(envelope.jobId, envelope.generation)
        await this.quota.commit(tx, context, { operationKey: keys.commit, reserveOperationKey: keys.reserve })
        await this.appendAttempt(tx, envelope, token, 'SUCCEEDED', classified, caught)
        const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
        await this.events.append(tx, this.eventInput(job, 'job.succeeded', {
          jobId: job.id,
          status: job.status,
          reconciled: true,
          reconciledReason: PRODUCT_PARSE_RECONCILIATION_REASON,
          originalErrorCode: classified.code,
          originalErrorMessage: classified.safeMessage,
        }))
        return 'BUSINESS_SUCCEEDED' as const
      }

      if (expectedType === 'content.generate-text.v1'
        && generation?.status === 'SUCCEEDED'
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
      const effectiveBlocked = blocked && !integrityFailure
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

      await this.appendAttempt(
        tx,
        envelope,
        token,
        effectiveBlocked ? 'BLOCKED' : effectiveTerminal ? 'DEAD' : 'RETRY',
        effectiveError,
        caught,
      )
      if (effectiveTerminal) {
        if (productParse) {
          await tx.productFile.updateMany({
            where: { id: productParse.productFileId, status: 'PROCESSING' },
            data: { status: 'FAILED' },
          })
        }
        const keys = jobQuotaOperationKeys(envelope.jobId, envelope.generation)
        await this.quota.release(tx, context, { operationKey: keys.release, reserveOperationKey: keys.reserve })
        if (!effectiveBlocked) {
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
        }
        const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } })
        await this.events.append(tx, this.eventInput(job, effectiveBlocked ? 'job.blocked' : 'job.failed', {
          jobId: job.id,
          status: job.status,
          errorCode: effectiveError.code,
        }))
      }
      return {
        outcome: effectiveBlocked ? 'BLOCKED' as const : effectiveTerminal ? 'DEAD' as const : 'RETRY' as const,
        error: effectiveError,
      }
      })
    } catch (transactionError) {
      // The settlement transaction above threw instead of committing — as opposed to committing
      // successfully and this function *deliberately* throwing afterwards (the DEAD/RETRY branches
      // below), to signal BullMQ. Before this catch existed, a throw here (e.g. the
      // QUOTA_RESERVATION_NOT_FOUND incident found 2026-08-31: a job type whose quota reservation
      // was never created at acceptance time, so this same fail() call's own `quota.release`
      // inside the transaction throws) propagated straight out of fail() and out of run() uncaught.
      // fail() exists specifically to be the place a stuck/errored job always reaches a visible
      // terminal state or a legible retry — a throw from *inside* fail() itself defeats that
      // purpose the same way the original incident did: the job is left exactly where it was
      // (RUNNING, or QUEUED after a reconciler repair), heartbeat/status untouched, with nothing in
      // background_jobs saying why. emergencyFail is the last-resort backstop for that: a minimal,
      // single-table write with no dependency on whatever failed above (no quota, no
      // parseJob/generationRecord lookups, no dead-letter/event bookkeeping), so it has the best
      // chance of succeeding even when the reason the main transaction failed is itself a form of
      // data inconsistency. It is best-effort, not guaranteed — if it *also* fails (e.g. the
      // database itself is unreachable), the job is left as-is and JobReconciler.tick()'s
      // heartbeat-staleness sweep is the next, cross-process backstop that will eventually catch it.
      await this.emergencyFail(envelope, token, transactionError)
      throw transactionError
    }

    if (settlement === 'UNCHANGED' || settlement === 'BUSINESS_SUCCEEDED') return
    if (settlement.outcome === 'DEAD' || settlement.outcome === 'BLOCKED') {
      throw new UnrecoverableError(`${settlement.error.code}: ${settlement.error.safeMessage}`)
    }
    throw new Error(`${settlement.error.code}: ${settlement.error.safeMessage}`)
  }

  /**
   * Last-resort backstop when fail()'s own settlement transaction throws instead of committing (see
   * the catch block above) — writes just enough to `background_jobs` for the job to read back as a
   * terminal, explained failure instead of silently staying RUNNING/QUEUED forever with whatever
   * status/error_code it already had. Deliberately minimal and independent of everything the main
   * transaction depends on:
   *  - No parseJob/generationRecord/productFile lookups or updates — those are exactly the kind of
   *    state the main transaction may have failed while touching.
   *  - Quota release is attempted separately below, in its own try/catch, and never allowed to block
   *    the status write — a job stuck RUNNING because *this* method also threw on quota would be the
   *    same unrecoverable failure mode all over again.
   *  - No job.failed event, no jobAttempt row, no deadLetterEntry: all secondary bookkeeping that
   *    would only compound the chance of a second failure here. The status/errorCode/errorMessage on
   *    background_jobs itself is the one write that every existing reader (apps/api's job view,
   *    apps/web's polling UI, JobReconciler) already depends on to tell a job is done and why.
   * Uses runningFence-shaped conditions manually rather than calling runningFence() itself: the job
   * may have already left RUNNING (e.g. a reconciler repair moved it to QUEUED between claim and this
   * failure), and this write must land regardless of which of those two states it is currently in.
   */
  private async emergencyFail(
    envelope: JobEnvelope,
    token: ExecutionToken,
    cause: unknown,
  ): Promise<void> {
    const message = cause instanceof Error ? cause.message : String(cause)
    try {
      const context = executionContext(envelope.tenantId)
      await withTenantTransaction(context, (tx) => tx.backgroundJob.updateMany({
        where: {
          tenantId: envelope.tenantId,
          id: envelope.jobId,
          generation: envelope.generation,
          status: { in: ['RUNNING', 'QUEUED'] },
          attemptCount: token.attemptNumber,
        },
        data: {
          status: 'DEAD',
          errorCode: 'JOB_FAIL_HANDLER_FAILED',
          errorMessage: `fail() settlement threw: ${message}`.slice(0, 1_000),
          finishedAt: new Date(),
          heartbeatAt: new Date(),
          resourceVersion: { increment: 1 },
        },
      }))
    } catch {
      // Swallowed deliberately: this is already the backstop for fail()'s own failure. If it also
      // fails, JobReconciler.tick() is the ultimate cross-process backstop — it judges purely on
      // heartbeat staleness (see job-reconciler.ts), not on any state this method was trying to
      // write, so it still reclaims the job on its next tick regardless of what happened here.
      // Rethrowing would just be a second uncaught throw layered on the first.
    }
    try {
      const context = executionContext(envelope.tenantId)
      const keys = jobQuotaOperationKeys(envelope.jobId, envelope.generation)
      await withTenantTransaction(context, (tx) =>
        this.quota.release(tx, context, { operationKey: keys.release, reserveOperationKey: keys.reserve }))
    } catch {
      // Best-effort only — see the comment on this method. A reservation that fails to release here
      // (including the exact QUOTA_RESERVATION_NOT_FOUND case that routed the caller into
      // emergencyFail in the first place, where release will predictably fail again for the same
      // reason) is a quota-ledger inconsistency for a human to reconcile, not something worth a
      // second layer of fallback logic — the job's terminal status above is already written and does
      // not depend on this succeeding.
    }
  }

  /**
   * Every job type shares reliability.jobTimeoutMs except the three below, which each need a much
   * larger budget than a single 30s provider call allows:
   *  - product.parse.v1 and product.prepare-evidence.v2's bounded document paths (the former may
   *    use ~130 sequential-wave vision calls plus two
   *    more LLM calls — see PRODUCT_PARSE_JOB_TIMEOUT_MS in packages/config/src/node-config.ts).
   *  - product.catalog-identify.v1, which runs the same page loop over the same document: it calls
   *    understandBrochurePages on every rendered page of an uploaded catalogue (136 on the measured
   *    sample) before grouping the result into candidates. It shares the parse budget rather than
   *    getting its own because it is bounded by the identical arithmetic; anything that changes one
   *    changes the other. Without this branch it inherited the 30s default and could never finish,
   *    which made the whole catalogue path unreachable in a real run while every test passed —
   *    tests stub the provider, so the page loop returns instantly there.
   *  - content.asset.workflow.v1's brochure pipeline (4 sequential paid-provider calls — vision,
   *    image generation, 2x regional copy — plus 2 sequential PDF renders; see
   *    CONTENT_ASSET_WORKFLOW_JOB_TIMEOUT_MS in packages/config/src/node-config.ts for the
   *    arithmetic).
   * Keeping the branch here rather than in config keeps the shared default honest for every other
   * job type instead of quietly raising it for all of them.
   */
  private timeoutMsFor(type: string): number {
    if (type === 'product.parse.v1' || type === PRODUCT_PREPARE_EVIDENCE_JOB_TYPE) {
      return this.reliability.productParseJobTimeoutMs
    }
    if (type === 'content.asset.workflow.v1') return this.reliability.contentAssetWorkflowJobTimeoutMs
    // Fixed-generation gets its own budget rather than falling to jobTimeoutMs's 30s default.
    // DIGITAL_HUMAN is a real remote render (submit, poll, download), and the sibling factory-tour
    // live implementation was measured end-to-end at 22min46s, so a 30s ceiling (or the brochure
    // pipeline's 8min one) would kill a healthy render and report it as a timeout. See
    // CONTENT_ASSET_FIXED_GENERATION_JOB_TIMEOUT_MS in packages/config for the measurement and for
    // why this is not folded into the brochure pipeline's budget.
    if (type === FIXED_CONTENT_ASSET_JOB_TYPE) return this.reliability.contentAssetFixedGenerationJobTimeoutMs
    return this.reliability.jobTimeoutMs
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
    name: 'job.queued' | 'job.running' | 'job.progress' | 'job.succeeded' | 'job.failed' | 'job.blocked',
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

/**
 * V2's processor result carries the immutable hard-evidence snapshot separately from the compact
 * job payload. Persist both on the background job so GET /jobs and product parse-job listings can
 * render the same truthful evidence without reaching into worker memory or inventing a stage.
 */
export function persistedResult(result: JobProcessorResult): Prisma.InputJsonObject {
  if (result.type !== PRODUCT_PREPARE_EVIDENCE_JOB_TYPE) return result.payload as Prisma.InputJsonObject
  return {
    ...(result.payload as Prisma.InputJsonObject),
    ...(result.evidence as unknown as Prisma.InputJsonObject),
  }
}

function parseFixedGenerationSnapshot(value: Prisma.JsonValue): {
  productId: string
  generationType: 'PRODUCT_MANUAL' | 'POSTER'
  locale: string | null
  targetMarket: string | null
} {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return invalidGenerationSnapshot()
  const request = (value as Record<string, unknown>).request
  if (typeof request !== 'object' || request === null || Array.isArray(request)) return invalidGenerationSnapshot()
  const fields = request as Record<string, unknown>
  if (typeof fields.productId !== 'string'
    || (fields.generationType !== 'PRODUCT_MANUAL' && fields.generationType !== 'POSTER')) {
    return invalidGenerationSnapshot()
  }
  const parameters = typeof fields.parameters === 'object' && fields.parameters !== null && !Array.isArray(fields.parameters)
    ? fields.parameters as Record<string, unknown>
    : {}
  const locale = typeof parameters.locale === 'string' ? parameters.locale : null
  const targetMarket = typeof parameters.targetMarket === 'string' ? parameters.targetMarket : null
  return {
    productId: fields.productId,
    generationType: fields.generationType,
    locale,
    targetMarket,
  }
}

function invalidGenerationSnapshot(): never {
  throw new JobExecutionError('CONTENT_ASSET_GENERATION_SNAPSHOT_INVALID', 'CONTENT_ASSET_GENERATION_SNAPSHOT_INVALID', false)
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
