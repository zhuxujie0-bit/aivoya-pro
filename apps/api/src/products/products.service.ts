import { createHash, randomUUID } from 'node:crypto'

import { Inject, Injectable } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { z } from 'zod'
import {
  productFilePageSchema,
  productFileViewSchema,
  productParseJobListItemSchema,
  PRODUCT_PREPARE_EVIDENCE_JOB_TYPE,
  productPageSchema,
  productViewSchema,
  type ProductFileView,
  type ProductEvidenceProfile,
  type ProductView,
} from '@aivoya/contracts'
import {
  AuditService,
  type CommandResponse,
  IdempotentCommandService,
  jobQuotaOperationKeys,
  PRODUCT_PARSE_ENTITLEMENT_KEY,
  PRODUCT_PARSE_QUOTA_AMOUNT,
  productParsePeriodKey,
  ProductJobStore,
  type Prisma,
  ProductStore,
  QuotaService,
  TEST_JOB_ENTITLEMENT_KEY,
  type TenantTransactionContext,
  withTenantTransaction,
} from '@aivoya/database'
import {
  isProductEvidenceAssetContentType,
  productEvidenceAssetObjectKey,
  StorageProviderError,
  type ObjectStorageProvider,
} from '@aivoya/provider-sdk'

import type { AuthContext } from '../auth/auth-context.js'
import { rethrowProductError, ProductHttpError } from './products.errors.js'
import { OBJECT_STORAGE_PROVIDER } from '../uploads/uploads.service.js'

