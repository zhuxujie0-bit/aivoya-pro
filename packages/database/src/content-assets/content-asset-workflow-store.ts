import { randomUUID } from 'node:crypto'

import {
  CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS,
  CONTENT_ASSET_WORKFLOW_JOB_TYPE,
  contentAssetWorkflowArtifactSchema,
  contentAssetWorkflowCheckpointSchema,
  contentAssetWorkflowJobResultSchema,
  contentAssetWorkflowInternalJobViewSchema,
  contentAssetWorkflowManifestSchema,
  contentAssetWorkflowObjectKeySchema,
  contentAssetWorkflowRequestSchema,
  idempotencyKeySchema,
  validateContentAssetWorkflowTopology,
  validateContentAssetWorkflowCheckpointProvenance,
  validateContentAssetWorkflowManifestClosure,
  type ContentAssetWorkflowArtifact,
  type ContentAssetWorkflowArtifactKind,
  type ContentAssetWorkflowArtifactSourceRole,
  type ContentAssetWorkflowCheckpoint,
  type ContentAssetWorkflowCheckpointStep,
  type ContentAssetWorkflowJobResult,
  type ContentAssetWorkflowInternalJobView,
} from '@aivoya/contracts'

import { Prisma } from '../generated/prisma/client.js'
import { canonicalValueHash, sha256 } from '../idempotency/canonical-request.js'
import type { EventStore } from '../events/event-store.js'
import type { OutboxStore } from '../outbox/outbox-store.js'

const MAX_IMAGE_BYTES = 15n * 1024n * 1024n
const allowedImageMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const sha256Pattern = /^[a-f0-9]{64}$/u
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

// Statuses BackgroundJob.status can settle into where apps/worker/src/processors/job-runner.ts's own
// isTerminal() agrees the job-runner will never claim another attempt on its own — see fail() (DEAD
// once attempts are exhausted or the error is non-retryable) and claim()'s isTerminal() gate. The only
// way a job leaves one of these is an operator calling JobRecoveryService.retry (DEAD/BLOCKED only),
// which bumps generation and starts a fresh attempt cycle.
const TERMINAL_BACKGROUND_JOB_STATUSES = new Set(['SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED'])

export type ContentAssetWorkflowStoreErrorCode =
  | 'CONTENT_ASSET_ARTIFACT_CONFLICT'
  | 'CONTENT_ASSET_ARTIFACT_NOT_FOUND'
  | 'CONTENT_ASSET_ARTIFACT_SOURCE_INVALID'
  | 'CONTENT_ASSET_CHECKPOINT_CONFLICT'
  | 'CONTENT_ASSET_CHECKPOINT_TRANSITION_INVALID'
  | 'CONTENT_ASSET_EXECUTION_STALE'
  | 'CONTENT_ASSET_IDEMPOTENCY_CONFLICT'
  | 'CONTENT_ASSET_INPUT_INVALID'
  | 'CONTENT_ASSET_PROVIDER_RECOVERY_REQUIRED'
  | 'CONTENT_ASSET_PROVIDER_OPERATION_CONFLICT'
  | 'CONTENT_ASSET_PROVIDER_REQUEST_KEY_CONFLICT'
  | 'CONTENT_ASSET_PROVIDER_REQUEST_IN_PROGRESS'
  | 'CONTENT_ASSET_PROVENANCE_INVALID'
  | 'CONTENT_ASSET_WORKFLOW_INCOMPLETE'
  | 'CONTENT_ASSET_WORKFLOW_NOT_FOUND'

export class ContentAssetWorkflowStoreError extends Error {
  constructor(readonly code: ContentAssetWorkflowStoreErrorCode, message: string = code) {
    super(message)
    this.name = 'ContentAssetWorkflowStoreError'
  }
}

export type CreateContentAssetWorkflowInput = Readonly<{
  jobId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  idempotencyKey: string
  inputMode?: 'VISUAL_REFERENCE' | 'TEXT_GROUNDED'
  sourceUploadIds: readonly string[]
  evidenceAssets?: readonly Readonly<{
    parseJobId: string
    assetSha256: string
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
    byteSize: bigint
    objectKey: string
  }>[]
  generationRequest?: unknown
  workflowVersion: string
  maxAttempts: number
}>

export type ContentAssetWorkflowExecution = Readonly<{
  tenantId: string
  jobId: string
  jobGeneration: number
  attemptNumber: number
}>

export type ContentAssetWorkflowProviderIdentity = Readonly<{
  providerId: string
  modelId: string
  modelVersion: string
  profileVersion: string
  templateVersion: string | null
  promptFingerprint: string
  providerRequestKeyHash: string
}>

export type StartContentAssetWorkflowCheckpointInput = ContentAssetWorkflowExecution & Readonly<{
  step: ContentAssetWorkflowCheckpointStep
  inputFingerprint: string
  provider: ContentAssetWorkflowProviderIdentity | null
}>

export type StartContentAssetWorkflowCheckpointResult = Readonly<{
  disposition: 'STARTED' | 'RESUMED' | 'RESTARTED' | 'SUCCEEDED' | 'WAITING_PROVIDER'
  checkpoint: ContentAssetWorkflowCheckpoint
}>

export type AppendContentAssetWorkflowArtifactInput = ContentAssetWorkflowExecution & Readonly<{
  artifactId: string
  artifactKey: string
  kind: ContentAssetWorkflowArtifactKind
  locale: 'zh-CN' | 'en-US' | null
  checkpointStep: ContentAssetWorkflowCheckpointStep
  schemaVersion: string
  artifactVersion: string
  contentFingerprint: string
  sha256: string
  filename: string
  mimeType: string
  byteSize: bigint
  storageProvider: string
  objectKey: string
  uploadId: null
  providerId: string | null
  modelId: string | null
  modelVersion: string | null
  profileVersion: string | null
  templateVersion: string | null
  promptFingerprint: string | null
  sources: readonly Readonly<{
    sourceArtifactId: string
    role: ContentAssetWorkflowArtifactSourceRole
    sourceFingerprint: string
  }>[]
}>

type CheckpointRow = {
  id: string
  workflowRunId: string
  step: ContentAssetWorkflowCheckpointStep
  status: 'PENDING' | 'RUNNING' | 'WAITING_PROVIDER' | 'SUCCEEDED' | 'FAILED' | 'SUBMISSION_UNKNOWN'
  jobGeneration: number
  attemptNumber: number
  resourceVersion: number
  inputFingerprint: string | null
  outputFingerprint: string | null
  providerId: string | null
  modelId: string | null
  modelVersion: string | null
  profileVersion: string | null
  templateVersion: string | null
  promptFingerprint: string | null
  providerRequestKeyHash: string | null
  providerOperationId: string | null
  failureCode: string | null
  startedAt: Date | null
  finishedAt: Date | null
  updatedAt: Date
}

type ArtifactRow = {
  id: string
  workflowRunId: string
  artifactKey: string
  kind: ContentAssetWorkflowArtifactKind
  locale: string | null
  checkpointStep: ContentAssetWorkflowCheckpointStep | null
  schemaVersion: string
  artifactVersion: string
  contentFingerprint: string
  sha256: string
  filename: string
  mimeType: string
  byteSize: bigint
  storageProvider: string
  objectKey: string
  uploadId: string | null
  providerId: string | null
  modelId: string | null
  modelVersion: string | null
  profileVersion: string | null
  templateVersion: string | null
  promptFingerprint: string | null
  createdAt: Date
  sourceLinks: readonly {
    sourceArtifactId: string
    role: ContentAssetWorkflowArtifactSourceRole
    sourceFingerprint: string
  }[]
}

const artifactInclude = {
  sourceLinks: {
    select: { sourceArtifactId: true, role: true, sourceFingerprint: true },
    orderBy: { sourceArtifactId: 'asc' as const },
  },
} as const

