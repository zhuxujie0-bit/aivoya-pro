import { createHash, randomUUID } from 'node:crypto'
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { NodeConfig } from '@aivoya/config'
import {
  CONTENT_ASSET_WORKFLOW_VERSION,
  FIXED_CONTENT_ASSET_JOB_TYPE,
  fixedContentAssetJobResultSchema,
} from '@aivoya/contracts'
import {
  canonicalValueHash,
  ContentAssetWorkflowStore,
  ContentAssetWorkflowStoreError,
  EventStore,
  OutboxStore,
  QuotaService,
  jobQuotaOperationKeys,
  withTenantTransaction,
  type Prisma,
} from '@aivoya/database'
import {
  ContentAssetWorkflowError,
  type ContentAssetArtifactFile,
  type ContentAssetWorkflowBackendJob,
  type ContentAssetWorkflowContext,
  type ContentAssetWorkflowPort,
} from './content-asset-workflow.port.js'
import type {
  ContentAssetGenerationRequest,
  ContentAssetWorkflowInternalJobView,
} from '@aivoya/contracts'

const MAX_ATTEMPTS = 3
// Dev entitlement seeded by db:seed (quotaBucket phase0.test.jobs / development). The worker's
// JobRunner.succeed() commits this reservation on success; without a reservation the commit throws
// QUOTA_RESERVATION_NOT_FOUND and the SUCCEEDED transition rolls back (job loops in RUNNING).
const CONTENT_ASSET_ENTITLEMENT_KEY = 'phase0.test.jobs'
const CONTENT_ASSET_PERIOD_KEY = 'development'

/**
 * Production ContentAssetWorkflowPort: createJob persists the run + enqueues the workflow job
 * through the transactional outbox (the worker's OutboxDispatcher forwards it to BullMQ), getJob
 * reads the persisted view, getArtifact streams bytes from object storage. Replaces the
 * Unavailable/InMemory stubs so the end-to-end upload→PDF pipeline can run.
 */
export class ProductionContentAssetWorkflow implements ContentAssetWorkflowPort {
  private readonly store: ContentAssetWorkflowStore
  // Retained directly (not only inside `store`) so the FACTORY_TOUR/DIGITAL_HUMAN branch can create
  // its BackgroundJob + outbox/event rows without routing through the brochure-pipeline-specific
  // ContentAssetWorkflowStore.createOrReplay (which requires a ContentAssetWorkflowRun row).
  private readonly outbox: OutboxStore
  private readonly events: EventStore
  private readonly quota: QuotaService
  private readonly s3: S3Client
  private readonly bucket: string

  constructor(config: NodeConfig) {
    const reliable = config.reliability
    this.outbox = new OutboxStore({
      batchSize: reliable.outboxBatchSize,
      leaseMs: reliable.outboxLeaseMs,
      maxAttempts: reliable.outboxMaxAttempts,
      maxAgeMs: reliable.outboxMaxAgeHours * 60 * 60 * 1_000,
      maxDelayMs: reliable.outboxMaxDelayMs,
    })
    this.events = new EventStore()
    this.store = new ContentAssetWorkflowStore(this.outbox, this.events)
    this.quota = new QuotaService()
    const storage = config.storage
    if (!storage.bucket || !storage.endpoint || !storage.region || !storage.accessKeyId || !storage.secretAccessKey) {
      throw new Error('Content asset object storage is not fully configured')
    }
    this.bucket = storage.bucket
    this.s3 = new S3Client({
      endpoint: storage.endpoint,
      region: storage.region,
      forcePathStyle: storage.forcePathStyle,
      credentials: { accessKeyId: storage.accessKeyId, secretAccessKey: storage.secretAccessKey },
    })
  }

