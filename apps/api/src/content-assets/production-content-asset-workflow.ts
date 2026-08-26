import { randomUUID } from 'node:crypto'
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { NodeConfig } from '@aivoya/config'
import { CONTENT_ASSET_WORKFLOW_VERSION } from '@aivoya/contracts'
import {
  ContentAssetWorkflowStore,
  ContentAssetWorkflowStoreError,
  EventStore,
  OutboxStore,
  QuotaService,
  jobQuotaOperationKeys,
  withTenantTransaction,
} from '@aivoya/database'
import {
  ContentAssetWorkflowError,
  type ContentAssetArtifactFile,
  type ContentAssetWorkflowBackendJob,
  type ContentAssetWorkflowContext,
  type ContentAssetWorkflowPort,
} from './content-asset-workflow.port.js'
import type {
  ContentAssetWorkflowRequest,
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
  private readonly quota: QuotaService
  private readonly s3: S3Client
  private readonly bucket: string

  constructor(config: NodeConfig) {
    const reliable = config.reliability
    this.store = new ContentAssetWorkflowStore(
      new OutboxStore({
        batchSize: reliable.outboxBatchSize,
        leaseMs: reliable.outboxLeaseMs,
        maxAttempts: reliable.outboxMaxAttempts,
        maxAgeMs: reliable.outboxMaxAgeHours * 60 * 60 * 1_000,
        maxDelayMs: reliable.outboxMaxDelayMs,
      }),
      new EventStore(),
    )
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
    input: ContentAssetWorkflowRequest,
    options: Readonly<{ idempotencyKey: string; signal: AbortSignal }>,
  ): Promise<Readonly<{ body: ContentAssetWorkflowBackendJob; replayed: boolean }>> {
    const jobId = randomUUID()
    try {
      const created = await withTenantTransaction(this.txContext(context), async (tx) => {
        const result = await this.store.createOrReplay(tx, {
          jobId,
          tenantId: context.tenantId,
          actorId: context.actorId,
          requestId: context.requestId,
          correlationId: context.requestId,
          idempotencyKey: options.idempotencyKey,
          sourceUploadIds: input.sourceUploadIds,
          workflowVersion: CONTENT_ASSET_WORKFLOW_VERSION,
          maxAttempts: MAX_ATTEMPTS,
        })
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

  async getJob(
    context: ContentAssetWorkflowContext,
    jobId: string,
  ): Promise<ContentAssetWorkflowBackendJob> {
    try {
      const view = await withTenantTransaction(this.txContext(context), (tx) =>
        this.store.getView(tx, jobId),
      )
      return toBackendJob(view)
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

function toBackendJob(view: ContentAssetWorkflowInternalJobView): ContentAssetWorkflowBackendJob {
  return {
    jobId: view.jobId,
    status: view.status,
    progress: view.progress,
    errorCode: view.errorCode,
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