export class ContentAssetWorkflowStore {
  constructor(
    private readonly outbox: Pick<OutboxStore, 'enqueue'>,
    private readonly events: Pick<EventStore, 'append'>,
  ) {}

  async createOrReplay(
    tx: Prisma.TransactionClient,
    input: CreateContentAssetWorkflowInput,
  ): Promise<{ replayed: boolean, jobId: string, inputFingerprint: string }> {
    validateCreateInput(input)
    const evidenceAssets = input.evidenceAssets ?? []
    const request = contentAssetWorkflowRequestSchema.parse({
      inputMode: input.inputMode ?? 'VISUAL_REFERENCE',
      sourceUploadIds: input.sourceUploadIds,
      ...(evidenceAssets.length === 0 ? {} : { evidenceAssetSha256s: evidenceAssets.map(({ assetSha256 }) => assetSha256) }),
    })
    const idempotencyKeyHash = sha256(idempotencyKeySchema.parse(input.idempotencyKey))
    const lockKey = `${input.tenantId}:${CONTENT_ASSET_WORKFLOW_JOB_TYPE}:${idempotencyKeyHash}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, ${0n}))`

    const uploads = await this.loadInputUploads(
      tx,
      input.tenantId,
      request.sourceUploadIds,
      input.generationRequest !== undefined,
    )
    const derivedAssets = evidenceAssets.map((asset) => normalizeEvidenceAsset(input.tenantId, asset))
    const inputFingerprint = canonicalValueHash({
      schemaVersion: 'content-asset-workflow-input/1',
      workflowVersion: input.workflowVersion,
      ...(input.generationRequest === undefined ? {} : { generationRequest: input.generationRequest }),
      sources: [...uploads.map((upload) => ({
        uploadId: upload.id,
        sha256: upload.sha256,
        mimeType: upload.detectedMimeType,
        byteSize: upload.verifiedSize.toString(),
      })), ...derivedAssets.map((asset) => ({
        evidenceAssetSha256: asset.sha256,
        sha256: asset.sha256,
        mimeType: asset.detectedMimeType,
        byteSize: asset.verifiedSize.toString(),
      }))],
    })
    const existing = await tx.contentAssetWorkflowRun.findUnique({
      where: { tenantId_idempotencyKeyHash: { tenantId: input.tenantId, idempotencyKeyHash } },
    })
    if (existing) {
      if (existing.inputFingerprint !== inputFingerprint
        || existing.workflowVersion !== input.workflowVersion) {
        fail('CONTENT_ASSET_IDEMPOTENCY_CONFLICT')
      }
      return { replayed: true, jobId: existing.backgroundJobId, inputFingerprint }
    }

    const job = await tx.backgroundJob.create({ data: {
      id: input.jobId,
      tenantId: input.tenantId,
      type: CONTENT_ASSET_WORKFLOW_JOB_TYPE,
      businessKey: `content-asset-workflow:${idempotencyKeyHash}`,
      status: 'ACCEPTED',
      requestedById: input.actorId,
      requestId: input.requestId,
      correlationId: input.correlationId,
      input: { workflowRunId: input.jobId },
      maxAttempts: input.maxAttempts,
    } })
    await tx.contentAssetWorkflowRun.create({ data: {
      id: job.id,
      tenantId: input.tenantId,
      backgroundJobId: job.id,
      workflowVersion: input.workflowVersion,
      inputFingerprint,
      idempotencyKeyHash,
    } })
    await tx.contentAssetWorkflowCheckpoint.createMany({ data:
      CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS.map((step) => ({
        id: randomUUID(),
        tenantId: input.tenantId,
        workflowRunId: job.id,
        step,
      })),
    })
    await tx.contentAssetWorkflowArtifact.createMany({ data: [...uploads.map((upload) => ({
      id: randomUUID(),
      tenantId: input.tenantId,
      workflowRunId: job.id,
      artifactKey: `input-image:${upload.id}`,
      kind: 'INPUT_IMAGE' as const,
      locale: null,
      checkpointStep: null,
      schemaVersion: 'content-asset-input-image/1',
      artifactVersion: '1',
      contentFingerprint: upload.sha256,
      sha256: upload.sha256,
      filename: upload.originalName,
      mimeType: upload.detectedMimeType,
      byteSize: upload.verifiedSize,
      storageProvider: upload.providerKey,
      objectKey: upload.objectKey,
      uploadId: upload.id,
      sourcesSealedAt: new Date(),
    })), ...derivedAssets.map((asset) => ({
      id: randomUUID(),
      tenantId: input.tenantId,
      workflowRunId: job.id,
      artifactKey: `input-evidence-image:${asset.sha256}`,
      kind: 'INPUT_IMAGE' as const,
      locale: null,
      checkpointStep: null,
      schemaVersion: 'content-asset-input-image/1',
      artifactVersion: '1',
      contentFingerprint: asset.sha256,
      sha256: asset.sha256,
      filename: asset.originalName,
      mimeType: asset.detectedMimeType,
      byteSize: asset.verifiedSize,
      storageProvider: 's3',
      objectKey: asset.objectKey,
      uploadId: null,
      sourcesSealedAt: new Date(),
    }))] })
    await this.outbox.enqueue(tx, {
      tenantId: input.tenantId,
      backgroundJobId: job.id,
      eventType: CONTENT_ASSET_WORKFLOW_JOB_TYPE,
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: job.id,
      dedupeKey: `job:${job.id}:0`,
      internalPayload: {
        jobId: job.id,
        tenantId: input.tenantId,
        generation: 0,
        type: CONTENT_ASSET_WORKFLOW_JOB_TYPE,
        schemaVersion: 1,
      },
      publicPayload: {},
    })
    await this.events.append(tx, {
      tenantId: input.tenantId,
      visibility: 'TENANT',
      name: 'job.accepted',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: job.id,
      resourceVersion: 0,
      publicPayload: { jobId: job.id, type: job.type, status: job.status },
      requestId: input.requestId,
      correlationId: input.correlationId,
      actorId: input.actorId,
      occurredAt: job.createdAt,
    })
    return { replayed: false, jobId: job.id, inputFingerprint }
  }

  async getView(tx: Prisma.TransactionClient, jobId: string): Promise<ContentAssetWorkflowInternalJobView> {
    const run = await tx.contentAssetWorkflowRun.findFirst({
      where: { backgroundJobId: jobId },
      include: {
        backgroundJob: true,
        checkpoints: true,
        artifacts: { include: artifactInclude },
      },
    })
    if (!run) fail('CONTENT_ASSET_WORKFLOW_NOT_FOUND')
    const checkpoints = new Map(run.checkpoints.map((checkpoint) => [checkpoint.step, checkpoint]))
    return contentAssetWorkflowInternalJobViewSchema.parse({
      jobId: run.backgroundJob.id,
      tenantId: run.tenantId,
      status: run.backgroundJob.status,
      generation: run.backgroundJob.generation,
      attempts: run.backgroundJob.attemptCount,
      progress: run.backgroundJob.progress,
      workflowVersion: run.workflowVersion,
      inputFingerprint: run.inputFingerprint,
      errorCode: run.backgroundJob.errorCode,
      result: run.backgroundJob.result,
      checkpoints: CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS.map((step) => {
        const checkpoint = checkpoints.get(step)
        if (!checkpoint) fail('CONTENT_ASSET_WORKFLOW_INCOMPLETE')
        return hydrateCheckpoint(run.backgroundJob.id, checkpoint)
      }),
      artifacts: run.artifacts
        .map((artifact) => hydrateArtifact(run.backgroundJob.id, artifact))
        .sort((left, right) => left.artifactKey.localeCompare(right.artifactKey)),
      createdAt: run.backgroundJob.createdAt.toISOString(),
      updatedAt: run.backgroundJob.updatedAt.toISOString(),
    })
  }

