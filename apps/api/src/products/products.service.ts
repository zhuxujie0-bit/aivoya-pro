import { createHash, randomUUID } from 'node:crypto'

import { Inject, Injectable } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { z } from 'zod'
import {
  productFilePageSchema,
  productFileViewSchema,
  jobViewSchema,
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
  type TenantTransactionContext,
  withTenantTransaction,
} from '@aivoya/database'

import type { AuthContext } from '../auth/auth-context.js'
import { rethrowProductError, ProductHttpError } from './products.errors.js'

export const PRODUCTS_NODE_CONFIG = Symbol('PRODUCTS_NODE_CONFIG')
export const PRODUCT_PARSE_COMMAND_HOOK = Symbol('PRODUCT_PARSE_COMMAND_HOOK')
export type ProductParseCommandHook = Readonly<{ afterQuotaReserve?: () => Promise<void> }>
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
    const profiles = ['TEXT', 'TABLE', 'METADATA', ...supplementalProfiles].sort() as ProductEvidenceProfile[]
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
          PRODUCT_EVIDENCE_MODEL_VERSION,
          PRODUCT_EVIDENCE_PROMPT_VERSION,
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
          modelVersion: PRODUCT_EVIDENCE_MODEL_VERSION,
          promptVersion: PRODUCT_EVIDENCE_PROMPT_VERSION,
          correlationId: randomUUID(),
          maxAttempts: this.config.reliability.jobAttempts,
        }, async () => {
          await this.quota.reserve(tx, context, {
            entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY,
            periodKey: productParsePeriodKey(),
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

  async listParseJobs(auth: AuthContext, requestId: string, productId: string, query: {
    limit: number
    cursor?: string | undefined
  }) {
    try {
      const page = await withTenantTransaction(this.context(auth, requestId), (tx) => this.productJobs.listParseJobs(tx, {
        productId,
        ...query,
      }))
      return {
        items: page.items.map((row) => {
          const job = row.backgroundJob
          const storedEvidence = job.type === PRODUCT_PREPARE_EVIDENCE_JOB_TYPE
            ? recordOrNull(row.resultSnapshot)
            : null
          return jobViewSchema.parse({
            id: job.id,
            type: job.type,
            status: job.status,
            generation: job.generation,
            attempts: job.attemptCount,
            progress: job.progress,
            result: storedEvidence === null
              ? job.result
              : { ...(recordOrNull(job.result) ?? {}), ...storedEvidence },
            errorCode: job.errorCode,
            createdAt: job.createdAt.toISOString(),
            updatedAt: job.updatedAt.toISOString(),
          })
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

function recordOrNull(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function stableUuid(value: string): string {
  const bytes = Buffer.from(createHash('sha256').update(value).digest().subarray(0, 16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
