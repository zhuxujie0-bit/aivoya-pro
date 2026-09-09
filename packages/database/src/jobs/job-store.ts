import { jobListResponseSchema, jobViewSchema, type JobListResponse, type JobView } from '@aivoya/contracts/jobs'
import {
  PRODUCT_PREPARE_EVIDENCE_JOB_TYPE,
  productImageProgressSchema,
  type ProductEvidenceProfile,
} from '@aivoya/contracts'
import type { Prisma } from '../generated/prisma/client.js'
import { EventStore } from '../events/event-store.js'
import { OutboxStore } from '../outbox/outbox-store.js'

export type CreateEchoJobInput = Readonly<{
  jobId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  businessKey: string
  text: string
  maxAttempts: number
}>

export type CreateProductParseJobInput = Readonly<{
  jobId: string
  parseJobId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  businessKey: string
  maxAttempts: number
}>

export type CreateProductEvidencePreparationJobInput = Readonly<{
  jobId: string
  parseJobId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  businessKey: string
  profiles: readonly ProductEvidenceProfile[]
  parserVersion: string
  preprocessVersion: string
  modelVersion: string
  promptVersion: string
  maxAttempts: number
}>

export type CreateContentGenerationJobInput = Readonly<{
  jobId: string
  generationRecordId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  businessKey: string
  maxAttempts: number
}>

export type CreateBuyerDiscoveryJobInput = Readonly<{
  jobId: string
  discoveryRequestId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  businessKey: string
  maxAttempts: number
}>

type CreateJobInput = Readonly<{
  jobId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  businessKey: string
  type: 'system.test.echo.v1' | 'product.parse.v1' | typeof PRODUCT_PREPARE_EVIDENCE_JOB_TYPE | 'content.generate-text.v1' | 'buyer.discovery.v1'
  input: Prisma.InputJsonObject
  maxAttempts: number
}>

export class JobStore {
  constructor(
    private readonly outbox: OutboxStore,
    private readonly events: EventStore,
  ) {}

  async createEchoJob(tx: Prisma.TransactionClient, input: CreateEchoJobInput) {
    return this.createJob(tx, {
      ...input,
      type: 'system.test.echo.v1',
      input: { text: input.text },
    })
  }

  async createProductParseJob(tx: Prisma.TransactionClient, input: CreateProductParseJobInput) {
    return this.createJob(tx, {
      ...input,
      type: 'product.parse.v1',
      input: { parseJobId: input.parseJobId },
    })
  }

  async createProductEvidencePreparationJob(
    tx: Prisma.TransactionClient,
    input: CreateProductEvidencePreparationJobInput,
  ) {
    return this.createJob(tx, {
      ...input,
      type: PRODUCT_PREPARE_EVIDENCE_JOB_TYPE,
      input: {
        parseJobId: input.parseJobId,
        profiles: [...input.profiles],
        parserVersion: input.parserVersion,
        preprocessVersion: input.preprocessVersion,
        modelVersion: input.modelVersion,
        promptVersion: input.promptVersion,
      },
    })
  }

  async createContentGenerationJob(tx: Prisma.TransactionClient, input: CreateContentGenerationJobInput) {
    return this.createJob(tx, {
      ...input,
      type: 'content.generate-text.v1',
      input: { generationRecordId: input.generationRecordId },
    })
  }

  async createBuyerDiscoveryJob(tx: Prisma.TransactionClient, input: CreateBuyerDiscoveryJobInput) {
    return this.createJob(tx, {
      ...input,
      type: 'buyer.discovery.v1',
      input: { discoveryRequestId: input.discoveryRequestId },
    })
  }