  async getCheckpoint(
    tx: Prisma.TransactionClient,
    input: { tenantId: string, jobId: string, step: ContentAssetWorkflowCheckpointStep },
  ): Promise<ContentAssetWorkflowCheckpoint> {
    const row = await this.checkpointRow(tx, input)
    return hydrateCheckpoint(input.jobId, row)
  }

  /**
   * Read-only lookup used to (re)discover which workflow run's checkpoint a caller should reuse
   * the verified output of, once startCheckpoint has admitted a checkpoint into reuse mode (a
   * RUNNING/RESUMED/RESTARTED checkpoint whose providerId is set but providerRequestKeyHash is
   * null — see startCheckpoint). Never mutates state, so it is safe to call again on every retry.
   */
  /**
   * 找一条可以复用其已验证产物的成功 checkpoint。
   *
   * 判据是**内容**：同一批输入（inputFingerprint）+ 同一个 provider + 同一个 step + 已 SUCCEEDED。
   * 这里原本按 cawc_provider_request_key 唯一键找持有者，那个判据是错的——唯一键的职责是防止
   * 并发重复提交（互斥锁），而不是"谁有成果"。一旦某个持有者终态失败（供应商抖动失败，或者
   * 用户取消生成），它再也不会成功，却仍然永久占着那个键；后续同输入的任务只能各自写让位哨兵、
   * 各自全额付费，谁也复用不了谁。真机实测：用户取消一次之后，同一批图连跑两次，两次都在对着
   * 那条失败记录让位，两次都独立付了全额的 7 次调用。
   *
   * inputFingerprint 本身已经包含 provider 身份（见 pipeline.ts 的 stageInputFingerprint），
   * 所以它相同就意味着这是同一个付费请求；这里仍然带上 providerId 与 step，是为了走
   * cawc_reusable_idx 并让查询意图自解释。取最早成功的那一条，结果稳定、可重复。
   */
  async findReusableProviderRequest(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string
      providerId: string
      inputFingerprint: string
      step: ContentAssetWorkflowCheckpointStep
    },
  ): Promise<Readonly<{ jobId: string }> | undefined> {
    validateHash(input.inputFingerprint)
    const holder = await tx.contentAssetWorkflowCheckpoint.findFirst({
      where: {
        tenantId: input.tenantId,
        providerId: bounded(input.providerId, 128),
        step: input.step,
        inputFingerprint: input.inputFingerprint,
        status: 'SUCCEEDED',
      },
      orderBy: { finishedAt: 'asc' },
      include: { workflowRun: { select: { backgroundJobId: true } } },
    })
    return holder ? { jobId: holder.workflowRun.backgroundJobId } : undefined
  }

  async getArtifact(
    tx: Prisma.TransactionClient,
    input: { tenantId: string, artifactId: string },
  ): Promise<ContentAssetWorkflowArtifact> {
    const row = await tx.contentAssetWorkflowArtifact.findFirst({
      where: { tenantId: input.tenantId, id: input.artifactId },
      include: {
        ...artifactInclude,
        workflowRun: { select: { backgroundJobId: true } },
      },
    })
    if (!row) fail('CONTENT_ASSET_ARTIFACT_NOT_FOUND')
    return hydrateArtifact(row.workflowRun.backgroundJobId, row)
  }

  async startCheckpoint(
    tx: Prisma.TransactionClient,
    input: StartContentAssetWorkflowCheckpointInput,
  ): Promise<StartContentAssetWorkflowCheckpointResult> {
    validateExecution(input)
    validateHash(input.inputFingerprint)
    const provider = normalizeProvider(input.provider)
    await this.assertExecutionFence(tx, input)
    const row = await this.checkpointRow(tx, input)
    if (row.status !== 'PENDING') {
      assertCheckpointIdentity(row, input.inputFingerprint, provider)
    }

    if (row.status === 'SUCCEEDED') {
      return { disposition: 'SUCCEEDED', checkpoint: hydrateCheckpoint(input.jobId, row) }
    }
    if (row.status === 'WAITING_PROVIDER') {
      if (row.jobGeneration === input.jobGeneration && row.attemptNumber === input.attemptNumber) {
        return { disposition: 'WAITING_PROVIDER', checkpoint: hydrateCheckpoint(input.jobId, row) }
      }
      if (!isNewerExecution(input, row)) fail('CONTENT_ASSET_EXECUTION_STALE')
      const rebound = await tx.contentAssetWorkflowCheckpoint.updateMany({
        where: {
          tenantId: input.tenantId,
          workflowRunId: row.workflowRunId,
          step: input.step,
          status: 'WAITING_PROVIDER',
          resourceVersion: row.resourceVersion,
        },
        data: {
          jobGeneration: input.jobGeneration,
          attemptNumber: input.attemptNumber,
          resourceVersion: { increment: 1 },
        },
      })
      if (rebound.count !== 1) fail('CONTENT_ASSET_CHECKPOINT_TRANSITION_INVALID')
      return {
        disposition: 'WAITING_PROVIDER',
        checkpoint: hydrateCheckpoint(input.jobId, await this.checkpointRow(tx, input)),
      }
    }
    if (row.status === 'SUBMISSION_UNKNOWN') {
      fail('CONTENT_ASSET_PROVIDER_RECOVERY_REQUIRED')
    }
    if (row.status === 'RUNNING'
      && row.jobGeneration === input.jobGeneration
      && row.attemptNumber === input.attemptNumber) {
      return { disposition: 'RESUMED', checkpoint: hydrateCheckpoint(input.jobId, row) }
    }
    if (row.status !== 'PENDING' && !isNewerExecution(input, row)) {
      fail('CONTENT_ASSET_EXECUTION_STALE')
    }

    // Claiming (or re-claiming, on restart of a crashed attempt) this step's provider-request key.
    // Check up front — inside a still-healthy transaction — rather than reacting to the
    // unique-constraint violation, because Postgres aborts the whole transaction on that error and no
    // further queries would be possible. This check applies whether row.status is PENDING (a
    // brand-new run) or a stale RUNNING (restarting this same run's own crashed attempt, or retrying
    // an already-reuse-mode attempt — see below): on restart, the row itself may already be the sole
    // holder of its own real key from the crashed attempt, so a self-hit (holder.id === row.id) is
    // excluded — that is a normal re-claim, not a collision, and re-writing the same key to the same
    // row cannot violate the index.
    let writeProvider: ProviderWriteFields = provider
    if (provider.providerId && provider.providerRequestKeyHash) {
      const holder = await tx.contentAssetWorkflowCheckpoint.findUnique({
        where: { tenantId_providerId_providerRequestKeyHash: {
          tenantId: input.tenantId,
          providerId: provider.providerId,
          providerRequestKeyHash: provider.providerRequestKeyHash,
        } },
        include: { workflowRun: { select: { backgroundJobId: true } } },
      })
      if (holder && holder.id !== row.id) {
        if (holder.step !== input.step) fail('CONTENT_ASSET_PROVIDER_REQUEST_KEY_CONFLICT')
        if (holder.status === 'SUCCEEDED') {
          // An equivalent provider request already completed successfully in another workflow run.
          // Start this checkpoint too, but write a derived, this-row-scoped sentinel in place of the
          // real request-key hash: the "all null or all set" DB check constraint on the provider
          // identity columns forbids leaving providerRequestKeyHash null while providerId is set, so a
          // plain null cannot mark reuse mode. The sentinel is a deterministic function of this row's
          // own id and the real hash, so it can never collide with the real claimant's row (different
          // value), with any other run independently entering reuse mode for the same real key
          // (different row id), or — on every retry of this very row — with itself (same row id, same
          // real hash in, same sentinel out every time). The caller is responsible for reusing the
          // other run's verified output instead of submitting the request again; it detects this by
          // comparing the returned checkpoint's providerRequestKeyHash against the real hash it computed.
          writeProvider = { ...provider, providerRequestKeyHash: deriveReuseRequestKeyHash(row.id, provider.providerRequestKeyHash) }
        } else if (holder.status === 'WAITING_PROVIDER') {
          // recordProviderOperation only ever writes WAITING_PROVIDER after the provider already
          // accepted the request and returned an operation id (see its own validation below), so a
          // paid request was DEFINITELY submitted for this holder. "Still in flight" is only true while
          // the holder's own background job can still produce another attempt to poll or recover it —
          // the checkpoint's status never changes on its own, only in response to that job's process
          // calling back into this store. If that job is abandoned, the submitted request itself did
          // not go away, only the process tracking it did, so proceeding here risks paying twice.
          if (await this.isBackgroundJobAbandoned(tx, holder.workflowRun.backgroundJobId)) {
            failAbandonedProviderRequestHolder(holder.workflowRun.backgroundJobId, holder.id, holder.step, holder.status)
          }
          fail('CONTENT_ASSET_PROVIDER_REQUEST_IN_PROGRESS')
        } else if (holder.status === 'RUNNING') {
          // Unlike WAITING_PROVIDER, RUNNING is genuinely ambiguous about whether a paid request was
          // ever submitted: startCheckpoint writes RUNNING before any provider call is made, so a crash
          // here could equally mean "never reached the provider" or "reached it, but died before
          // recordProviderOperation could record that" — the exact uncertainty this store already names
          // below as SUBMISSION_UNKNOWN. While the holder's job is alive it will resolve this itself
          // shortly; once abandoned, we cannot tell which happened, so — same as SUBMISSION_UNKNOWN —
          // this must assume a request may already be out there and refuse to submit on its behalf.
          if (await this.isBackgroundJobAbandoned(tx, holder.workflowRun.backgroundJobId)) {
            failAbandonedProviderRequestHolder(holder.workflowRun.backgroundJobId, holder.id, holder.step, holder.status)
          }
          fail('CONTENT_ASSET_PROVIDER_REQUEST_IN_PROGRESS')
        } else if (holder.status === 'SUBMISSION_UNKNOWN') {
          // Already exactly the ambiguity described above, made explicit by the holder itself: it does
          // not yet know whether its own submission landed. While its job is alive, its own crash
          // recovery (calling the provider to check before ever resubmitting — see
          // recoverUnknownSubmission in paid-provider-stage.ts) will resolve it; once abandoned, nothing
          // ever will on its own.
          if (await this.isBackgroundJobAbandoned(tx, holder.workflowRun.backgroundJobId)) {
            failAbandonedProviderRequestHolder(holder.workflowRun.backgroundJobId, holder.id, holder.step, holder.status)
          }
          fail('CONTENT_ASSET_PROVIDER_REQUEST_IN_PROGRESS')
        } else if (holder.status === 'FAILED') {
          // 终态失败。它同时意味着两件事：没有可复用的已验证产物，也没有任何在飞的付费请求
          // ——这恰恰是最安全的状态，本行可以放心提交自己的请求，不存在重复付费的风险。
          //
          // 这里原本直接 fail('CONTENT_ASSET_PROVIDER_REQUEST_KEY_CONFLICT')，理由写的是
          // "同样的确定性请求会再次失败，所以不可重试"。那个前提是错的：失败绝大多数来自上游
          // 瞬时状况（限流、超时、网络抖动、供应商 5xx），与请求内容无关。实测反例——一次
          // CONTENT_ASSET_VISION_CALL_FAILED 之后立刻探测出网完全正常，而同一批上传的下一次
          // 生成却被这一行判成永久冲突、直接 DEAD 且不可重试。效果等于：用户第一次生成失败后，
          // 那批图就被永久拉黑，换任何内容类型、隔多久重试都再也生成不出来。
          //
          // 不能把 key 从 holder 身上挪走：guard_content_asset_workflow_checkpoint_update 明确
          // 禁止修改已开工行的 provider_request_key_hash（它是"我们为这个请求付过费"的审计事实，
          // 有意做成不可变）。所以改为让本行写一个"让位哨兵"避开唯一索引，然后照常自己提交。
          // 它与 reuse 哨兵必须是两个可区分的值：reuse 哨兵告诉调用方"去读别人的成果"，
          // 而这里要表达的恰恰相反——"没有别人的成果可读，自己去付费"。两者都不等于真 key，
          // 单凭"不等于真 key"无法区分，所以各用各的 domain separator。
          writeProvider = {
            ...provider,
            providerRequestKeyHash: deriveSupersededRequestKeyHash(row.id, provider.providerRequestKeyHash),
          }
        } else {
          // 保守兜底：出现了上面每一支都没有列举的状态，不猜它到底有没有付过费。
          fail('CONTENT_ASSET_PROVIDER_REQUEST_KEY_CONFLICT')
        }
      }
    }

    const now = new Date()
    let changed: { count: number }
    try {
      changed = await tx.contentAssetWorkflowCheckpoint.updateMany({
        where: {
          tenantId: input.tenantId,
          workflowRunId: row.workflowRunId,
          step: input.step,
          status: row.status,
          resourceVersion: row.resourceVersion,
        },
        data: {
          status: 'RUNNING',
          jobGeneration: input.jobGeneration,
          attemptNumber: input.attemptNumber,
          inputFingerprint: input.inputFingerprint,
          outputFingerprint: null,
          ...writeProvider,
          providerOperationId: null,
          failureCode: null,
          startedAt: now,
          finishedAt: null,
          resourceVersion: { increment: 1 },
        },
      })
    } catch (error: unknown) {
      // Only a race against a concurrent claimant of the same key can still reach here (the common
      // case was already resolved above). The transaction is poisoned by this point, so classify it
      // as transient rather than querying further; a retry will re-run the check above with full info.
      if (isUniqueViolation(error)) fail('CONTENT_ASSET_PROVIDER_REQUEST_IN_PROGRESS')
      throw error
    }
    if (changed.count !== 1) fail('CONTENT_ASSET_CHECKPOINT_TRANSITION_INVALID')
    const checkpoint = await this.checkpointRow(tx, input)
    return {
      disposition: row.status === 'PENDING' ? 'STARTED' : 'RESTARTED',
      checkpoint: hydrateCheckpoint(input.jobId, checkpoint),
    }
  }

  async recordProviderOperation(
    tx: Prisma.TransactionClient,
    input: ContentAssetWorkflowExecution & Readonly<{
      step: ContentAssetWorkflowCheckpointStep
      expectedResourceVersion: number
      providerOperationId: string
    }>,
  ): Promise<ContentAssetWorkflowCheckpoint> {
    try {
      return await this.transitionCheckpoint(tx, input, ['RUNNING'], {
        status: 'WAITING_PROVIDER',
        providerOperationId: bounded(input.providerOperationId, 512),
        failureCode: null,
        finishedAt: null,
      }, (row) => {
        if (!row.providerId || !row.modelId || !row.providerRequestKeyHash) {
          fail('CONTENT_ASSET_CHECKPOINT_TRANSITION_INVALID')
        }
      })
    } catch (error: unknown) {
      if (isUniqueViolation(error)) fail('CONTENT_ASSET_PROVIDER_OPERATION_CONFLICT')
      throw error
    }
  }

  async markSubmissionUnknown(
    tx: Prisma.TransactionClient,
    input: ContentAssetWorkflowExecution & Readonly<{
      step: ContentAssetWorkflowCheckpointStep
      expectedResourceVersion: number
      failureCode: string
    }>,
  ): Promise<ContentAssetWorkflowCheckpoint> {
    return this.transitionCheckpoint(tx, input, ['RUNNING'], {
      status: 'SUBMISSION_UNKNOWN',
      failureCode: bounded(input.failureCode, 100),
      finishedAt: new Date(),
    }, (row) => {
      if (!row.providerId || !row.modelId || !row.providerRequestKeyHash) {
        fail('CONTENT_ASSET_CHECKPOINT_TRANSITION_INVALID')
      }
    })
  }

  async recordRecoveredProviderOperation(
    tx: Prisma.TransactionClient,
    input: ContentAssetWorkflowExecution & Readonly<{
      step: ContentAssetWorkflowCheckpointStep
      expectedResourceVersion: number
      providerOperationId: string
    }>,
  ): Promise<ContentAssetWorkflowCheckpoint> {
    validateExecution(input)
    await this.assertExecutionFence(tx, input)
    const row = await this.checkpointRow(tx, input)
    if (row.status !== 'SUBMISSION_UNKNOWN'
      || row.resourceVersion !== input.expectedResourceVersion
      || (row.jobGeneration === input.jobGeneration && row.attemptNumber > input.attemptNumber)
      || row.jobGeneration > input.jobGeneration) {
      fail('CONTENT_ASSET_CHECKPOINT_TRANSITION_INVALID')
    }
    let changed: { count: number }
    try {
      changed = await tx.contentAssetWorkflowCheckpoint.updateMany({
        where: {
          tenantId: input.tenantId,
          workflowRunId: row.workflowRunId,
          step: input.step,
          status: 'SUBMISSION_UNKNOWN',
          resourceVersion: input.expectedResourceVersion,
        },
        data: {
          status: 'WAITING_PROVIDER',
          jobGeneration: input.jobGeneration,
          attemptNumber: input.attemptNumber,
          providerOperationId: bounded(input.providerOperationId, 512),
          failureCode: null,
          finishedAt: null,
          resourceVersion: { increment: 1 },
        },
      })
    } catch (error: unknown) {
      if (isUniqueViolation(error)) fail('CONTENT_ASSET_PROVIDER_OPERATION_CONFLICT')
      throw error
    }
    if (changed.count !== 1) fail('CONTENT_ASSET_CHECKPOINT_TRANSITION_INVALID')
    return hydrateCheckpoint(input.jobId, await this.checkpointRow(tx, input))
  }

  async completeCheckpoint(
    tx: Prisma.TransactionClient,
    input: ContentAssetWorkflowExecution & Readonly<{
      step: ContentAssetWorkflowCheckpointStep
      expectedResourceVersion: number
      outputFingerprint: string
    }>,
  ): Promise<ContentAssetWorkflowCheckpoint> {
    validateHash(input.outputFingerprint)
    return this.transitionCheckpoint(tx, input, ['RUNNING', 'WAITING_PROVIDER'], {
      status: 'SUCCEEDED',
      outputFingerprint: input.outputFingerprint,
      failureCode: null,
      finishedAt: new Date(),
    })
  }

  async failCheckpoint(
    tx: Prisma.TransactionClient,
    input: ContentAssetWorkflowExecution & Readonly<{
      step: ContentAssetWorkflowCheckpointStep
      expectedResourceVersion: number
      failureCode: string
    }>,
  ): Promise<ContentAssetWorkflowCheckpoint> {
    return this.transitionCheckpoint(tx, input, ['RUNNING', 'WAITING_PROVIDER'], {
      status: 'FAILED',
      failureCode: bounded(input.failureCode, 100),
      finishedAt: new Date(),
    })
  }

  async appendArtifact(
    tx: Prisma.TransactionClient,
    input: AppendContentAssetWorkflowArtifactInput,
  ): Promise<ContentAssetWorkflowArtifact> {
    validateExecution(input)
    await this.assertExecutionFence(tx, input)
    const run = await this.runRow(tx, input.tenantId, input.jobId)
    const draft = artifactDraft(input, new Date().toISOString())
    contentAssetWorkflowArtifactSchema.parse(draft)

    const artifactLockKey = [
      input.tenantId,
      run.id,
      input.artifactKey,
      input.artifactVersion,
    ].join(':')
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${artifactLockKey}, ${0n}))`

    const existing = await tx.contentAssetWorkflowArtifact.findUnique({
      where: { tenantId_workflowRunId_artifactKey_artifactVersion: {
        tenantId: input.tenantId,
        workflowRunId: run.id,
        artifactKey: input.artifactKey,
        artifactVersion: input.artifactVersion,
      } },
      include: artifactInclude,
    })
    if (existing) return this.resolveArtifactReplay(input.jobId, existing, draft)

    const checkpoint = await this.checkpointRow(tx, { ...input, step: input.checkpointStep })
    if (!['RUNNING', 'WAITING_PROVIDER'].includes(checkpoint.status)) {
      fail('CONTENT_ASSET_CHECKPOINT_TRANSITION_INVALID')
    }
    if (checkpoint.jobGeneration !== input.jobGeneration
      || checkpoint.attemptNumber !== input.attemptNumber) {
      fail('CONTENT_ASSET_EXECUTION_STALE')
    }

    await this.validateArtifactSources(tx, run.id, input.sources)
    try {
      await tx.contentAssetWorkflowArtifact.create({ data: {
        id: input.artifactId,
        tenantId: input.tenantId,
        workflowRunId: run.id,
        artifactKey: input.artifactKey,
        kind: input.kind,
        locale: input.locale,
        checkpointStep: input.checkpointStep,
        schemaVersion: input.schemaVersion,
        artifactVersion: input.artifactVersion,
        contentFingerprint: input.contentFingerprint,
        sha256: input.sha256,
        filename: input.filename,
        mimeType: input.mimeType,
        byteSize: input.byteSize,
        storageProvider: input.storageProvider,
        objectKey: input.objectKey,
        uploadId: null,
        providerId: input.providerId,
        modelId: input.modelId,
        modelVersion: input.modelVersion,
        profileVersion: input.profileVersion,
        templateVersion: input.templateVersion,
        promptFingerprint: input.promptFingerprint,
        sourcesSealedAt: null,
      } })
      if (input.sources.length > 0) {
        await tx.contentAssetWorkflowArtifactSource.createMany({ data: input.sources.map((source) => ({
          tenantId: input.tenantId,
          artifactId: input.artifactId,
          sourceArtifactId: source.sourceArtifactId,
          role: source.role,
          sourceFingerprint: source.sourceFingerprint,
        })) })
      }
      const sealed = await tx.contentAssetWorkflowArtifact.updateMany({
        where: {
          tenantId: input.tenantId,
          id: input.artifactId,
          workflowRunId: run.id,
          sourcesSealedAt: null,
        },
        data: { sourcesSealedAt: new Date() },
      })
      if (sealed.count !== 1) fail('CONTENT_ASSET_ARTIFACT_CONFLICT')
    } catch (error: unknown) {
      if (isUniqueViolation(error)) fail('CONTENT_ASSET_ARTIFACT_CONFLICT')
      throw error
    }
    const stored = await tx.contentAssetWorkflowArtifact.findUnique({
      where: { tenantId_workflowRunId_artifactKey_artifactVersion: {
        tenantId: input.tenantId,
        workflowRunId: run.id,
        artifactKey: input.artifactKey,
        artifactVersion: input.artifactVersion,
      } },
      include: artifactInclude,
    })
    if (!stored) fail('CONTENT_ASSET_ARTIFACT_CONFLICT')
    return this.resolveArtifactReplay(input.jobId, stored, draft)
  }

  async buildSuccessResult(
    tx: Prisma.TransactionClient,
    input: { tenantId: string, jobId: string, manifest: unknown },
  ): Promise<ContentAssetWorkflowJobResult> {
    const run = await this.runRow(tx, input.tenantId, input.jobId)
    const manifest = contentAssetWorkflowManifestSchema.parse(input.manifest)
    if (manifest.jobId !== input.jobId
      || manifest.workflowVersion !== run.workflowVersion
      || manifest.inputFingerprint !== run.inputFingerprint) {
      fail('CONTENT_ASSET_WORKFLOW_INCOMPLETE')
    }
    const checkpoints = await tx.contentAssetWorkflowCheckpoint.findMany({
      where: { tenantId: input.tenantId, workflowRunId: run.id },
    })
    if (checkpoints.length !== CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS.length
      || checkpoints.some(({ status }) => status !== 'SUCCEEDED')) {
      fail('CONTENT_ASSET_WORKFLOW_INCOMPLETE')
    }
    const rows = await tx.contentAssetWorkflowArtifact.findMany({
      where: { tenantId: input.tenantId, workflowRunId: run.id },
      include: artifactInclude,
    })
    const artifacts = rows.map((row) => hydrateArtifact(input.jobId, row))
    validateRequiredArtifacts(artifacts)
    validateContentAssetWorkflowManifestClosure({ manifest, artifacts })
    try {
      validateContentAssetWorkflowTopology({ manifest, artifacts })
      validateContentAssetWorkflowCheckpointProvenance({
        artifacts,
        checkpoints: checkpoints.map((checkpoint) =>
          hydrateCheckpoint(input.jobId, checkpoint as CheckpointRow)),
      })
    } catch {
      fail('CONTENT_ASSET_PROVENANCE_INVALID')
    }

    const manifestArtifact = artifacts.find((artifact) => artifact.kind === 'MANIFEST'
      && artifact.contentFingerprint === manifest.manifestFingerprint)
    if (!manifestArtifact) fail('CONTENT_ASSET_WORKFLOW_INCOMPLETE')
    const generatedImage = requiredArtifact(artifacts, 'GENERATED_IMAGE', null)
    const zhPdf = requiredArtifact(artifacts, 'PDF', 'zh-CN')
    const enPdf = requiredArtifact(artifacts, 'PDF', 'en-US')
    return contentAssetWorkflowJobResultSchema.parse({
      manifestArtifactId: manifestArtifact.artifactId,
      manifestFingerprint: manifest.manifestFingerprint,
      generatedImageArtifactId: generatedImage.artifactId,
      pdfArtifacts: [
        { locale: 'zh-CN', artifactId: zhPdf.artifactId, contentFingerprint: zhPdf.contentFingerprint },
        { locale: 'en-US', artifactId: enPdf.artifactId, contentFingerprint: enPdf.contentFingerprint },
      ],
    })
  }

  private async loadInputUploads(
    tx: Prisma.TransactionClient,
    tenantId: string,
    sourceUploadIds: readonly string[],
    allowProductUploads = false,
  ) {
    const uploads = await tx.fileUpload.findMany({
      where: {
        tenantId,
        id: { in: [...sourceUploadIds] },
        purpose: allowProductUploads ? { in: ['GENERIC', 'CONTENT_ASSET_WORKFLOW'] } : 'CONTENT_ASSET_WORKFLOW',
      },
    })
    if (uploads.length !== sourceUploadIds.length) fail('CONTENT_ASSET_INPUT_INVALID')
    const byId = new Map(uploads.map((upload) => [upload.id, upload]))
    const normalized = [...sourceUploadIds].sort().map((uploadId) => {
      const upload = byId.get(uploadId)
      if (!upload
        || upload.status !== 'COMPLETED'
        || (!allowProductUploads && upload.purpose !== 'CONTENT_ASSET_WORKFLOW')
        || (allowProductUploads && upload.purpose !== 'GENERIC' && upload.purpose !== 'CONTENT_ASSET_WORKFLOW')
        || !upload.sha256
        || !upload.detectedMimeType
        || upload.verifiedSize === null
        || upload.verifiedSize <= 0n
        || upload.verifiedSize > MAX_IMAGE_BYTES
        || !allowedImageMimeTypes.has(upload.detectedMimeType)
        || !contentAssetWorkflowObjectKeySchema.safeParse(upload.objectKey).success) {
        fail('CONTENT_ASSET_INPUT_INVALID')
      }
      return {
        id: upload.id,
        sha256: upload.sha256,
        detectedMimeType: upload.detectedMimeType,
        verifiedSize: upload.verifiedSize,
        providerKey: upload.providerKey,
        objectKey: upload.objectKey,
        originalName: upload.originalName,
      }
    })
    if (new Set(normalized.map(({ sha256 }) => sha256)).size !== normalized.length) {
      fail('CONTENT_ASSET_INPUT_INVALID')
    }
    return normalized
  }

  private async assertExecutionFence(
    tx: Prisma.TransactionClient,
    input: ContentAssetWorkflowExecution,
  ): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id::text AS id
      FROM background_jobs
      WHERE tenant_id = ${input.tenantId}::uuid
        AND id = ${input.jobId}::uuid
        AND status = 'RUNNING'::"JobStatus"
        AND generation = ${input.jobGeneration}
        AND attempt_count = ${input.attemptNumber}
      FOR UPDATE
    `)
    if (rows.length !== 1) fail('CONTENT_ASSET_EXECUTION_STALE')
  }

  /**
   * True once the background job owning a provider-request-key holder checkpoint has reached a
   * terminal status (see TERMINAL_BACKGROUND_JOB_STATUSES) — i.e. apps/worker's job-runner will never
   * claim another attempt for it on its own (fail() only settles a job to DEAD once its attempts are
   * exhausted or its error is non-retryable; claim() refuses any job whose status isTerminal()). A
   * holder in that state left its checkpoint in whatever status it was last written — RUNNING,
   * WAITING_PROVIDER, or SUBMISSION_UNKNOWN never change except in response to that same job's own
   * process calling back into this store, so a terminal job means the checkpoint is now permanently
   * stuck there, not "about to resolve." The only way out is an operator retrying that job (see
   * JobRecoveryService.retry, gated to DEAD/BLOCKED), which bumps its generation and starts a fresh
   * attempt — reclaiming this same checkpoint row through the ordinary RESTARTED/SUBMISSION_UNKNOWN
   * recovery paths in startCheckpoint/paid-provider-stage.ts, which always verify with the provider
   * before ever submitting again. A missing job row (should not happen; the relation is foreign-keyed)
   * is treated the same as terminal: nothing resumes a checkpoint whose owning job cannot be found.
   */
  private async isBackgroundJobAbandoned(tx: Prisma.TransactionClient, backgroundJobId: string): Promise<boolean> {
    const job = await tx.backgroundJob.findUnique({ where: { id: backgroundJobId }, select: { status: true } })
    return job === null || TERMINAL_BACKGROUND_JOB_STATUSES.has(job.status)
  }

  private async transitionCheckpoint(
    tx: Prisma.TransactionClient,
    input: ContentAssetWorkflowExecution & {
      step: ContentAssetWorkflowCheckpointStep
      expectedResourceVersion: number
    },
    from: CheckpointRow['status'][],
    data: Prisma.ContentAssetWorkflowCheckpointUpdateManyMutationInput,
    validate?: (row: CheckpointRow) => void,
  ): Promise<ContentAssetWorkflowCheckpoint> {
    validateExecution(input)
    await this.assertExecutionFence(tx, input)
    const row = await this.checkpointRow(tx, input)
    validate?.(row)
    if (!from.includes(row.status) || row.resourceVersion !== input.expectedResourceVersion) {
      fail('CONTENT_ASSET_CHECKPOINT_TRANSITION_INVALID')
    }
    const changed = await tx.contentAssetWorkflowCheckpoint.updateMany({
      where: {
        tenantId: input.tenantId,
        workflowRunId: row.workflowRunId,
        step: input.step,
        status: { in: from },
        jobGeneration: input.jobGeneration,
        attemptNumber: input.attemptNumber,
        resourceVersion: input.expectedResourceVersion,
      },
      data: { ...data, resourceVersion: { increment: 1 } },
    })
    if (changed.count !== 1) fail('CONTENT_ASSET_CHECKPOINT_TRANSITION_INVALID')
    return hydrateCheckpoint(input.jobId, await this.checkpointRow(tx, input))
  }

  private async runRow(tx: Prisma.TransactionClient, tenantId: string, jobId: string) {
    const run = await tx.contentAssetWorkflowRun.findFirst({
      where: { tenantId, backgroundJobId: jobId },
    })
    if (!run) fail('CONTENT_ASSET_WORKFLOW_NOT_FOUND')
    return run
  }

  private async checkpointRow(
    tx: Prisma.TransactionClient,
    input: { tenantId: string, jobId: string, step: ContentAssetWorkflowCheckpointStep },
  ): Promise<CheckpointRow> {
    const run = await this.runRow(tx, input.tenantId, input.jobId)
    const row = await tx.contentAssetWorkflowCheckpoint.findUnique({
      where: { tenantId_workflowRunId_step: {
        tenantId: input.tenantId,
        workflowRunId: run.id,
        step: input.step,
      } },
    })
    if (!row) fail('CONTENT_ASSET_WORKFLOW_INCOMPLETE')
    return row as CheckpointRow
  }

  private async validateArtifactSources(
    tx: Prisma.TransactionClient,
    workflowRunId: string,
    sources: AppendContentAssetWorkflowArtifactInput['sources'],
  ): Promise<void> {
    const sourceIds = sources.map(({ sourceArtifactId }) => sourceArtifactId)
    if (new Set(sourceIds).size !== sourceIds.length) fail('CONTENT_ASSET_ARTIFACT_SOURCE_INVALID')
    if (sourceIds.length === 0) return
    const stored = await tx.contentAssetWorkflowArtifact.findMany({
      where: { workflowRunId, id: { in: sourceIds } },
      select: { id: true, contentFingerprint: true },
    })
    const fingerprints = new Map(stored.map((artifact) => [artifact.id, artifact.contentFingerprint]))
    if (sources.some((source) => fingerprints.get(source.sourceArtifactId) !== source.sourceFingerprint)) {
      fail('CONTENT_ASSET_ARTIFACT_SOURCE_INVALID')
    }
  }

  private resolveArtifactReplay(
    jobId: string,
    stored: ArtifactRow,
    expected: ContentAssetWorkflowArtifact,
  ): ContentAssetWorkflowArtifact {
    const hydrated = hydrateArtifact(jobId, stored)
    if (canonicalValueHash(artifactIdentity(hydrated)) !== canonicalValueHash(artifactIdentity(expected))) {
      fail('CONTENT_ASSET_ARTIFACT_CONFLICT')
    }
    return hydrated
  }
}