  async createJob(
    context: ContentAssetWorkflowContext,
    input: ContentAssetGenerationRequest,
    options: Readonly<{ idempotencyKey: string; signal: AbortSignal }>,
  ): Promise<Readonly<{ body: ContentAssetWorkflowBackendJob; replayed: boolean }>> {
    const jobId = randomUUID()
    if (input.generationType === 'FACTORY_TOUR' || input.generationType === 'DIGITAL_HUMAN') {
      try {
        return await withTenantTransaction(this.txContext(context), (tx) =>
          this.createFixedGenerationJob(tx, context, jobId, input, options))
      } catch (error) {
        throw mapStoreError(error)
      }
    }
    try {
      const created = await withTenantTransaction(this.txContext(context), async (tx) => {
        if (input.generationType !== 'PRODUCT_MANUAL' && input.generationType !== 'POSTER') {
          throw new ContentAssetWorkflowError('CONTENT_ASSET_GENERATION_TYPE_NOT_CONNECTED', 503)
        }
        const product = await tx.product.findFirst({
          where: { tenantId: context.tenantId, id: input.productId, status: 'ACTIVE' },
          select: { id: true },
        })
        if (!product) throw new ContentAssetWorkflowError('CONTENT_ASSET_PRODUCT_NOT_AVAILABLE', 400)
        const files = await tx.productFile.findMany({
          where: {
            tenantId: context.tenantId,
            productId: input.productId,
            id: { in: [...input.sourceFileIds] },
            status: 'PARSED',
            deletedAt: null,
          },
          select: {
            id: true, uploadId: true, objectKey: true, originalName: true,
            mimeType: true, size: true, sha256: true, kind: true,
          },
        })
        if (files.length !== input.sourceFileIds.length) {
          throw new ContentAssetWorkflowError('CONTENT_ASSET_SOURCE_FILE_NOT_AVAILABLE', 400)
        }
        const fileById = new Map(files.map((file) => [file.id, file]))
        const orderedFiles = input.sourceFileIds.map((fileId) => fileById.get(fileId)!)
        const sourceFiles = orderedFiles.map(toFrozenProductFile)
        const sourceUploadIds = orderedFiles
          .filter(({ mimeType }) => mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp')
          .map(({ uploadId }) => uploadId)
        if (sourceUploadIds.length === 0) {
          throw new ContentAssetWorkflowError('CONTENT_ASSET_REFERENCE_IMAGE_REQUIRED', 400)
        }
        const evidenceRows = await tx.knowledgeEvidence.findMany({
          where: { tenantId: context.tenantId, productFileId: { in: [...input.sourceFileIds] } },
          select: {
            id: true,
            knowledgeVersion: {
              select: {
                id: true,
                versionNumber: true,
                entry: {
                  select: {
                    productId: true,
                    status: true,
                    deletedAt: true,
                    currentVersionNumber: true,
                  },
                },
              },
            },
          },
        })
        const currentEvidenceRows = evidenceRows.filter(({ knowledgeVersion }) =>
          knowledgeVersion.entry.productId === input.productId
          && knowledgeVersion.entry.status === 'ACTIVE'
          && knowledgeVersion.entry.deletedAt === null
          && knowledgeVersion.versionNumber === knowledgeVersion.entry.currentVersionNumber)
        const knowledgeVersionIds = [...new Set(currentEvidenceRows.map(({ knowledgeVersion }) => knowledgeVersion.id))].sort()
        const evidenceIds = [...new Set(currentEvidenceRows.map(({ id }) => id))].sort()
        if (knowledgeVersionIds.length === 0) {
          throw new ContentAssetWorkflowError('CONTENT_ASSET_GROUNDED_KNOWLEDGE_REQUIRED', 400)
        }
        const result = await this.store.createOrReplay(tx, {
          jobId,
          tenantId: context.tenantId,
          actorId: context.actorId,
          requestId: context.requestId,
          correlationId: context.requestId,
          idempotencyKey: options.idempotencyKey,
          sourceUploadIds,
          generationRequest: input,
          workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
          maxAttempts: MAX_ATTEMPTS,
        })
        const generation = await tx.generationRecord.findUnique({
          where: { tenantId_backgroundJobId: {
            tenantId: context.tenantId,
            backgroundJobId: result.jobId,
          } },
          select: { id: true, requestHash: true },
        })
        if (result.replayed) {
          if (!generation || generation.requestHash !== result.inputFingerprint) {
            throw new ContentAssetWorkflowError('CONTENT_ASSET_IDEMPOTENCY_CONFLICT', 409)
          }
        } else {
          const generationRecordId = randomUUID()
          await tx.generationRecord.create({ data: {
            id: generationRecordId,
            tenantId: context.tenantId,
            backgroundJobId: result.jobId,
            purpose: 'PRODUCT_INTRODUCTION',
            status: 'PENDING',
            promptTemplateKey: `content-asset/${input.generationType.toLowerCase()}`,
            promptTemplateVersion: 'fixed-generation/1',
            requestHash: result.inputFingerprint,
            requestSnapshot: {
              schemaVersion: 'content-asset-generation-request/1',
              request: input,
              sourceFiles,
              knowledgeVersionIds,
              evidenceIds,
              truthLabel: 'UNVERIFIED',
            },
            createdById: context.actorId,
          } })
          await tx.generationInput.createMany({ data: knowledgeVersionIds.map((knowledgeVersionId, ordinal) => ({
            tenantId: context.tenantId,
            generationRecordId,
            knowledgeVersionId,
            ordinal,
          })) })
        }
        // Reserve quota (idempotent by operationKey) so the worker can commit it on success.
        await this.quota.reserve(tx, this.txContext(context), {
          entitlementKey: CONTENT_ASSET_ENTITLEMENT_KEY,
          periodKey: CONTENT_ASSET_PERIOD_KEY,
          amount: 1n,
          operationKey: jobQuotaOperationKeys(result.jobId, 0).reserve,
        })
        return result
      })
      const view = await withTenantTransaction(this.txContext(context), (tx) =>
        this.store.getView(tx, created.jobId),
      )
      return { body: toBackendJob(view), replayed: created.replayed }
    } catch (error) {
      throw mapStoreError(error)
    }
  }

  /**
   * FACTORY_TOUR / DIGITAL_HUMAN go through the dedicated content.asset.fixed-generation.v1 job
   * type instead of the brochure pipeline: same Product/ProductFile/grounded-KnowledgeVersion
   * validation and requestSnapshot freezing as PRODUCT_MANUAL/POSTER, but no reference image is
   * required and no ContentAssetWorkflowStore.createOrReplay call (that store is brochure-specific
   * and would require a ContentAssetWorkflowRun + input-image artifacts we don't have here). The
   * BackgroundJob + outbox/event rows are written directly, mirroring exactly what
   * ContentAssetWorkflowStore.createOrReplay does for CONTENT_ASSET_WORKFLOW_JOB_TYPE (same outbox
   * dedupeKey/internalPayload shape, same job.accepted event), since JobStore's job-type union is
   * outside this lane's file ownership.
   */
  private async createFixedGenerationJob(
    tx: Prisma.TransactionClient,
    context: ContentAssetWorkflowContext,
    jobId: string,
    input: ContentAssetGenerationRequest,
    options: Readonly<{ idempotencyKey: string; signal: AbortSignal }>,
  ): Promise<Readonly<{ body: ContentAssetWorkflowBackendJob; replayed: boolean }>> {
    const product = await tx.product.findFirst({
      where: { tenantId: context.tenantId, id: input.productId, status: 'ACTIVE' },
      select: { id: true },
    })
    if (!product) throw new ContentAssetWorkflowError('CONTENT_ASSET_PRODUCT_NOT_AVAILABLE', 400)
    const files = await tx.productFile.findMany({
      where: {
        tenantId: context.tenantId,
        productId: input.productId,
        id: { in: [...input.sourceFileIds] },
        status: 'PARSED',
        deletedAt: null,
      },
      select: {
        id: true, uploadId: true, objectKey: true, originalName: true,
        mimeType: true, size: true, sha256: true, kind: true,
      },
    })
    if (files.length !== input.sourceFileIds.length) {
      throw new ContentAssetWorkflowError('CONTENT_ASSET_SOURCE_FILE_NOT_AVAILABLE', 400)
    }
    const fileById = new Map(files.map((file) => [file.id, file]))
    const orderedFiles = input.sourceFileIds.map((fileId) => fileById.get(fileId)!)
    const evidenceRows = await tx.knowledgeEvidence.findMany({
      where: { tenantId: context.tenantId, productFileId: { in: [...input.sourceFileIds] } },
      select: {
        id: true,
        knowledgeVersion: {
          select: {
            id: true,
            versionNumber: true,
            entry: {
              select: {
                productId: true,
                status: true,
                deletedAt: true,
                currentVersionNumber: true,
              },
            },
          },
        },
      },
    })
    const currentEvidenceRows = evidenceRows.filter(({ knowledgeVersion }) =>
      knowledgeVersion.entry.productId === input.productId
      && knowledgeVersion.entry.status === 'ACTIVE'
      && knowledgeVersion.entry.deletedAt === null
      && knowledgeVersion.versionNumber === knowledgeVersion.entry.currentVersionNumber)
    const knowledgeVersionIds = [...new Set(currentEvidenceRows.map(({ knowledgeVersion }) => knowledgeVersion.id))].sort()
    const evidenceIds = [...new Set(currentEvidenceRows.map(({ id }) => id))].sort()
    if (knowledgeVersionIds.length === 0) {
      throw new ContentAssetWorkflowError('CONTENT_ASSET_GROUNDED_KNOWLEDGE_REQUIRED', 400)
    }

    // FACTORY_TOUR remains the committed offline fixture. DIGITAL_HUMAN freezes UNVERIFIED because
    // provider truth is recorded only after HeyGen output bytes have been downloaded, verified and
    // materialized; request-time configuration is not proof that a provider produced anything.
    const truthLabel = input.generationType === 'DIGITAL_HUMAN' ? 'UNVERIFIED' : 'OFFLINE_FIXTURE'
    const sourceFiles = orderedFiles.map(toFrozenProductFile)
    const inputFingerprint = canonicalValueHash({
      schemaVersion: 'fixed-content-asset-input/1',
      request: input,
      sourceFiles,
      knowledgeVersionIds,
    })
    const idempotencyKeyHash = createHash('sha256').update(options.idempotencyKey, 'utf8').digest('hex')
    const businessKey = `fixed-content-asset:${idempotencyKeyHash}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${
      `${context.tenantId}:${FIXED_CONTENT_ASSET_JOB_TYPE}:${idempotencyKeyHash}`
    }, ${0n}))`

    const existing = await tx.backgroundJob.findUnique({
      where: { tenantId_type_businessKey: {
        tenantId: context.tenantId,
        type: FIXED_CONTENT_ASSET_JOB_TYPE,
        businessKey,
      } },
      select: {
        id: true,
        status: true,
        progress: true,
        errorCode: true,
        result: true,
        createdAt: true,
        updatedAt: true,
        generationRecord: { select: { requestHash: true } },
      },
    })

    if (existing) {
      if (!existing.generationRecord || existing.generationRecord.requestHash !== inputFingerprint) {
        throw new ContentAssetWorkflowError('CONTENT_ASSET_IDEMPOTENCY_CONFLICT', 409)
      }
      await this.quota.reserve(tx, this.txContext(context), {
        entitlementKey: CONTENT_ASSET_ENTITLEMENT_KEY,
        periodKey: CONTENT_ASSET_PERIOD_KEY,
        amount: 1n,
        operationKey: jobQuotaOperationKeys(existing.id, 0).reserve,
      })
      return { body: toFixedGenerationBackendJob(existing), replayed: true }
    }

    const generationRecordId = randomUUID()
    const job = await tx.backgroundJob.create({ data: {
      id: jobId,
      tenantId: context.tenantId,
      type: FIXED_CONTENT_ASSET_JOB_TYPE,
      businessKey,
      status: 'ACCEPTED',
      requestedById: context.actorId,
      requestId: context.requestId,
      correlationId: context.requestId,
      input: { generationRecordId },
      maxAttempts: MAX_ATTEMPTS,
    } })
    await tx.generationRecord.create({ data: {
      id: generationRecordId,
      tenantId: context.tenantId,
      backgroundJobId: job.id,
      purpose: 'PRODUCT_INTRODUCTION',
      status: 'PENDING',
      promptTemplateKey: `content-asset/${input.generationType.toLowerCase()}`,
      promptTemplateVersion: input.generationType === 'DIGITAL_HUMAN'
        ? 'live-generation/1'
        : 'fixed-generation/1',
      requestHash: inputFingerprint,
      requestSnapshot: {
        schemaVersion: 'content-asset-generation-request/1',
        request: input,
        sourceFiles,
        knowledgeVersionIds,
        evidenceIds,
        truthLabel,
      },
      createdById: context.actorId,
    } })
    await tx.generationInput.createMany({ data: knowledgeVersionIds.map((knowledgeVersionId, ordinal) => ({
      tenantId: context.tenantId,
      generationRecordId,
      knowledgeVersionId,
      ordinal,
    })) })
    await this.outbox.enqueue(tx, {
      tenantId: context.tenantId,
      backgroundJobId: job.id,
      eventType: FIXED_CONTENT_ASSET_JOB_TYPE,
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: job.id,
      dedupeKey: `job:${job.id}:0`,
      internalPayload: {
        jobId: job.id,
        tenantId: context.tenantId,
        generation: 0,
        type: FIXED_CONTENT_ASSET_JOB_TYPE,
        schemaVersion: 1,
      },
      publicPayload: {},
    })
    await this.events.append(tx, {
      tenantId: context.tenantId,
      visibility: 'TENANT',
      name: 'job.accepted',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: job.id,
      resourceVersion: 0,
      publicPayload: { jobId: job.id, type: job.type, status: job.status },
      requestId: context.requestId,
      correlationId: context.requestId,
      actorId: context.actorId,
      occurredAt: job.createdAt,
    })
    await this.quota.reserve(tx, this.txContext(context), {
      entitlementKey: CONTENT_ASSET_ENTITLEMENT_KEY,
      periodKey: CONTENT_ASSET_PERIOD_KEY,
      amount: 1n,
      operationKey: jobQuotaOperationKeys(job.id, 0).reserve,
    })
    return { body: toFixedGenerationBackendJob(job), replayed: false }
  }

  async getJob(
    context: ContentAssetWorkflowContext,
    jobId: string,
  ): Promise<ContentAssetWorkflowBackendJob> {
    try {
      return await withTenantTransaction(this.txContext(context), async (tx) => {
        const job = await tx.backgroundJob.findFirst({
          where: { tenantId: context.tenantId, id: jobId },
          select: {
            id: true,
            type: true,
            status: true,
            progress: true,
            errorCode: true,
            result: true,
            createdAt: true,
            updatedAt: true,
          },
        })
        if (!job) throw new ContentAssetWorkflowError('CONTENT_ASSET_WORKFLOW_NOT_FOUND', 404)
        if (job.type === FIXED_CONTENT_ASSET_JOB_TYPE) return toFixedGenerationBackendJob(job)
        const view = await this.store.getView(tx, jobId)
        return toBackendJob(view)
      })
    } catch (error) {
      throw mapStoreError(error)
    }
  }

  async getArtifact(
    context: ContentAssetWorkflowContext,
    artifactId: string,
    signal: AbortSignal,
  ): Promise<ContentAssetArtifactFile> {
    let metadata
    try {
      metadata = await withTenantTransaction(this.txContext(context), (tx) =>
        this.store.getArtifact(tx, { tenantId: context.tenantId, artifactId }),
      )
    } catch (error) {
      throw mapStoreError(error)
    }
    const response = await this.s3.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: metadata.objectKey }),
      { abortSignal: signal },
    )
    const body = response.Body as { transformToByteArray(): Promise<Uint8Array> } | undefined
    if (!body) throw new ContentAssetWorkflowError('CONTENT_ASSET_ARTIFACT_NOT_FOUND', 404)
    const bytes = await body.transformToByteArray()
    const digest = createHash('sha256').update(bytes).digest('hex')
    if (digest !== metadata.sha256 || BigInt(bytes.byteLength) !== BigInt(metadata.byteSize)) {
      throw new ContentAssetWorkflowError('CONTENT_ASSET_ARTIFACT_INTEGRITY_FAILED', 409)
    }
    return {
      artifactId: metadata.artifactId,
      kind: metadata.kind,
      filename: metadata.filename,
      mimeType: metadata.mimeType,
      bytes,
    }
  }

  private txContext(context: ContentAssetWorkflowContext): {
    tenantId: string
    actorId: string
    requestId: string
  } {
    return { tenantId: context.tenantId, actorId: context.actorId, requestId: context.requestId }
  }
}

