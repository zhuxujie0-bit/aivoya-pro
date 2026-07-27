import { createHash, randomUUID } from 'node:crypto'

import { Inject, Injectable } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import { acceptedJobSchema, type GenerateTextRequest } from '@aivoya/contracts'
import {
  AssetStore,
  AuditService,
  type CommandResponse,
  CONTENT_GENERATION_ENTITLEMENT_KEY,
  CONTENT_GENERATION_QUOTA_AMOUNT,
  contentGenerationPeriodKey,
  GenerationStore,
  IdempotentCommandService,
  jobQuotaOperationKeys,
  type Prisma,
  QuotaService,
  type TenantTransactionContext,
} from '@aivoya/database'

import type { AuthContext } from '../auth/auth-context.js'
import {
  ContentGenerationHttpError,
  rethrowContentGenerationError,
} from './content-generation.errors.js'

export const CONTENT_GENERATION_NODE_CONFIG = Symbol('CONTENT_GENERATION_NODE_CONFIG')
export const CONTENT_GENERATION_COMMAND_HOOK = Symbol('CONTENT_GENERATION_COMMAND_HOOK')
export type ContentGenerationCommandHook = Readonly<{
  afterQuotaReserve?: () => Promise<void>
}>

const PROMPT_TEMPLATE_KEY = 'evidence_bound_text_generation'
const PROMPT_TEMPLATE_VERSION = '1.0.0'