function normalizeEvidenceAsset(
  tenantId: string,
  asset: NonNullable<CreateContentAssetWorkflowInput['evidenceAssets']>[number],
) {
  validateHash(asset.assetSha256)
  if (!uuidPattern.test(asset.parseJobId)
    || !allowedImageMimeTypes.has(asset.mimeType)
    || asset.byteSize <= 0n
    || asset.byteSize > MAX_IMAGE_BYTES
    || asset.objectKey !== `tenants/${tenantId}/product-evidence/${asset.parseJobId}/assets/${asset.assetSha256}`
    || !contentAssetWorkflowObjectKeySchema.safeParse(asset.objectKey).success) {
    fail('CONTENT_ASSET_INPUT_INVALID')
  }
  const extension = asset.mimeType === 'image/jpeg' ? 'jpg' : asset.mimeType.split('/')[1]!
  return {
    sha256: asset.assetSha256,
    detectedMimeType: asset.mimeType,
    verifiedSize: asset.byteSize,
    objectKey: asset.objectKey,
    originalName: `evidence-${asset.assetSha256}.${extension}`,
  }
}

function hydrateCheckpoint(jobId: string, row: CheckpointRow): ContentAssetWorkflowCheckpoint {
  return contentAssetWorkflowCheckpointSchema.parse({
    checkpointId: row.id,
    jobId,
    step: row.step,
    status: row.status,
    jobGeneration: row.jobGeneration,
    attemptNumber: row.attemptNumber,
    resourceVersion: row.resourceVersion,
    inputFingerprint: row.inputFingerprint,
    outputFingerprint: row.outputFingerprint,
    providerId: row.providerId,
    modelId: row.modelId,
    modelVersion: row.modelVersion,
    profileVersion: row.profileVersion,
    templateVersion: row.templateVersion,
    promptFingerprint: row.promptFingerprint,
    providerRequestKeyHash: row.providerRequestKeyHash,
    providerOperationId: row.providerOperationId,
    failureCode: row.failureCode,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  })
}

