import { createHash, randomUUID } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { NodeConfig } from '@aivoya/config'
import {
  CONTENT_ASSET_WORKFLOW_VERSION,
  CONTENT_ASSET_WORKFLOW_JOB_TYPE,
  FACTORY_TOUR_AIVO_PROFILE_VERSION,
  FIXED_CONTENT_ASSET_JOB_TYPE,
  contentAssetGenerationRequestSchema,
  contentAssetWorkflowJobResultSchema,
  fixedContentAssetJobResultSchema,
} from '@aivoya/contracts'
import {
  canonicalValueHash,
  ContentAssetWorkflowStore,
  ContentAssetWorkflowStoreError,
  EventStore,
  JobStore,
  OutboxStore,
  QuotaService,
  TEST_JOB_ENTITLEMENT_KEY,
  contentGenerationPeriodKey,
  jobQuotaOperationKeys,
  withTenantTransaction,
  type Prisma,
} from '@aivoya/database'
import {
  isProductEvidenceAssetContentType,
  normalizeProductEvidenceAssetContentType,
  productEvidenceAssetObjectKey,
} from '@aivoya/provider-sdk'
import {
  ContentAssetWorkflowError,
  type ContentAssetArtifactFile,
  type ContentAssetLocale,
  type ContentAssetPosterFile,
  type ContentAssetWorkflowBackendJob,
  type ContentAssetWorkflowContext,
  type ContentAssetWorkflowPort,
} from './content-asset-workflow.port.js'
import type {
  ContentAssetGenerationRequest,
  ContentAssetWorkflowInternalJobView,
} from '@aivoya/contracts'

const MAX_ATTEMPTS = 3
// Published plans grant the AI-task entitlement in monthly buckets. Older development tenants may
// still have only the legacy development-period bucket; reservation routing below keeps that
// compatibility without letting an exhausted monthly bucket fall through.
const CONTENT_ASSET_ENTITLEMENT_KEY = TEST_JOB_ENTITLEMENT_KEY
const CONTENT_ASSET_PERIOD_KEY = 'development'
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const assetSha256Pattern = /^[a-f0-9]{64}$/u
const MAX_REFERENCE_IMAGES = 8
const MAX_REFERENCE_IMAGE_BYTES = 15 * 1024 * 1024

/**
 * Production ContentAssetWorkflowPort: createJob persists the run + enqueues the workflow job
 * through the transactional outbox (the worker's OutboxDispatcher forwards it to BullMQ), getJob
 * reads the persisted view, getArtifact streams bytes from object storage. Replaces the
 * Unavailable/InMemory stubs so the end-to-end upload→PDF pipeline can run.
 */
export class ProductionContentAssetWorkflow implements ContentAssetWorkflowPort {
  private readonly config: NodeConfig
  private readonly store: ContentAssetWorkflowStore
  // Retained directly (not only inside `store`) so the FACTORY_TOUR/DIGITAL_HUMAN branch can create
  // its BackgroundJob + outbox/event rows without routing through the brochure-pipeline-specific
  // ContentAssetWorkflowStore.createOrReplay (which requires a ContentAssetWorkflowRun row).
  private readonly outbox: OutboxStore
  private readonly events: EventStore
  // BackgroundJob.status writes that are common to every job type (regardless of which pipeline
  // owns the rest of the row) live in JobStore, not in the brochure-pipeline-specific
  // ContentAssetWorkflowStore or the ad-hoc FACTORY_TOUR/DIGITAL_HUMAN creation above — cancel()
  // is one of those, so it is called through this JobStore instance for both branches.
  private readonly jobs: JobStore
  private readonly quota: QuotaService
  private readonly s3: S3Client
  private readonly bucket: string
  private readonly digitalHumanAvailability: NodeConfig['digitalHumanAvailability'] | undefined