export const PRODUCTS_NODE_CONFIG = Symbol('PRODUCTS_NODE_CONFIG')
export const PRODUCT_PARSE_COMMAND_HOOK = Symbol('PRODUCT_PARSE_COMMAND_HOOK')
export const PRODUCTS_TRANSACTION_RUNNER = Symbol('PRODUCTS_TRANSACTION_RUNNER')
export type ProductParseCommandHook = Readonly<{ afterQuotaReserve?: () => Promise<void> }>
type ProductsTransactionRunner = <T>(
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>
type EvidenceAssetParseJob = Readonly<{
  id: string
  tenantId: string
  productId: string
  resultSnapshot: unknown | null
}>

export type ProductParseFailureReason =
  | 'TIMEOUT'
  | 'INPUT_INVALID'
  | 'PROVIDER_UNAVAILABLE'
  | 'OUTPUT_INVALID'
  | 'WORKER_UNAVAILABLE'
  | 'CANCELLED'
  | 'UNKNOWN'

const ASSET_SHA256_PATTERN = /^[a-f0-9]{64}$/u
const MAX_EVIDENCE_ASSET_BYTES = 64 * 1024 * 1024
const PRODUCT_EVIDENCE_PIPELINE_VERSION = 'v2'
const PRODUCT_EVIDENCE_PARSER_VERSION = 'native-extractor/1'
const PRODUCT_EVIDENCE_PREPROCESS_VERSION = 'metadata/1'
const PRODUCT_EVIDENCE_MODEL_VERSION = 'not-requested/1'
const PRODUCT_EVIDENCE_PROMPT_VERSION = 'not-requested/1'

const productEvidenceSupplementalProfileSchema = z.enum(['OCR', 'VISION'])
const productEvidenceReasonCodeSchema = z.enum([
  'INITIAL_UPLOAD',
  'BASELINE',
  'USER_REQUESTED',
  'MANUAL_RETRY',
  'RETRY_AFTER_NEEDS_OCR',
  'RETRY_AFTER_NEEDS_VISION',
  'NEEDS_OCR',
  'NEEDS_VISION',
])
export const productEvidenceParseRequestSchema = z.object({
  supplementalProfiles: z.array(productEvidenceSupplementalProfileSchema).max(2).default([])
    .superRefine((profiles, context) => {
      if (new Set(profiles).size !== profiles.length) {
        context.addIssue({ code: 'custom', message: 'supplementalProfiles must be unique' })
      }
    }),
  reasonCode: productEvidenceReasonCodeSchema.default('INITIAL_UPLOAD'),
}).strict()
export type ProductEvidenceParseRequest = z.input<typeof productEvidenceParseRequestSchema>

@Injectable()
export class ProductsService {
  constructor(
    @Inject(ProductStore) private readonly products: ProductStore,
    @Inject(IdempotentCommandService) private readonly idempotency: IdempotentCommandService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ProductJobStore) private readonly productJobs: ProductJobStore,
    @Inject(QuotaService) private readonly quota: QuotaService,
    @Inject(PRODUCTS_NODE_CONFIG) private readonly config: NodeConfig,
    @Inject(PRODUCT_PARSE_COMMAND_HOOK) private readonly parseHook: ProductParseCommandHook,
    @Inject(OBJECT_STORAGE_PROVIDER) private readonly storage: ObjectStorageProvider = undefined as never,
    @Inject(PRODUCTS_TRANSACTION_RUNNER) private readonly runTransaction: ProductsTransactionRunner = withTenantTransaction,
  ) {}

  async create(auth: AuthContext, requestId: string, key: string | undefined, body: { name: string; description?: string | undefined }) {
    return this.command(auth, requestId, key, 'POST /api/v1/products', 'POST', '/api/v1/products', body, async (tx, context) => {
      const product = await this.products.create(tx, {
        tenantId: auth.tenantId, actorId: auth.actorId, name: body.name,
        ...(body.description === undefined ? {} : { description: body.description }),
      })
      await this.audit.append(tx, context, {
        action: 'PRODUCT_CREATED', resourceType: 'product', resourceId: product.id, outcome: 'SUCCESS',
        after: { name: product.name, status: product.status, version: product.version },
      })
      return { statusCode: 201, body: this.productView(product), headers: { location: `/api/v1/products/${product.id}` } }
    })
  }

  async list(auth: AuthContext, requestId: string, query: { limit: number; cursor?: string | undefined }) {
    try {
      const page = await withTenantTransaction(this.context(auth, requestId), (tx) => this.products.list(tx, query))
      return productPageSchema.parse({ items: page.items.map((row) => this.productView(row)), nextCursor: page.nextCursor })
    } catch (error) { rethrowProductError(error) }
  }

  async get(auth: AuthContext, requestId: string, id: string) {
    const row = await withTenantTransaction(this.context(auth, requestId), (tx) => this.products.get(tx, id))
    if (!row) throw new ProductHttpError('PRODUCT_NOT_FOUND', 404)
    return this.productView(row)
  }

  async update(auth: AuthContext, requestId: string, key: string | undefined, id: string, body: {
    version: number; name?: string | undefined; description?: string | null | undefined
  }) {
    return this.command(auth, requestId, key, `PATCH /api/v1/products/${id}`, 'PATCH', '/api/v1/products/:id', body, async (tx, context) => {
      const before = await this.products.get(tx, id)
      if (!before) throw new ProductHttpError('PRODUCT_NOT_FOUND', 404)
      await this.products.update(tx, { id, actorId: auth.actorId, ...body })
      const product = await this.products.get(tx, id)
      await this.audit.append(tx, context, {
        action: 'PRODUCT_UPDATED', resourceType: 'product', resourceId: id, outcome: 'SUCCESS',
        before: { name: before.name, description: before.description, version: before.version },
        after: { name: product!.name, description: product!.description, version: product!.version },
      })
      return { statusCode: 200, body: this.productView(product!) }
    })
  }

  async archive(auth: AuthContext, requestId: string, key: string | undefined, id: string) {
    return this.command(auth, requestId, key, `DELETE /api/v1/products/${id}`, 'DELETE', '/api/v1/products/:id', null, async (tx, context) => {
      const product = await this.products.archive(tx, id, auth.actorId)
      const view = await this.products.get(tx, id)
      await this.audit.append(tx, context, {
        action: 'PRODUCT_ARCHIVED', resourceType: 'product', resourceId: id, outcome: 'SUCCESS',
        after: { status: product.status, version: product.version },
      })
      return { statusCode: 200, body: this.productView(view!) }
    })
  }

  async attach(auth: AuthContext, requestId: string, key: string | undefined, productId: string, body: { uploadId: string }) {
    return this.command(auth, requestId, key, `POST /api/v1/products/${productId}/files`, 'POST', '/api/v1/products/:id/files', body, async (tx, context) => {
      const file = await this.products.attachFile(tx, { productId, uploadId: body.uploadId, actorId: auth.actorId })
      await this.audit.append(tx, context, {
        action: 'PRODUCT_FILE_ATTACHED', resourceType: 'product_file', resourceId: file.id, outcome: 'SUCCESS',
        after: { productId, originalName: file.originalName, mimeType: file.mimeType, size: file.size.toString() },
      })
      return { statusCode: 201, body: this.fileView(file) }
    })
  }

  async removeFile(auth: AuthContext, requestId: string, key: string | undefined, productId: string, productFileId: string) {
    return this.command(auth, requestId, key,
      `DELETE /api/v1/products/${productId}/files/${productFileId}`,
      'DELETE', '/api/v1/products/:id/files/:fileId', null,
      async (tx, context) => {
        const removed = await this.products.removeFile(tx, { productId, productFileId })
        if (removed.changed) {
          await this.audit.append(tx, context, {
            action: 'PRODUCT_FILE_REMOVED', resourceType: 'product_file', resourceId: productFileId, outcome: 'SUCCESS',
            before: {
              productId, originalName: removed.file.originalName, mimeType: removed.file.mimeType,
              status: removed.previousStatus,
            },
            after: { productId, status: 'DELETED', bytesDeleted: false },
          })
        }
        return { statusCode: 200, body: this.fileView(removed.file) }
      })
  }

  async listFiles(auth: AuthContext, requestId: string, productId: string, query: { limit: number; cursor?: string | undefined }) {
    try {
      const page = await withTenantTransaction(this.context(auth, requestId), (tx) => this.products.listFiles(tx, productId, query))
      return productFilePageSchema.parse({ items: page.items.map((row) => this.fileView(row)), nextCursor: page.nextCursor })
    } catch (error) { rethrowProductError(error) }
  }

  async parse(
    auth: AuthContext,
    requestId: string,
    key: string | undefined,
    productId: string,
    productFileId: string,
    input: ProductEvidenceParseRequest = {},
  ) {
    const request = productEvidenceParseRequestSchema.parse(input)
    const supplementalProfiles = [...request.supplementalProfiles].sort()
    const automaticProfiles = request.reasonCode === 'INITIAL_UPLOAD' ? ['OCR', 'VISION'] : []
    const profiles = ['TEXT', 'TABLE', 'METADATA', ...automaticProfiles, ...supplementalProfiles].sort() as ProductEvidenceProfile[]
    const modelVersion = evidenceRequestVersion(PRODUCT_EVIDENCE_MODEL_VERSION, request.reasonCode)
    const promptVersion = evidenceRequestVersion(PRODUCT_EVIDENCE_PROMPT_VERSION, request.reasonCode)
    return this.command(auth, requestId, key,
      `POST /api/v1/products/${productId}/files/${productFileId}/parse`,
      'POST', '/api/v1/products/:id/files/:fileId/parse', request,
      async (tx, context) => {
        const requestIdentity = [
          auth.tenantId,
          productFileId,
          PRODUCT_EVIDENCE_PIPELINE_VERSION,
          profiles.join(','),
          PRODUCT_EVIDENCE_PARSER_VERSION,
          PRODUCT_EVIDENCE_PREPROCESS_VERSION,
          modelVersion,
          promptVersion,
        ].join(':')
        const jobId = stableUuid(`${requestIdentity}:job`)
        const parseJobId = stableUuid(`${requestIdentity}:parse`)
        const accepted = await this.productJobs.createEvidencePreparationJob(tx, {
          ...context,
          jobId,
          parseJobId,
          productId,
          productFileId,
          profiles,
          parserVersion: PRODUCT_EVIDENCE_PARSER_VERSION,
          preprocessVersion: PRODUCT_EVIDENCE_PREPROCESS_VERSION,
          modelVersion,
          promptVersion,
          correlationId: randomUUID(),
          maxAttempts: this.config.reliability.jobAttempts,
        }, async () => {
          const periodKey = productParsePeriodKey()
          await this.quota.reserveFromCandidates(tx, context, {
            candidates: [
              { entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY, periodKey },
              { entitlementKey: TEST_JOB_ENTITLEMENT_KEY, periodKey },
            ],
            amount: PRODUCT_PARSE_QUOTA_AMOUNT,
            operationKey: jobQuotaOperationKeys(jobId, 0).reserve,
          })
          await this.parseHook.afterQuotaReserve?.()
        })
        if (accepted.created) {
          await this.audit.append(tx, context, {
            action: 'PRODUCT_EVIDENCE_ACCEPTED',
            resourceType: 'parse_job',
            resourceId: accepted.parseJob.id,
            outcome: 'SUCCESS',
            after: {
              productId,
              productFileId,
              backgroundJobId: accepted.job.id,
              pipelineVersion: PRODUCT_EVIDENCE_PIPELINE_VERSION,
              profiles,
              reasonCode: request.reasonCode,
            },
          })
        }
        return {
          statusCode: 202,
          body: { jobId: accepted.job.id, status: 'ACCEPTED' as const },
          headers: { location: `/api/v1/jobs/${accepted.job.id}` },
        }
      })
  }

  async getEvidenceAsset(
    auth: AuthContext,
    requestId: string,
    productId: string,
    jobId: string,
    assetSha256: string,
    signal: AbortSignal,
  ): Promise<{ bytes: Uint8Array; contentType: 'image/jpeg' | 'image/png' | 'image/webp' }> {
    if (!ASSET_SHA256_PATTERN.test(assetSha256)) throw evidenceAssetNotFound()
    const parseJob = await this.runTransaction(this.context(auth, requestId), async (tx) => tx.parseJob.findFirst({
      where: { tenantId: auth.tenantId, productId, backgroundJobId: jobId },
      select: { id: true, tenantId: true, productId: true, resultSnapshot: true },
    }) as Promise<EvidenceAssetParseJob | null>)
    if (!parseJob || !snapshotReferencesAsset(parseJob.resultSnapshot, parseJob, assetSha256)) {
      throw evidenceAssetNotFound()
    }
    const key = productEvidenceAssetObjectKey(auth.tenantId, parseJob.id, assetSha256)
    const providerContext = { tenantId: auth.tenantId, requestId, signal }
    let stored: Awaited<ReturnType<ObjectStorageProvider['headObject']>>
    try {
      stored = await this.storage.headObject({ key }, providerContext)
    } catch (error) {
      if (isStorageNotFound(error)) throw evidenceAssetNotFound()
      throw error
    }
    if (!isProductEvidenceAssetContentType(stored.contentType) || stored.size > BigInt(MAX_EVIDENCE_ASSET_BYTES)) {
      throw evidenceAssetNotFound()
    }
    let stream: ReadableStream<Uint8Array>
    try {
      stream = await this.storage.getObject({ key }, providerContext)
    } catch (error) {
      if (isStorageNotFound(error)) throw evidenceAssetNotFound()
      throw error
    }
    return { bytes: await readEvidenceAssetBytes(stream, Number(stored.size), signal), contentType: normalizeContentType(stored.contentType) }
  }

  async listParseJobs(auth: AuthContext, requestId: string, productId: string, query: {
    limit: number
    cursor?: string | undefined
  }) {
    try {
      const page = await this.runTransaction(this.context(auth, requestId), (tx) => this.productJobs.listParseJobs(tx, {
        productId,
        ...query,
      }))
      return {
        // 并集：整合侧的 productFileId（前端按文件对齐解析状态）+ 解析链侧的
        // resultSnapshot 合并（evidence v2 的落盘快照优先于 job.result）。
        items: page.items.map((row) => {
          const job = row.backgroundJob
          const storedEvidence = job.type === PRODUCT_PREPARE_EVIDENCE_JOB_TYPE
            ? recordOrNull(row.resultSnapshot)
            : null
          const stalled = (job.status === 'ACCEPTED' || job.status === 'QUEUED')
            && Date.now() - job.updatedAt.getTime() >= this.config.storage.parseQueueStalledAfterMs
          const terminalFailure = job.status === 'DEAD' || job.status === 'BLOCKED' || job.status === 'CANCELLED'
          const failureReason = stalled
            ? 'WORKER_UNAVAILABLE' as const
            : terminalFailure ? classifyProductParseFailure(job.errorCode, job.status) : undefined
          const storedResult = storedEvidence === null
            ? job.result
            : { ...(recordOrNull(job.result) ?? {}), ...storedEvidence }
          const result = failureReason && job.type === PRODUCT_PREPARE_EVIDENCE_JOB_TYPE
            ? {
                ...(recordOrNull(storedResult) ?? {}),
                productId,
                productFileId: row.productFileId,
                failureReason,
              }
            : storedResult
          const item = productParseJobListItemSchema.parse({
            id: job.id,
            type: job.type,
            productFileId: row.productFileId,
            status: job.status,
            generation: job.generation,
            attempts: job.attemptCount,
            progress: job.progress,
            ...(row.imageProgress === undefined ? {} : { imageProgress: row.imageProgress }),
            result,
            errorCode: stalled
              ? 'PRODUCT_PARSE_QUEUE_STALLED'
              : terminalFailure ? 'PRODUCT_PARSE_FAILED' : job.errorCode,
            createdAt: job.createdAt.toISOString(),
            updatedAt: job.updatedAt.toISOString(),
          })
          return item
        }),
        nextCursor: page.nextCursor,
      }
    } catch (error) { rethrowProductError(error) }
  }

  private async command<T>(auth: AuthContext, requestId: string, key: string | undefined, scope: string,
    method: string, routeTemplate: string, body: unknown,
    execute: (tx: Prisma.TransactionClient, context: TenantTransactionContext) => Promise<CommandResponse<T>>) {
    try {
      const context = this.context(auth, requestId)
      return await this.idempotency.execute<T>({
        context, scope, idempotencyKey: key,
        method, routeTemplate, contentType: 'application/json', body,
      }, (tx) => execute(tx, context))
    } catch (error) { rethrowProductError(error) }
  }

  private context(auth: AuthContext, requestId: string) {
    return { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
  }

  private productView(row: { id: string; name: string; description: string | null; status: string; version: number;
    createdAt: Date; updatedAt: Date; _count?: { files: number; knowledgeEntries: number } }): ProductView {
    return productViewSchema.parse({
      id: row.id, name: row.name, description: row.description, status: row.status,
      knowledgePointCount: row._count?.knowledgeEntries ?? 0, sourceFileCount: row._count?.files ?? 0,
      version: row.version, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    })
  }

  private fileView(row: { id: string; productId: string; originalName: string; mimeType: string; size: bigint;
    sha256: string; kind: string; status: string; createdAt: Date }): ProductFileView {
    return productFileViewSchema.parse({
      id: row.id,
      productId: row.productId,
      originalName: row.originalName,
      mimeType: row.mimeType,
      size: row.size.toString(),
      sha256: row.sha256,
      kind: row.kind,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    })
  }
}

function classifyProductParseFailure(
  errorCode: string | null,
  status: string,
): ProductParseFailureReason {
  if (status === 'CANCELLED') return 'CANCELLED'
  const code = errorCode?.toUpperCase() ?? ''
  if (code.includes('TIMEOUT')) return 'TIMEOUT'
  if (code.includes('HEARTBEAT') || code.includes('WORKER') || code.includes('QUEUE')) return 'WORKER_UNAVAILABLE'
  if (code.includes('SOURCE') || code.includes('INPUT') || code.includes('FILE')) return 'INPUT_INVALID'
  if (code.includes('OUTPUT') || code.includes('RESULT') || code.includes('SCHEMA') || code.includes('EVIDENCE')) {
    return 'OUTPUT_INVALID'
  }
  if (code.includes('PROVIDER') || code.includes('LLM') || code.includes('STORAGE') || code.includes('RATE_LIMIT')) {
    return 'PROVIDER_UNAVAILABLE'
  }
  return 'UNKNOWN'
}

function recordOrNull(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function evidenceRequestVersion(base: string, reasonCode: string): string {
  return reasonCode === 'INITIAL_UPLOAD' ? base : `${base}:${reasonCode.toLowerCase()}`
}

function snapshotReferencesAsset(
  value: unknown,
  parseJob: Pick<EvidenceAssetParseJob, 'id' | 'tenantId' | 'productId'>,
  assetSha256: string,
): boolean {
  const snapshot = recordOrNull(value)
  if (!snapshot
    || snapshot.parseJobId !== parseJob.id
    || snapshot.tenantId !== parseJob.tenantId
    || snapshot.productId !== parseJob.productId
    || !Array.isArray(snapshot.blocks)) return false
  return snapshot.blocks.some((candidate) => {
    const block = recordOrNull(candidate)
    if (!block || !['ASSET_REFERENCE', 'OCR_TRANSCRIPT', 'MACHINE_VISUAL_OBSERVATION'].includes(String(block.category))) return false
    return typeof block.method === 'string' && new RegExp(`(?:^|;)assetSha256=${assetSha256}(?:;|$)`, 'u').test(block.method)
  })
}

function evidenceAssetNotFound(): ProductHttpError {
  return new ProductHttpError('PRODUCT_EVIDENCE_ASSET_NOT_FOUND', 404)
}

function isStorageNotFound(error: unknown): boolean {
  return error instanceof StorageProviderError && error.code === 'STORAGE_NOT_FOUND'
}

function normalizeContentType(value: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  return value.toLowerCase().split(';', 1)[0]!.trim() as 'image/jpeg' | 'image/png' | 'image/webp'
}

async function readEvidenceAssetBytes(
  stream: ReadableStream<Uint8Array>,
  expectedSize: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  const abort = () => { void reader.cancel(signal.reason) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    while (true) {
      signal.throwIfAborted()
      const result = await reader.read()
      signal.throwIfAborted()
      if (result.done) break
      size += result.value.byteLength
      if (size > expectedSize || size > MAX_EVIDENCE_ASSET_BYTES) {
        await reader.cancel('EVIDENCE_ASSET_TOO_LARGE')
        throw evidenceAssetNotFound()
      }
      chunks.push(result.value)
    }
  } finally {
    signal.removeEventListener('abort', abort)
    reader.releaseLock()
  }
  if (size !== expectedSize) throw evidenceAssetNotFound()
  const output = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}

function stableUuid(value: string): string {
  const bytes = Buffer.from(createHash('sha256').update(value).digest().subarray(0, 16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