function hydrateArtifact(jobId: string, row: ArtifactRow): ContentAssetWorkflowArtifact {
  return contentAssetWorkflowArtifactSchema.parse({
    artifactId: row.id,
    jobId,
    artifactKey: row.artifactKey,
    kind: row.kind,
    locale: row.locale,
    checkpointStep: row.checkpointStep,
    schemaVersion: row.schemaVersion,
    artifactVersion: row.artifactVersion,
    contentFingerprint: row.contentFingerprint,
    sha256: row.sha256,
    filename: row.filename,
    mimeType: row.mimeType,
    byteSize: row.byteSize.toString(),
    storageProvider: row.storageProvider,
    objectKey: row.objectKey,
    uploadId: row.uploadId,
    provenance: {
      providerId: row.providerId,
      modelId: row.modelId,
      modelVersion: row.modelVersion,
      profileVersion: row.profileVersion,
      templateVersion: row.templateVersion,
      promptFingerprint: row.promptFingerprint,
    },
    sources: row.sourceLinks,
    createdAt: row.createdAt.toISOString(),
  })
}

function artifactDraft(
  input: AppendContentAssetWorkflowArtifactInput,
  createdAt: string,
): ContentAssetWorkflowArtifact {
  return contentAssetWorkflowArtifactSchema.parse({
    artifactId: input.artifactId,
    jobId: input.jobId,
    artifactKey: input.artifactKey,
    kind: input.kind,
    locale: input.locale,
    checkpointStep: input.checkpointStep,
    schemaVersion: input.schemaVersion,
    artifactVersion: input.artifactVersion,
    contentFingerprint: input.contentFingerprint,
    sha256: input.sha256,
    filename: input.filename,
    mimeType: input.mimeType,
    byteSize: input.byteSize.toString(),
    storageProvider: input.storageProvider,
    objectKey: input.objectKey,
    uploadId: input.uploadId,
    provenance: {
      providerId: input.providerId,
      modelId: input.modelId,
      modelVersion: input.modelVersion,
      profileVersion: input.profileVersion,
      templateVersion: input.templateVersion,
      promptFingerprint: input.promptFingerprint,
    },
    sources: input.sources,
    createdAt,
  })
}

