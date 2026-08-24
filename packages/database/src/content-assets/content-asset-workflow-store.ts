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
  sourceUploadIds: readonly string[]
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
    const request = contentAssetWorkflowRequestSchema.parse({ sourceUploadIds: input.sourceUploadIds })
    const idempotencyKeyHash = sha256(idempotencyKeySchema.parse(input.idempotencyKey))
    const lockKey = `${input.tenantId}:${CONTENT_ASSET_WORKFLOW_JOB_TYPE}:${idempotencyKeyHash}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, ${0n}))`

    const uploads = await this.loadInputUploads(tx, input.tenantId, request.sourceUploadIds)
    const inputFingerprint = canonicalValueHash({
      schemaVersion: 'content-asset-workflow-input/1',
      workflowVersion: input.workflowVersion,
      sources: uploads.map((upload) => ({
        uploadId: upload.id,
        sha256: upload.sha256,
        mimeType: upload.detectedMimeType,
        byteSize: upload.verifiedSize.toString(),
      })),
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
    await tx.contentAssetWorkflowArtifact.createMany({ data: uploads.map((upload) => ({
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
    })) })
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
    if (row.status !== 'PENDING') assertCheckpointIdentity(row, input.inputFingerprint, provider)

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
          ...provider,
          providerOperationId: null,
          failureCode: null,
          startedAt: now,
          finishedAt: null,
          resourceVersion: { increment: 1 },
        },
      })
    } catch (error: unknown) {
      if (isUniqueViolation(error)) fail('CONTENT_ASSET_PROVIDER_REQUEST_KEY_CONFLICT')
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
  ) {
    const uploads = await tx.fileUpload.findMany({
      where: {
        tenantId,
        id: { in: [...sourceUploadIds] },
        purpose: 'CONTENT_ASSET_WORKFLOW',
      },
    })
    if (uploads.length !== sourceUploadIds.length) fail('CONTENT_ASSET_INPUT_INVALID')
    const byId = new Map(uploads.map((upload) => [upload.id, upload]))
    const normalized = [...sourceUploadIds].sort().map((uploadId) => {
      const upload = byId.get(uploadId)
      if (!upload
        || upload.status !== 'COMPLETED'
        || upload.purpose !== 'CONTENT_ASSET_WORKFLOW'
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
  if (row.inputFingerprint !== inputFingerprint
    || row.providerId !== provider.providerId
    || row.modelId !== provider.modelId
    || row.modelVersion !== provider.modelVersion
    || row.profileVersion !== provider.profileVersion
    || row.templateVersion !== provider.templateVersion
    || row.promptFingerprint !== provider.promptFingerprint
    || row.providerRequestKeyHash !== provider.providerRequestKeyHash) {
    fail('CONTENT_ASSET_CHECKPOINT_CONFLICT')
  }
}

function isNewerExecution(input: ContentAssetWorkflowExecution, row: CheckpointRow): boolean {
  return input.jobGeneration > row.jobGeneration
    || (input.jobGeneration === row.jobGeneration && input.attemptNumber > row.attemptNumber)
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
  if (!artifacts.some(({ kind }) => kind === 'INPUT_IMAGE')) fail('CONTENT_ASSET_WORKFLOW_INCOMPLETE')
  for (const [kind, locale] of required) requiredArtifact(artifacts, kind, locale)
}

function requiredArtifact(
  artifacts: readonly ContentAssetWorkflowArtifact[],
  kind: ContentAssetWorkflowArtifactKind,
  locale: 'zh-CN' | 'en-US' | null,
): ContentAssetWorkflowArtifact {
  const matches = artifacts.filter((artifact) => artifact.kind === kind && artifact.locale === locale)
  if (matches.length !== 1) fail('CONTENT_ASSET_WORKFLOW_INCOMPLETE')
  return matches[0]!
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
}

function fail(code: ContentAssetWorkflowStoreErrorCode, message?: string): never {
  throw new ContentAssetWorkflowStoreError(code, message)
}
