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

  /**
   * Cancels an ACCEPTED/QUEUED/RUNNING job. Uses `updateMany` (not read-then-write) so the
   * transition is atomic against the worker's own `runningFence`-guarded writes in
   * apps/worker/src/processors/job-runner.ts (progress/complete/fail all use the same
   * "match-or-no-op" `updateMany` pattern): if the worker settles the job to a terminal status in
   * the same instant, at most one of the two writers' `updateMany` calls matches any rows, so there
   * is no lost update either way. Once the row flips to CANCELLED, job-runner's next `runningFence`
   * write for that generation/attempt matches 0 rows and throws JOB_EXECUTION_STALE, which aborts
   * the pipeline's AbortSignal and returns without marking the job failed or retrying — so this
   * status flip alone is sufficient to stop the run cooperatively.
   */
  /**
   * 返回 `transitioned`，调用方据此决定要不要释放配额：只有真正把一条非终态任务翻成
   * CANCELLED 的那一次才该 release。这条判据同时消解了与 worker 的竞态——双方都用行级
   * updateMany，谁先谁赢：worker 先 commit 成功，这里就匹配不到行（transitioned=false，
   * 不会再去 release 一笔已结算的预留）；这里先转成 CANCELLED，worker 的 commit/fail 就
   * 因 runningFence 失配而落空（配额仍挂着，正好由这次 release 收尾）。
   */
  async cancel(
    tx: Prisma.TransactionClient,
    input: { tenantId: string; jobId: string },
  ): Promise<{ view: JobView; transitioned: boolean }> {
    const changed = await tx.backgroundJob.updateMany({
      where: {
        tenantId: input.tenantId,
        id: input.jobId,
        status: { in: ['ACCEPTED', 'QUEUED', 'RUNNING'] },
      },
      data: {
        status: 'CANCELLED',
        errorCode: 'CANCELLED_BY_USER',
        finishedAt: new Date(),
        heartbeatAt: null,
        resourceVersion: { increment: 1 },
      },
    })
    // 0 行命中有两种情形，两种都由 getView 收口：
    //   已是终态 —— 取消是幂等的，原样返回当前视图，不报错；
    //   不存在 / 不属于本租户 —— getView 的 findUniqueOrThrow 在 RLS（withTenantTransaction
    //   设了 app.tenant_id）下读不到这一行，抛出与本 store 其它读路径一致的 P2025。
    // 所以这里不需要再查一次归属：两条分支的返回完全相同，多查只是多一次往返。
    return { view: await this.getView(tx, input.jobId), transitioned: changed.count > 0 }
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