function artifactIdentity(artifact: ContentAssetWorkflowArtifact) {
  const identity = { ...artifact }
  delete (identity as { createdAt?: string }).createdAt
  delete (identity as { artifactId?: string }).artifactId
  return {
    ...identity,
    sources: [...identity.sources].sort((left, right) =>
      left.sourceArtifactId.localeCompare(right.sourceArtifactId)),
  }
}

type ProviderWriteFields = Readonly<{
  providerId: string | null
  modelId: string | null
  modelVersion: string | null
  profileVersion: string | null
  templateVersion: string | null
  promptFingerprint: string | null
  providerRequestKeyHash: string | null
}>

function normalizeProvider(provider: ContentAssetWorkflowProviderIdentity | null) {
  if (!provider) return {
    providerId: null,
    modelId: null,
    modelVersion: null,
    profileVersion: null,
    templateVersion: null,
    promptFingerprint: null,
    providerRequestKeyHash: null,
  }
  validateHash(provider.providerRequestKeyHash)
  validateHash(provider.promptFingerprint)
  return {
    providerId: bounded(provider.providerId, 128),
    modelId: bounded(provider.modelId, 128),
    modelVersion: bounded(provider.modelVersion, 128),
    profileVersion: bounded(provider.profileVersion, 128),
    templateVersion: nullableBounded(provider.templateVersion, 128),
    promptFingerprint: provider.promptFingerprint,
    providerRequestKeyHash: provider.providerRequestKeyHash,
  }
}