function toFrozenProductFile(file: Readonly<{
  id: string
  uploadId: string
  objectKey: string
  originalName: string
  mimeType: string
  size: bigint
  sha256: string
  kind: string
}>): Readonly<{
  id: string
  uploadId: string
  objectKey: string
  originalName: string
  mimeType: string
  size: string
  sha256: string
  kind: string
}> {
  return {
    id: file.id,
    uploadId: file.uploadId,
    objectKey: file.objectKey,
    originalName: file.originalName,
    mimeType: file.mimeType,
    size: String(file.size),
    sha256: file.sha256,
    kind: file.kind,
  }
}

function toBackendJob(view: ContentAssetWorkflowInternalJobView): ContentAssetWorkflowBackendJob {
  return {
    jobId: view.jobId,
    status: view.status,
    progress: view.progress,
    errorCode: view.errorCode,
    contentAssetId: view.result?.contentAssetId ?? null,
    checkpoints: view.checkpoints.map((checkpoint) => ({
      step: checkpoint.step,
      status: checkpoint.status,
    })),
    artifacts: view.artifacts.map((artifact) => ({
      artifactId: artifact.artifactId,
      kind: artifact.kind,
      locale: artifact.locale,
      filename: artifact.filename,
      mimeType: artifact.mimeType,
      byteSize: artifact.byteSize,
    })),
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  }
}