  constructor(config: NodeConfig) {
    this.config = config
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
    this.jobs = new JobStore(this.outbox, this.events)
    this.quota = new QuotaService()
    this.digitalHumanAvailability = config.digitalHumanAvailability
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
    if (input.generationType === 'DIGITAL_HUMAN'
      && this.digitalHumanAvailability
      && !this.digitalHumanAvailability.ready) {
      throw new ContentAssetWorkflowError(this.digitalHumanAvailability.errorCode, 400)
    }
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
        if (isAutomaticSourceSelection(input)) {
          const replayJobId = await findAutomaticWorkflowReplay(
            tx,
            context.tenantId,
            options.idempotencyKey,
            input,
          )
          if (replayJobId) {
            await this.reserveQuota(tx, context, replayJobId)
            return { jobId: replayJobId, replayed: true }
          }
        }
        const product = await tx.product.findFirst({
          where: { tenantId: context.tenantId, id: input.productId, status: 'ACTIVE' },
          select: { id: true },
        })
        if (!product) throw new ContentAssetWorkflowError('CONTENT_ASSET_PRODUCT_NOT_AVAILABLE', 400)
        const requestedSourceFileIds = input.sourceFileIds ?? []
        const automatic = requestedSourceFileIds.length === 0
        const files = await tx.productFile.findMany({
          where: {
            tenantId: context.tenantId,
            productId: input.productId,
            ...(automatic ? {} : { id: { in: [...requestedSourceFileIds] } }),
            status: 'PARSED',
            deletedAt: null,
          },
          ...(automatic ? { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] } : {}),
          select: {
            id: true, uploadId: true, objectKey: true, originalName: true,
            mimeType: true, size: true, sha256: true, kind: true,
          },
        })
        if (files.length === 0 || (!automatic && files.length !== requestedSourceFileIds.length)) {
          throw new ContentAssetWorkflowError('CONTENT_ASSET_SOURCE_FILE_NOT_AVAILABLE', 400)
        }
        const sourceFileIds = automatic ? files.map(({ id }) => id) : requestedSourceFileIds
        const fileById = new Map(files.map((file) => [file.id, file]))
        const orderedFiles = sourceFileIds.map((fileId) => fileById.get(fileId)!)
        const sourceFiles = orderedFiles.map(toFrozenProductFile)
        const sourceUploadIds = orderedFiles
          .filter(({ mimeType }) => mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp')
          .map(({ uploadId }) => uploadId)
        const evidenceAssets = sourceUploadIds.length === 0
          ? await this.resolveEvidenceAssets(tx, context.tenantId, input.productId, sourceFileIds, options.signal)
          : []
        const evidenceAssetSha256s = evidenceAssets.map(({ assetSha256 }) => assetSha256)
        const evidenceRows = await tx.knowledgeEvidence.findMany({
          where: { tenantId: context.tenantId, productFileId: { in: sourceFileIds } },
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
        const hasReferenceImage = sourceUploadIds.length > 0 || evidenceAssetSha256s.length > 0
        if (!hasReferenceImage && input.generationType !== 'PRODUCT_MANUAL') {
          throw new ContentAssetWorkflowError('CONTENT_ASSET_REFERENCE_IMAGE_REQUIRED', 400)
        }
        const inputMode = hasReferenceImage ? 'VISUAL_REFERENCE' as const : 'TEXT_GROUNDED' as const
        const resolvedInput = {
          ...input,
          sourceFileIds,
          inputMode,
          ...(evidenceAssetSha256s.length === 0 ? {} : { evidenceAssetSha256s }),
        }
        const result = await this.store.createOrReplay(tx, {
          jobId,
          tenantId: context.tenantId,
          actorId: context.actorId,
          requestId: context.requestId,
          correlationId: context.requestId,
          idempotencyKey: options.idempotencyKey,
          inputMode,
          sourceUploadIds,
          evidenceAssets,
          generationRequest: resolvedInput,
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
            promptTemplateVersion: inputMode === 'TEXT_GROUNDED' ? 'text-grounded/1' : 'visual-reference/1',
            requestHash: result.inputFingerprint,
            requestSnapshot: {
              schemaVersion: 'content-asset-generation-request/1',
              sourceSelection: automatic ? 'AUTO_ALL_PARSED' : 'EXPLICIT',
              resolvedSourceCount: sourceFileIds.length,
              inputMode,
              request: resolvedInput,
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
        await this.reserveQuota(tx, context, result.jobId)
        return result
      })
      try {
        const view = await withTenantTransaction(this.txContext(context), (tx) =>
          this.store.getView(tx, created.jobId),
        )
        return { body: toBackendJob(view), replayed: created.replayed }
      } catch {
        // The transaction above already committed the job, outbox and quota reservation.
        // A failed readback is an uncertain response, never a rejected submission.
        throw new ContentAssetWorkflowError('CONTENT_ASSET_SUBMISSION_READBACK_UNAVAILABLE', 503)
      }
    } catch (error) {
      throw mapStoreError(error)
    }
  }

  private async resolveEvidenceAssets(
    tx: Prisma.TransactionClient,
    tenantId: string,
    productId: string,
    sourceFileIds: readonly string[],
    signal: AbortSignal,
  ) {
    const rows = await tx.parseJob.findMany({
      where: {
        tenantId,
        productId,
        productFileId: { in: [...sourceFileIds] },
        backgroundJob: { status: 'SUCCEEDED' },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, productFileId: true, resultSnapshot: true },
    })
    const latestByFile = new Map<string, typeof rows[number]>()
    for (const row of rows) if (!latestByFile.has(row.productFileId)) latestByFile.set(row.productFileId, row)

    const references: Array<{ parseJobId: string; assetSha256: string }> = []
    const seen = new Set<string>()
    for (const sourceFileId of sourceFileIds) {
      const row = latestByFile.get(sourceFileId)
      if (!row) continue
      for (const assetSha256 of assetSha256sFromSnapshot(row.resultSnapshot)) {
        if (seen.has(assetSha256)) continue
        seen.add(assetSha256)
        references.push({ parseJobId: row.id, assetSha256 })
        if (references.length === MAX_REFERENCE_IMAGES) break
      }
      if (references.length === MAX_REFERENCE_IMAGES) break
    }

    const available = []
    for (const reference of references) {
      signal.throwIfAborted()
      const objectKey = productEvidenceAssetObjectKey(tenantId, reference.parseJobId, reference.assetSha256)
      try {
        const head = await this.s3.send(
          new HeadObjectCommand({ Bucket: this.bucket, Key: objectKey }),
          { abortSignal: signal },
        )
        if (!isProductEvidenceAssetContentType(head.ContentType)
          || head.ContentLength === undefined
          || head.ContentLength < 1
          || head.ContentLength > MAX_REFERENCE_IMAGE_BYTES) continue
        available.push({
          ...reference,
          mimeType: normalizeProductEvidenceAssetContentType(head.ContentType),
          byteSize: BigInt(head.ContentLength),
          objectKey,
        })
      } catch (error) {
        signal.throwIfAborted()
        if (!isObjectNotFound(error)) throw error
      }
    }
    return available
  }

  /**
   * FACTORY_TOUR / DIGITAL_HUMAN go through the dedicated content.asset.fixed-generation.v1 job
   * type instead of the brochure pipeline: same Product/ProductFile/grounded-KnowledgeVersion
   * validation and requestSnapshot freezing as PRODUCT_MANUAL/POSTER. FACTORY_TOUR resolves exactly
   * two supported images for Aivo while DIGITAL_HUMAN keeps its image-optional HeyGen path. Neither
   * uses ContentAssetWorkflowStore.createOrReplay (that store is brochure-specific and requires a
   * ContentAssetWorkflowRun plus brochure checkpoints). The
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
        generationRecord: { select: { requestHash: true, requestSnapshot: true } },
      },
    })
    if (existing && isAutomaticSourceSelection(input)) {
      if (!automaticRequestMatchesSnapshot(input, existing.generationRecord?.requestSnapshot)) {
        throw new ContentAssetWorkflowError('CONTENT_ASSET_IDEMPOTENCY_CONFLICT', 409)
      }
      await this.reserveQuota(tx, context, existing.id)
      return { body: toFixedGenerationBackendJob(existing), replayed: true }
    }

    const product = await tx.product.findFirst({
      where: { tenantId: context.tenantId, id: input.productId, status: 'ACTIVE' },
      select: { id: true },
    })
    if (!product) throw new ContentAssetWorkflowError('CONTENT_ASSET_PRODUCT_NOT_AVAILABLE', 400)
    const requestedSourceFileIds = input.sourceFileIds ?? []
    const automatic = requestedSourceFileIds.length === 0
    const files = await tx.productFile.findMany({
      where: {
        tenantId: context.tenantId,
        productId: input.productId,
        ...(automatic ? {} : { id: { in: [...requestedSourceFileIds] } }),
        status: 'PARSED',
        deletedAt: null,
      },
      ...(automatic ? { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] } : {}),
      select: {
        id: true, uploadId: true, objectKey: true, originalName: true,
        mimeType: true, size: true, sha256: true, kind: true,
      },
    })
    if (files.length === 0 || (!automatic && files.length !== requestedSourceFileIds.length)) {
      throw new ContentAssetWorkflowError('CONTENT_ASSET_SOURCE_FILE_NOT_AVAILABLE', 400)
    }
    if (automatic && input.generationType === 'DIGITAL_HUMAN' && files.length > 128) {
      throw new ContentAssetWorkflowError('CONTENT_ASSET_SOURCE_FILE_NOT_AVAILABLE', 400)
    }
    const automaticallyEligibleFiles = automatic && input.generationType === 'FACTORY_TOUR'
      ? files.filter(({ mimeType }) => isAivoInputImage(mimeType)).slice(0, 2)
      : files
    const sourceFileIds = automatic ? automaticallyEligibleFiles.map(({ id }) => id) : requestedSourceFileIds
    const fileById = new Map(files.map((file) => [file.id, file]))
    const orderedFiles = sourceFileIds.map((fileId) => fileById.get(fileId)!)
    const resolvedInput = { ...input, sourceFileIds }
    if (input.generationType === 'FACTORY_TOUR'
      && (orderedFiles.length !== 2 || orderedFiles.some(({ mimeType }) => !isAivoInputImage(mimeType)))) {
      throw new ContentAssetWorkflowError('FACTORY_TOUR_IMAGES_REQUIRED', 400)
    }
    if (input.generationType === 'FACTORY_TOUR') {
      assertFactoryTourProviderConfigured(this.config)
    }
    const evidenceRows = await tx.knowledgeEvidence.findMany({
      where: { tenantId: context.tenantId, productFileId: { in: sourceFileIds } },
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

    const truthLabel = input.generationType === 'FACTORY_TOUR' ? 'PROVIDER_GENERATED' : 'UNVERIFIED'
    const sourceFiles = orderedFiles.map(toFrozenProductFile)
    const inputFingerprint = input.generationType === 'FACTORY_TOUR'
      ? canonicalValueHash({
          schemaVersion: 'fixed-content-asset-input/2',
          request: resolvedInput,
          sourceFiles,
          knowledgeVersionIds,
          truthLabel,
          executionProfile: FACTORY_TOUR_AIVO_PROFILE_VERSION,
        })
      : canonicalValueHash({
          schemaVersion: 'fixed-content-asset-input/1',
          request: resolvedInput,
          sourceFiles,
          knowledgeVersionIds,
          truthLabel,
        })
    if (existing) {
      if (!existing.generationRecord || existing.generationRecord.requestHash !== inputFingerprint) {
        throw new ContentAssetWorkflowError('CONTENT_ASSET_IDEMPOTENCY_CONFLICT', 409)
      }
      await this.reserveQuota(tx, context, existing.id)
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
      promptTemplateVersion: input.generationType === 'FACTORY_TOUR'
        ? FACTORY_TOUR_AIVO_PROFILE_VERSION
        : 'live-generation/1',
      requestHash: inputFingerprint,
      requestSnapshot: {
        schemaVersion: 'content-asset-generation-request/1',
        sourceSelection: automatic ? 'AUTO_ALL_PARSED' : 'EXPLICIT',
        resolvedSourceCount: sourceFileIds.length,
        request: resolvedInput,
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
    await this.reserveQuota(tx, context, job.id)
    return { body: toFixedGenerationBackendJob(job), replayed: false }
  }

  private reserveQuota(
    tx: Prisma.TransactionClient,
    context: ContentAssetWorkflowContext,
    backgroundJobId: string,
  ) {
    return this.quota.reserveFromCandidates(tx, this.txContext(context), {
      candidates: [
        { entitlementKey: CONTENT_ASSET_ENTITLEMENT_KEY, periodKey: contentGenerationPeriodKey() },
        { entitlementKey: CONTENT_ASSET_ENTITLEMENT_KEY, periodKey: CONTENT_ASSET_PERIOD_KEY },
      ],
      amount: 1n,
      operationKey: jobQuotaOperationKeys(backgroundJobId, 0).reserve,
    })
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

  /**
   * Cancellation is a BackgroundJob.status write shared by every job type (see the `jobs` field
   * comment above), so both branches below flip the row through JobStore.cancel — an atomic,
   * idempotent `updateMany` fence — and then re-read through whichever store owns that job type's
   * richer view, exactly mirroring getJob's own branch/error handling.
   */
  /**
   * 把被取消任务里"半开"的 checkpoint 收进终态。
   *
   * 取消只改 background_job 的状态，worker 那边靠 runningFence 失配自行退出，checkpoint 就
   * 永远停在它当时的样子——最常见的是 EVIDENCE 卡在 RUNNING。而 RUNNING/WAITING_PROVIDER 的
   * checkpoint 一直持有那次付费请求的 requestKeyHash，于是**同一批输入的后续任何任务**都会撞上
   * 它，被 startCheckpoint 判成"被弃用任务持有的在飞请求"直接 DEAD
   * （CONTENT_ASSET_PROVIDER_RECOVERY_REQUIRED），而它给出的出路是"重试那个任务来安全地解决它"
   * ——可那个任务已经被取消，永远不会被重试，于是死锁。
   * 真机实测：用户取消一次生成之后，那批图再也生成不出任何东西（取消 09:03，之后三次生成
   * 09:03/09:05/09:05 全部 DEAD 在同一个错误码上）。
   *
   * 这个死锁在付费请求指纹还混着 per-run artifactId 的时候撞不上（两次算不出同一个 key），
   * 是跨任务复用生效之后才暴露出来的——见 docs/handoff/2026-09-21-cross-job-paid-reuse.md。
   *
   * 取消是用户主动、有序的操作而不是进程崩溃，所以这里有条件给它一个明确的终态：收进 FAILED，
   * 后续任务撞上它时就会走 store 里那条"终态失败 → 写让位哨兵、自己提交"的分支。
   * 只动 RUNNING 与 WAITING_PROVIDER：PENDING 没开工也不持有 key（而且触发器只允许它转 RUNNING），
   * SUBMISSION_UNKNOWN 按触发器规定必须先转 WAITING_PROVIDER 做供应商侧恢复，不能在这里跳过。
   */
  private async abandonCancelledCheckpoints(
    tx: Prisma.TransactionClient,
    tenantId: string,
    jobId: string,
  ): Promise<void> {
    const run = await tx.contentAssetWorkflowRun.findFirst({
      where: { tenantId, backgroundJobId: jobId },
      select: { id: true },
    })
    if (!run) return
    await tx.contentAssetWorkflowCheckpoint.updateMany({
      where: { tenantId, workflowRunId: run.id, status: { in: ['RUNNING', 'WAITING_PROVIDER'] } },
      data: {
        status: 'FAILED',
        failureCode: 'CONTENT_ASSET_CANCELLED_BY_USER',
        finishedAt: new Date(),
        resourceVersion: { increment: 1 },
      },
    })
  }

  async cancelJob(
    context: ContentAssetWorkflowContext,
    jobId: string,
  ): Promise<ContentAssetWorkflowBackendJob> {
    try {
      return await withTenantTransaction(this.txContext(context), async (tx) => {
        const job = await tx.backgroundJob.findFirst({
          where: { tenantId: context.tenantId, id: jobId },
          select: { id: true, type: true, generation: true },
        })
        if (!job) throw new ContentAssetWorkflowError('CONTENT_ASSET_WORKFLOW_NOT_FOUND', 404)
        const { transitioned } = await this.jobs.cancel(tx, { tenantId: context.tenantId, jobId })
        // 额度在任务受理时就预留了（见 reserveQuota），此前只有成功 commit、失败 release 两条
        // 出路；取消走的是「状态被外部改掉、worker 的 runningFence 全部失配」这条路，fail() 在
        // transitioned.count === 0 处就返回了，永远到不了它里面那句 release——于是用户每取消
        // 一次，额度就永久少一格，且不会自行恢复（真机实测：CANCELLED 的任务在 usage_ledger
        // 里只有 RESERVE、没有 RELEASE，quota_buckets.reserved_value 一直挂着）。
        // 只在本次真的完成了状态转换时释放：那等价于「worker 尚未结算这笔预留」，所以既不会
        // 重复释放，也不会把一笔已 commit 的用量退回去。
        if (transitioned) {
          const keys = jobQuotaOperationKeys(jobId, job.generation)
          await this.quota.release(tx, this.txContext(context), {
            operationKey: keys.release,
            reserveOperationKey: keys.reserve,
          })
          await this.abandonCancelledCheckpoints(tx, context.tenantId, jobId)
        }
        if (job.type === FIXED_CONTENT_ASSET_JOB_TYPE) {
          const fixed = await tx.backgroundJob.findFirst({
            where: { tenantId: context.tenantId, id: jobId },
            select: {
              id: true,
              status: true,
              progress: true,
              errorCode: true,
              result: true,
              createdAt: true,
              updatedAt: true,
            },
          })
          if (!fixed) throw new ContentAssetWorkflowError('CONTENT_ASSET_WORKFLOW_NOT_FOUND', 404)
          return toFixedGenerationBackendJob(fixed)
        }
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

  async getPoster(
    context: ContentAssetWorkflowContext,
    jobId: string,
    locale: ContentAssetLocale,
    signal: AbortSignal,
  ): Promise<ContentAssetPosterFile> {
    let metadata
    try {
      metadata = await withTenantTransaction(this.txContext(context), async (tx) => {
        const job = await tx.backgroundJob.findFirst({
          where: {
            tenantId: context.tenantId,
            id: jobId,
            type: CONTENT_ASSET_WORKFLOW_JOB_TYPE,
          },
          select: { result: true },
        })
        const parsed = contentAssetWorkflowJobResultSchema.safeParse(job?.result)
        const poster = parsed.success
          ? parsed.data.posterArtifacts?.find((candidate) => candidate.locale === locale)
          : undefined
        if (!poster) throw new ContentAssetWorkflowError('CONTENT_ASSET_POSTER_NOT_FOUND', 404)
        return poster
      })
    } catch (error) {
      throw mapStoreError(error)
    }

    let response
    try {
      response = await this.s3.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: metadata.objectKey }),
        { abortSignal: signal },
      )
    } catch (error) {
      signal.throwIfAborted()
      if (isObjectNotFound(error)) {
        throw new ContentAssetWorkflowError('CONTENT_ASSET_POSTER_NOT_FOUND', 404)
      }
      throw error
    }
    const source = await toNodeReadable(response.Body)
    if (!source) throw new ContentAssetWorkflowError('CONTENT_ASSET_POSTER_NOT_FOUND', 404)
    return {
      locale: metadata.locale,
      filename: metadata.filename,
      byteSize: metadata.byteSize,
      mimeType: 'image/png',
      stream: verifiedPosterStream(source, metadata.sha256, metadata.byteSize),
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

function isAutomaticSourceSelection(input: ContentAssetGenerationRequest): boolean {
  return (input.sourceFileIds?.length ?? 0) === 0
}

async function findAutomaticWorkflowReplay(
  tx: Prisma.TransactionClient,
  tenantId: string,
  idempotencyKey: string,
  input: ContentAssetGenerationRequest,
): Promise<string | null> {
  const idempotencyKeyHash = createHash('sha256').update(idempotencyKey, 'utf8').digest('hex')
  const existing = await tx.contentAssetWorkflowRun.findUnique({
    where: { tenantId_idempotencyKeyHash: { tenantId, idempotencyKeyHash } },
    select: { backgroundJobId: true, inputFingerprint: true },
  })
  if (!existing) return null
  const generation = await tx.generationRecord.findUnique({
    where: { tenantId_backgroundJobId: { tenantId, backgroundJobId: existing.backgroundJobId } },
    select: { requestHash: true, requestSnapshot: true },
  })
  if (!generation
    || generation.requestHash !== existing.inputFingerprint
    || !automaticRequestMatchesSnapshot(input, generation.requestSnapshot)) {
    throw new ContentAssetWorkflowError('CONTENT_ASSET_IDEMPOTENCY_CONFLICT', 409)
  }
  return existing.backgroundJobId
}

function automaticRequestMatchesSnapshot(
  input: ContentAssetGenerationRequest,
  value: unknown,
): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const snapshot = value as Record<string, unknown>
  if (snapshot.sourceSelection !== 'AUTO_ALL_PARSED'
    || !Number.isInteger(snapshot.resolvedSourceCount)
    || !Array.isArray(snapshot.sourceFiles)
    || !snapshot.request || typeof snapshot.request !== 'object' || Array.isArray(snapshot.request)) {
    return false
  }
  const request = snapshot.request as Record<string, unknown>
  const sourceFileIds = request.sourceFileIds
  if (!Array.isArray(sourceFileIds)
    || sourceFileIds.length === 0
    || sourceFileIds.length !== snapshot.resolvedSourceCount
    || sourceFileIds.length !== snapshot.sourceFiles.length
    || sourceFileIds.some((id) => typeof id !== 'string' || !uuidPattern.test(id))
    || snapshot.sourceFiles.some((source, index) => {
      if (!source || typeof source !== 'object' || Array.isArray(source)) return true
      return (source as Record<string, unknown>).id !== sourceFileIds[index]
    })) {
    return false
  }
  const storedIntent = { ...request }
  const storedInputMode = storedIntent.inputMode
  if (storedInputMode !== undefined
    && ((storedInputMode !== 'VISUAL_REFERENCE' && storedInputMode !== 'TEXT_GROUNDED')
      || snapshot.inputMode !== storedInputMode)) {
    return false
  }
  delete storedIntent.sourceFileIds
  delete storedIntent.evidenceAssetSha256s
  delete storedIntent.inputMode
  const parsedStoredIntent = contentAssetGenerationRequestSchema.safeParse(storedIntent)
  if (!parsedStoredIntent.success) return false
  const currentIntent = {
    productId: input.productId,
    generationType: input.generationType,
    ...(input.parameters ? { parameters: input.parameters } : {}),
  }
  return canonicalValueHash(parsedStoredIntent.data) === canonicalValueHash(currentIntent)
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
    posterArtifacts: (view.result?.posterArtifacts ?? []).map(({ locale, filename, byteSize }) => ({
      locale,
      filename,
      byteSize,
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
    posterArtifacts: [],
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  }
}

function isAivoInputImage(mimeType: string): boolean {
  return mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp'
}

function assertFactoryTourProviderConfigured(config: NodeConfig): void {
  const aivo = config.aivoMedia
  const publicStorageEndpoint = config.storage.publicEndpoint
  const baseUrl = aivo?.baseUrl
  const serviceToken = aivo?.serviceToken
  const allowLoopbackHttp = config.nodeEnv !== 'production' && config.appEnv !== 'production'
  const hasSafePublicStorageEndpoint = typeof publicStorageEndpoint === 'string'
    && isHttpsUrl(publicStorageEndpoint)
  const configured = aivo?.provider === 'live'
    && typeof baseUrl === 'string'
    && (isHttpsUrl(baseUrl) || (allowLoopbackHttp && isLoopbackHttpUrl(baseUrl)))
    && typeof serviceToken === 'string'
    && !isPlaceholderSecret(serviceToken)
    && aivo.publicInputHosts.length > 0
    && aivo.publicOutputHosts.length > 0
    && hasSafePublicStorageEndpoint
  if (!configured) {
    throw new ContentAssetWorkflowError('FACTORY_TOUR_PROVIDER_NOT_CONFIGURED', 503)
  }
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

function isLoopbackHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:'
      && (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]')
  } catch {
    return false
  }
}

function isPlaceholderSecret(value: string): boolean {
  return /^(?:replace-with|your[-_ ]|change[-_ ]me|placeholder)/iu.test(value.trim())
}

function assetSha256sFromSnapshot(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const blocks = (value as { blocks?: unknown }).blocks
  if (!Array.isArray(blocks)) return []
  const hashes: string[] = []
  for (const candidate of blocks) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue
    const block = candidate as { category?: unknown; method?: unknown }
    if (block.category !== 'ASSET_REFERENCE' || typeof block.method !== 'string') continue
    const match = /(?:^|;)assetSha256=([a-f0-9]{64})(?:;|$)/u.exec(block.method)
    if (match?.[1] && assetSha256Pattern.test(match[1])) hashes.push(match[1])
  }
  return hashes
}

function isObjectNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } }
  return candidate.name === 'NoSuchKey'
    || candidate.name === 'NotFound'
    || candidate.$metadata?.httpStatusCode === 404
}

async function toNodeReadable(body: unknown): Promise<Readable | null> {
  if (body instanceof Readable) return body
  if (!body || typeof body !== 'object' || !(('transformToByteArray') in body)) return null
  const transformToByteArray = (body as {
    transformToByteArray?: () => Promise<Uint8Array>
  }).transformToByteArray
  if (!transformToByteArray) return null
  return Readable.from([Buffer.from(await transformToByteArray.call(body))])
}

function verifiedPosterStream(source: Readable, expectedSha256: string, expectedByteSize: string): Readable {
  const hash = createHash('sha256')
  let byteSize = 0n
  const verifier = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      hash.update(bytes)
      byteSize += BigInt(bytes.byteLength)
      callback(null, bytes)
    },
    flush(callback) {
      if (hash.digest('hex') !== expectedSha256 || byteSize !== BigInt(expectedByteSize)) {
        callback(new ContentAssetWorkflowError('CONTENT_ASSET_POSTER_INTEGRITY_FAILED', 409))
        return
      }
      callback()
    },
  })
  return source.pipe(verifier)
}

const NOT_FOUND_CODES = new Set([
  'CONTENT_ASSET_WORKFLOW_NOT_FOUND',
  'CONTENT_ASSET_ARTIFACT_NOT_FOUND',
  'CONTENT_ASSET_POSTER_NOT_FOUND',
])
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