function assertCheckpointIdentity(
  row: CheckpointRow,
  inputFingerprint: string,
  provider: ReturnType<typeof normalizeProvider>,
): void {
  // A row that entered provider-request reuse mode (see startCheckpoint) stores a derived,
  // this-row-scoped sentinel in place of the real request-key hash, because the real hash was
  // already claimed by another run's succeeded checkpoint. On every retry the caller still computes
  // and passes the real hash (it has no notion of "reuse mode"), so the identity check must accept
  // either an exact match (normal mode) or a match against that derived sentinel (reuse mode) —
  // both are the same identity, just recorded differently depending on which mode this row is in.
  const hashMatches = row.providerRequestKeyHash === provider.providerRequestKeyHash
    || (provider.providerRequestKeyHash !== null
      && row.providerRequestKeyHash === deriveReuseRequestKeyHash(row.id, provider.providerRequestKeyHash))
  if (row.inputFingerprint !== inputFingerprint
    || row.providerId !== provider.providerId
    || row.modelId !== provider.modelId
    || row.modelVersion !== provider.modelVersion
    || row.profileVersion !== provider.profileVersion
    || row.templateVersion !== provider.templateVersion
    || row.promptFingerprint !== provider.promptFingerprint
    || !hashMatches) {
    fail('CONTENT_ASSET_CHECKPOINT_CONFLICT')
  }
}