@Injectable()
export class ContentGenerationService {
  constructor(
    @Inject(AssetStore) private readonly assets: AssetStore,
    @Inject(GenerationStore) private readonly generations: GenerationStore,
    @Inject(IdempotentCommandService) private readonly idempotency: IdempotentCommandService,
    @Inject(QuotaService) private readonly quota: QuotaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CONTENT_GENERATION_NODE_CONFIG) private readonly config: NodeConfig,
    @Inject(CONTENT_GENERATION_COMMAND_HOOK) private readonly hook: ContentGenerationCommandHook,
  ) {}

  async generate(
    auth: AuthContext,
    requestId: string,
    idempotencyKey: string | undefined,
    body: GenerateTextRequest,
  ) {
    const context = this.context(auth, requestId)
    try {
      return await this.idempotency.execute({
        context,
        scope: 'POST /api/v1/content/generate-text',
        idempotencyKey,
        method: 'POST',
        routeTemplate: '/api/v1/content/generate-text',
        contentType: 'application/json',
        body,
      }, async (tx) => this.accept(tx, context, idempotencyKey!, body))
    } catch (error) {
      rethrowContentGenerationError(error)
    }
  }

  private async accept(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    idempotencyKey: string,
    body: GenerateTextRequest,
  ): Promise<CommandResponse<ReturnType<typeof acceptedJobSchema.parse>>> {
    const requestSnapshot = sanitizedSnapshot(body)
    const requestHash = sha256(canonicalJson(requestSnapshot))
    const idempotencyKeyHash = sha256(idempotencyKey)
    const businessHash = sha256(canonicalJson({
      tenantId: context.tenantId,
      idempotencyKeyHash,
      ...requestSnapshot,
    }))
    const businessKey = `content-generation:${businessHash}`
    const jobId = stableUuid(`${businessKey}:job`)
    const generationRecordId = stableUuid(`${businessKey}:record`)
    let knowledgeCount = 0
    const accepted = await this.generations.createPending(tx, {
      ...context,
      jobId,
      generationRecordId,
      correlationId: randomUUID(),
      businessKey,
      purpose: body.purpose,
      promptTemplateKey: PROMPT_TEMPLATE_KEY,
      promptTemplateVersion: PROMPT_TEMPLATE_VERSION,
      requestHash,
      requestSnapshot,
      reservedUnits: CONTENT_GENERATION_QUOTA_AMOUNT,
      maxAttempts: this.config.reliability.jobAttempts,
    }, async () => {
      await this.validateAndLockResources(tx, body)
      const knowledge = await this.assets.selectGenerationKnowledge(tx, body.productId)
      const dimensions = new Set(knowledge.map(({ dimension }) => dimension))
      if (!dimensions.has('FACTS') || (!dimensions.has('ADVANTAGES') && !dimensions.has('BENEFITS'))) {
        throw new ContentGenerationHttpError('GENERATION_INPUT_INSUFFICIENT', 409)
      }
      knowledgeCount = knowledge.length
      await this.quota.reserve(tx, context, {
        entitlementKey: CONTENT_GENERATION_ENTITLEMENT_KEY,
        periodKey: contentGenerationPeriodKey(),
        amount: CONTENT_GENERATION_QUOTA_AMOUNT,
        operationKey: jobQuotaOperationKeys(jobId, 0).reserve,
      })
      await this.hook.afterQuotaReserve?.()
    })
    if (accepted.created) {
      await this.audit.append(tx, context, {
        action: 'CONTENT_GENERATION_ACCEPTED',
        resourceType: 'generation_record',
        resourceId: accepted.record.id,
        outcome: 'SUCCESS',
        after: {
          backgroundJobId: accepted.job.id,
          productId: body.productId,
          purpose: body.purpose,
          channel: body.channel,
          language: body.language,
          inputKnowledgeCount: knowledgeCount,
          requestHash,
        },
      })
    }
    return {
      statusCode: 202,
      body: acceptedJobSchema.parse({ jobId: accepted.job.id, status: 'ACCEPTED' }),
      headers: { location: `/api/v1/jobs/${accepted.job.id}` },
    }
  }

  private async validateAndLockResources(tx: Prisma.TransactionClient, body: GenerateTextRequest): Promise<void> {
    const [product] = await tx.$queryRaw<Array<{ id: string; status: 'ACTIVE' | 'ARCHIVED' }>>`
      SELECT id, status::text AS status
      FROM products
      WHERE id = ${body.productId}::uuid
      FOR UPDATE
    `
    if (!product) throw new ContentGenerationHttpError('PRODUCT_NOT_FOUND', 404)
    if (product.status !== 'ACTIVE') throw new ContentGenerationHttpError('PRODUCT_ARCHIVED', 409)

    if (body.folderId) {
      const [folder] = await tx.$queryRaw<Array<{ id: string; status: 'ACTIVE' | 'ARCHIVED' }>>`
        SELECT id, status::text AS status
        FROM asset_folders
        WHERE id = ${body.folderId}::uuid
        FOR UPDATE
      `
      if (!folder || folder.status !== 'ACTIVE') {
        throw new ContentGenerationHttpError('FOLDER_NOT_FOUND', 404)
      }
    }
    if (body.targetAssetId !== undefined) {
      const [target] = await tx.$queryRaw<Array<{
        id: string
        kind: string
        status: string
        productId: string | null
        version: number
      }>>`
        SELECT id, kind::text AS kind, status::text AS status,
               product_id AS "productId", version
        FROM content_assets
        WHERE id = ${body.targetAssetId}::uuid
        FOR UPDATE
      `
      if (!target || target.kind !== 'COPY' || target.status === 'ARCHIVED' || target.productId !== body.productId) {
        throw new ContentGenerationHttpError('ASSET_NOT_FOUND', 404)
      }
      if (target.version !== body.targetAssetVersion) {
        throw new ContentGenerationHttpError('ASSET_VERSION_CONFLICT', 409)
      }
    }
  }

  private context(auth: AuthContext, requestId: string): TenantTransactionContext {
    return { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
  }
}

function sanitizedSnapshot(body: GenerateTextRequest): Prisma.InputJsonObject {
  return {
    productId: body.productId,
    purpose: body.purpose,
    channel: body.channel,
    market: body.market,
    language: body.language,
    targetRole: body.targetRole,
    tone: body.tone,
    ...(body.folderId === undefined ? {} : { folderId: body.folderId }),
    ...(body.targetAssetId === undefined ? {} : {
      targetAssetId: body.targetAssetId,
      targetAssetVersion: body.targetAssetVersion!,
    }),
  }
}

function stableUuid(value: string): string {
  const bytes = Buffer.from(createHash('sha256').update(value).digest().subarray(0, 16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (typeof value !== 'object' || value === null) return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}