  private async createJob(tx: Prisma.TransactionClient, input: CreateJobInput) {
    const job = await tx.backgroundJob.create({
      data: {
        id: input.jobId,
        tenantId: input.tenantId,
        type: input.type,
        businessKey: input.businessKey,
        status: 'ACCEPTED',
        requestedById: input.actorId,
        requestId: input.requestId,
        correlationId: input.correlationId,
        input: input.input,
        maxAttempts: input.maxAttempts,
      },
    })
    await this.outbox.enqueue(tx, {
      tenantId: input.tenantId,
      backgroundJobId: job.id,
      eventType: input.type,
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: job.id,
      dedupeKey: `job:${job.id}:0`,
      internalPayload: {
        jobId: job.id,
        tenantId: input.tenantId,
        generation: 0,
        type: input.type,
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
    return job
  }

  async getView(tx: Prisma.TransactionClient, id: string): Promise<JobView> {
    const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id } })
    const imageProgress = await this.getImageProgress(tx, job.id)
    return jobViewSchema.parse({
      id: job.id,
      type: job.type,
      status: job.status,
      generation: job.generation,
      attempts: job.attemptCount,
      progress: job.progress,
      ...(imageProgress === undefined ? {} : { imageProgress }),
      result: job.result,
      errorCode: job.errorCode,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    })
  }

  /** Read recent non-Agent jobs with only safe lifecycle and known object identity fields. */
  async listView(tx: Prisma.TransactionClient, tenantId: string, limit: number): Promise<JobListResponse> {
    const rows = await tx.backgroundJob.findMany({
      where: { tenantId, NOT: { type: { startsWith: 'agent.' } } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: {
        id: true, type: true, status: true, progress: true, errorCode: true,
        createdAt: true, updatedAt: true, result: true,
        parseJob: { select: { productId: true, productFileId: true } },
        generationRecord: { select: { requestSnapshot: true, assetVersion: { select: { assetId: true, asset: { select: { productId: true } } } } } },
      },
    })
    const identities = rows.map((row) => {
      const result = jsonRecord(row.result)
      const generationAsset = row.generationRecord?.assetVersion
      const generationRequest = jsonRecord(jsonRecord(row.generationRecord?.requestSnapshot).request)
      return {
        row,
        productId: row.parseJob?.productId ?? generationAsset?.asset.productId ?? uuidValue(generationRequest.productId),
        productFileId: row.parseJob?.productFileId ?? null,
        assetId: generationAsset?.assetId ?? uuidValue(result.contentAssetId),
      }
    })
    const productIds = [...new Set(identities.flatMap(({ productId }) => productId ? [productId] : []))]
    const productFileIds = [...new Set(identities.flatMap(({ productFileId }) => productFileId ? [productFileId] : []))]
    const [products, productFiles] = await Promise.all([
      productIds.length > 0 ? tx.product.findMany({
        where: { tenantId, id: { in: productIds } },
        select: { id: true, name: true },
      }) : [],
      productFileIds.length > 0 ? tx.productFile.findMany({
        where: { tenantId, id: { in: productFileIds } },
        select: { id: true, originalName: true },
      }) : [],
    ])
    const productNames = new Map(products.map((product) => [product.id, product.name] as const))
    const sourceFileNames = new Map(productFiles.map((file) => [file.id, file.originalName] as const))
    return jobListResponseSchema.parse({ items: identities.map(({ row, productId, productFileId, assetId }) => ({
        id: row.id,
        type: row.type,
        status: row.status,
        progress: row.progress,
        errorCode: row.errorCode,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        productId,
        productName: productId ? productNames.get(productId) ?? null : null,
        productFileId,
        sourceFileName: productFileId ? sourceFileNames.get(productFileId) ?? null : null,
        assetId,
      })) })
  }

  /** Read the latest valid visual-image checkpoint emitted by the worker. */
  async getImageProgress(tx: Prisma.TransactionClient, jobId: string) {
    const event = await tx.systemEvent.findFirst({
      where: { aggregateType: 'background_job', aggregateId: jobId, name: 'job.progress' },
      orderBy: { streamId: 'desc' },
      select: { publicPayload: true },
    })
    const payload = event?.publicPayload
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
    const checkpoint = (payload as Record<string, unknown>).checkpoint
    if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)) return undefined
    const parsed = productImageProgressSchema.safeParse((checkpoint as Record<string, unknown>).imageProgress)
    return parsed.success ? parsed.data : undefined
  }
}

function jsonRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function uuidValue(value: unknown): string | null {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
    ? value
    : null
}