function isNewerExecution(input: ContentAssetWorkflowExecution, row: CheckpointRow): boolean {
  return input.jobGeneration > row.jobGeneration
    || (input.jobGeneration === row.jobGeneration && input.attemptNumber > row.attemptNumber)
}

/**
 * Derives the value written to provider_request_key_hash for a checkpoint that is reusing another
 * workflow run's already-succeeded provider request instead of submitting its own. The real hash is
 * already held by the other run's row under the (tenantId, providerId, providerRequestKeyHash)
 * unique index, and the "all null or all set" DB check constraint on the provider identity columns
 * forbids writing providerId with a null hash — so a distinguishable non-null placeholder is needed.
 * Deterministic in this row's own id, so retries of the same row reproduce the identical value
 * (idempotent), while different rows (this run vs. any other run also entering reuse mode for the
 * same real key) always produce different values (never collide with each other or the real holder).
 */
function deriveReuseRequestKeyHash(checkpointRowId: string, realProviderRequestKeyHash: string): string {
  return sha256(`content-asset-workflow-reuse/1:${checkpointRowId}:${realProviderRequestKeyHash}`)
}

/**
 * 让位哨兵：真 key 被一个**已终态失败**的 checkpoint 占着，那一行既没有可复用的产物、也没有
 * 在飞的请求，但它的 key 按 guard_content_asset_workflow_checkpoint_update 的规定不可更改。
 * 本行于是写这个哨兵避开唯一索引，然后照常自己提交付费请求。
 *
 * 与 deriveReuseRequestKeyHash 是两个独立的 domain separator，因为调用方要凭值区分两种含义
 * 相反的情形："去读别人已验证的成果"（reuse）与"没有成果可读，自己去付费"（本函数）。
 * 同样是行 id 与真 key 的确定性函数，所以不会撞上真 key、撞上别的行、或在本行重试时撞上自己。
 */
function deriveSupersededRequestKeyHash(checkpointRowId: string, realProviderRequestKeyHash: string): string {
  return sha256(`content-asset-workflow-superseded/1:${checkpointRowId}:${realProviderRequestKeyHash}`)
}

/**
 * Fails a startCheckpoint call that collided with a provider-request-key holder whose owning
 * background job is abandoned (see isBackgroundJobAbandoned) while the holder itself is RUNNING,
 * WAITING_PROVIDER, or SUBMISSION_UNKNOWN. The message names the holder so an operator (or whatever
 * reads the worker log — see checkpointWriteFailed in paid-provider-stage.ts) knows exactly which
 * background job to retry to resolve this safely, rather than trying this run again forever.
 */
function failAbandonedProviderRequestHolder(
  holderBackgroundJobId: string,
  holderCheckpointId: string,
  step: ContentAssetWorkflowCheckpointStep,
  status: CheckpointRow['status'],
): never {
  fail(
    'CONTENT_ASSET_PROVIDER_RECOVERY_REQUIRED',
    `provider request held by an abandoned checkpoint (background job ${holderBackgroundJobId}, `
    + `checkpoint ${holderCheckpointId}, step ${step}, status ${status}); retry that background job `
    + 'to resolve it safely before this request can proceed',
  )
}

function validateCreateInput(input: CreateContentAssetWorkflowInput): void {
  if (!Number.isInteger(input.maxAttempts) || input.maxAttempts < 1 || input.maxAttempts > 20) {
    fail('CONTENT_ASSET_INPUT_INVALID')
  }
  bounded(input.workflowVersion, 128)
}

function validateExecution(input: ContentAssetWorkflowExecution): void {
  if (!Number.isInteger(input.jobGeneration) || input.jobGeneration < 0
    || !Number.isInteger(input.attemptNumber) || input.attemptNumber < 1) {
    fail('CONTENT_ASSET_EXECUTION_STALE')
  }
}

function validateHash(value: string): void {
  if (!sha256Pattern.test(value)) fail('CONTENT_ASSET_INPUT_INVALID')
}

function bounded(value: string, max: number): string {
  const normalized = value.trim()
  if (normalized.length < 1 || normalized.length > max) fail('CONTENT_ASSET_INPUT_INVALID')
  return normalized
}

function nullableBounded(value: string | null, max: number): string | null {
  return value === null ? null : bounded(value, max)
}

function validateRequiredArtifacts(artifacts: readonly ContentAssetWorkflowArtifact[]): void {
  const required: readonly [ContentAssetWorkflowArtifactKind, 'zh-CN' | 'en-US' | null][] = [
    ['EVIDENCE_BUNDLE', null],
    ['PRODUCT_PROFILE', null],
    ['GENERATED_IMAGE', null],
    ['REGIONAL_COPY', 'zh-CN'],
    ['REGIONAL_COPY', 'en-US'],
    ['BROCHURE_SPEC', 'zh-CN'],
    ['BROCHURE_SPEC', 'en-US'],
    ['HTML', 'zh-CN'],
    ['HTML', 'en-US'],
    ['PDF', 'zh-CN'],
    ['PDF', 'en-US'],
    ['MANIFEST', null],
  ]
  const evidence = artifacts.find(({ kind }) => kind === 'EVIDENCE_BUNDLE')
  const textGrounded = evidence?.schemaVersion === 'content-asset-text-grounded-review/1'
  const inputCount = artifacts.filter(({ kind }) => kind === 'INPUT_IMAGE').length
  if (textGrounded ? inputCount !== 0 : inputCount < 1) fail('CONTENT_ASSET_WORKFLOW_INCOMPLETE')
  for (const [kind, locale] of required) requiredArtifact(artifacts, kind, locale)
}

function requiredArtifact(
  artifacts: readonly ContentAssetWorkflowArtifact[],
  kind: ContentAssetWorkflowArtifactKind,
  locale: 'zh-CN' | 'en-US' | null,
): ContentAssetWorkflowArtifact {
  // GENERATED_IMAGE may legitimately have optional angle companions (generated-image:<angle>);
  // the canonical slot is always the primary 'generated-image' artifact.
  const matches = artifacts.filter((artifact) => artifact.kind === kind && artifact.locale === locale
    && (kind !== 'GENERATED_IMAGE' || artifact.artifactKey === 'generated-image'))
  if (matches.length !== 1) fail('CONTENT_ASSET_WORKFLOW_INCOMPLETE')
  return matches[0]!
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
}

function fail(code: ContentAssetWorkflowStoreErrorCode, message?: string): never {
  throw new ContentAssetWorkflowStoreError(code, message)
}