/**
 * FIXED_CONTENT_ASSET_JOB_TYPE jobs have no ContentAssetWorkflowCheckpoint/Artifact rows (those are
 * brochure-pipeline-only), so the backend job view is built straight from the BackgroundJob row;
 * contentAssetId only appears once the worker has materialized the ContentAsset on success.
 */
function toFixedGenerationBackendJob(job: Readonly<{
  id: string
  status: string
  progress: number
  errorCode: string | null
  result: unknown
  createdAt: Date
  updatedAt: Date
}>): ContentAssetWorkflowBackendJob {
  const parsedResult = fixedContentAssetJobResultSchema.safeParse(job.result)
  return {
    jobId: job.id,
    status: job.status as ContentAssetWorkflowBackendJob['status'],
    progress: job.progress,
    errorCode: job.errorCode,
    contentAssetId: (parsedResult.success ? parsedResult.data.contentAssetId : undefined) ?? null,
    checkpoints: [],
    artifacts: [],
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  }
}

const NOT_FOUND_CODES = new Set(['CONTENT_ASSET_WORKFLOW_NOT_FOUND', 'CONTENT_ASSET_ARTIFACT_NOT_FOUND'])
const CONFLICT_CODES = new Set([
  'CONTENT_ASSET_IDEMPOTENCY_CONFLICT',
  'CONTENT_ASSET_ARTIFACT_CONFLICT',
  'CONTENT_ASSET_CHECKPOINT_CONFLICT',
])

function mapStoreError(error: unknown): unknown {
  if (error instanceof ContentAssetWorkflowError) return error
  if (error instanceof ContentAssetWorkflowStoreError) {
    if (NOT_FOUND_CODES.has(error.code)) return new ContentAssetWorkflowError(error.code, 404)
    if (CONFLICT_CODES.has(error.code)) return new ContentAssetWorkflowError(error.code, 409)
    if (error.code === 'CONTENT_ASSET_INPUT_INVALID') return new ContentAssetWorkflowError(error.code, 400)
    return new ContentAssetWorkflowError(error.code, 422)
  }
  if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
    return new ContentAssetWorkflowError('CONTENT_ASSET_WORKFLOW_NOT_FOUND', 404)
  }
  return error
}
