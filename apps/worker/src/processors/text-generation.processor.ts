import { generateTextJobInputSchema, generateTextRequestSchema } from '@aivoya/contracts'
import {
  AssetStore,
  AssetStoreError,
  AuditService,
  CONTENT_GENERATION_QUOTA_AMOUNT,
  EventStore,
  GenerationStore,
  GenerationStoreError,
  withTenantTransaction,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'
import {
  LlmProviderError,
  type LlmProvider,
  type LlmTokenUsage,
  type StructuredCompletionResult,
} from '@aivoya/provider-sdk'

import {
  buildGenerationPrompt,
  GENERATION_PROMPT_TEMPLATE_KEY,
  GENERATION_PROMPT_TEMPLATE_VERSION,
  GenerationOutputError,
  GenerationPromptError,
  type GeneratedTextOutput,
  type GenerationBrandProfile,
  type GenerationKnowledgeInput,
} from '../generation/prompt-builder.js'
import {
  GenerationPolicyError,
  hashGeneratedText,
  validateGeneratedText,
} from '../generation/generation-policy.js'
import { JobExecutionError } from './job-errors.js'
import type {
  JobProcessor,
  ProcessorContext,
  TextGenerationJobProcessorResult,
} from './job-processor.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'
const NEUTRAL_BRAND: GenerationBrandProfile = Object.freeze({
  voice: 'Clear, factual, evidence-bound.',
  forbiddenClaims: [],
  requiredDisclaimers: [],
  companyFacts: [],
})

type TransactionRunner = typeof withTenantTransaction
type GenerationOperations = Pick<GenerationStore,
  'getById' | 'listInputs' | 'freezeInputs' | 'beginProcessing' | 'finishProcessing'>
type AssetOperations = Pick<AssetStore, 'selectGenerationKnowledge' | 'commitGeneratedText'>
type AuditAppender = Pick<AuditService, 'append'>
type EventAppender = Pick<EventStore, 'append'>

export type TextGenerationProcessorDependencies = Readonly<{
  llm: LlmProvider
  providerKey: string
  model: string
  generations: GenerationOperations
  assets: AssetOperations
  audit?: AuditAppender
  events?: EventAppender
  afterInputsFrozenBeforeProvider?: () => Promise<void>
  afterProviderResultBeforeCommit?: () => Promise<void>
  runTransaction?: TransactionRunner
  now?: () => Date
}>

type GenerationSource = Readonly<{
  id: string
  tenantId: string
  backgroundJobId: string
  purpose: string
  status: string
  promptTemplateKey: string
  promptTemplateVersion: string
  requestSnapshot: Prisma.JsonValue
  reservedUnits: bigint | null
  startedAt: Date | null
  createdById: string
}>

type PreparedGeneration = Readonly<{
  source: GenerationSource
  request: ReturnType<typeof generateTextRequestSchema.parse>
  knowledge: readonly GenerationKnowledgeInput[]
  brand: GenerationBrandProfile
  productName: string
}>

export class TextGenerationProcessor implements JobProcessor {
  private readonly audit: AuditAppender
  private readonly events: EventAppender
  private readonly runTransaction: TransactionRunner
  private readonly now: () => Date

  constructor(private readonly dependencies: TextGenerationProcessorDependencies) {
    this.audit = dependencies.audit ?? new AuditService()
    this.events = dependencies.events ?? new EventStore()
    this.runTransaction = dependencies.runTransaction ?? withTenantTransaction
    this.now = dependencies.now ?? (() => new Date())
  }

  async execute(rawInput: unknown, context: ProcessorContext): Promise<TextGenerationJobProcessorResult> {
    const input = generateTextJobInputSchema.safeParse(rawInput)
    if (!input.success) throw executionError('JOB_INPUT_INVALID', false)

    const loaded = await this.load(context, input.data.generationRecordId)
    if ('result' in loaded) return loaded.result
    await checkpoint(context, 10)

    let prepared: Awaited<ReturnType<TextGenerationProcessor['prepare']>>
    try {
      prepared = await this.prepare(context, loaded.source)
    } catch (error) {
      throw normalizeGenerationError(error)
    }
    if ('result' in prepared) return prepared.result
    await checkpoint(context, 25)

    let prompt: ReturnType<typeof buildGenerationPrompt>
    try {
      prompt = buildGenerationPrompt({
        request: prepared.request,
        inputs: prepared.knowledge,
        brand: prepared.brand,
      })
    } catch (error) {
      throw await this.failPrepared(context, prepared.source, error)
    }
    await checkpoint(context, 40)
    await this.dependencies.afterInputsFrozenBeforeProvider?.()

    let completion: StructuredCompletionResult<GeneratedTextOutput>
    try {
      await checkpoint(context, 60)
      completion = await this.dependencies.llm.completeStructured(prompt, {
        tenantId: context.tenantId,
        requestId: context.jobId,
        signal: context.signal,
      })
    } catch (error) {
      throw await this.failPrepared(context, prepared.source, error)
    }

    let output: ReturnType<typeof validateGeneratedText>
    try {
      const parsed = prompt.parse(completion.value)
      output = validateGeneratedText(parsed, prepared.knowledge, prepared.brand, prepared.request)
    } catch (error) {
      throw await this.failPrepared(context, prepared.source, error, completion.usage)
    }
    await checkpoint(context, 80)
    await checkpoint(context, 95)
    await this.dependencies.afterProviderResultBeforeCommit?.()
    try {
      return await this.commit(context, prepared, output, completion.usage)
    } catch (error) {
      const normalized = normalizeGenerationError(error)
      if (normalized.code === 'JOB_EXECUTION_STALE') throw normalized
      throw await this.failPrepared(context, prepared.source, normalized, completion.usage)
    }
  }

  private async load(context: ProcessorContext, generationRecordId: string) {
    return this.runTransaction(systemContext(context), async (tx) => {
      await lockOwnedExecution(tx, context)
      const source = await this.dependencies.generations.getById(tx, generationRecordId) as GenerationSource | null
      validateSource(source, context)
      if (source.status !== 'SUCCEEDED') return { source }
      return { result: await linkedResult(tx, source) }
    })
  }

  private async prepare(context: ProcessorContext, initial: GenerationSource) {
    return this.runTransaction(systemContext(context), async (tx) => {
      await lockOwnedExecution(tx, context)
      const source = await this.dependencies.generations.getById(tx, initial.id) as GenerationSource | null
      validateSource(source, context)
      if (source.status === 'SUCCEEDED') return { result: await linkedResult(tx, source) }
      if (source.promptTemplateKey !== GENERATION_PROMPT_TEMPLATE_KEY
        || source.promptTemplateVersion !== GENERATION_PROMPT_TEMPLATE_VERSION) {
        throw executionError('GENERATION_TEMPLATE_MISMATCH', false)
      }
      const request = parseRequestSnapshot(source.requestSnapshot)
      const existing = await this.dependencies.generations.listInputs(tx, source.id)
      if (existing.length === 0) {
        const selected = await this.dependencies.assets.selectGenerationKnowledge(tx, request.productId)
        await this.dependencies.generations.freezeInputs(tx, {
          generationRecordId: source.id,
          knowledgeVersionIds: selected.map(({ currentVersion }) => currentVersion.id),
        })
      }
      const startedAt = source.startedAt ?? this.now()
      await this.dependencies.generations.beginProcessing(tx, {
        generationRecordId: source.id,
        generation: context.generation,
        providerKey: this.dependencies.providerKey,
        model: this.dependencies.model,
        startedAt,
      })
      const [frozen, product, brandVersion] = await Promise.all([
        tx.generationInput.findMany({
          where: { generationRecordId: source.id },
          orderBy: { ordinal: 'asc' },
          include: { knowledgeVersion: { include: { entry: { select: { dimension: true } } } } },
        }),
        tx.product.findUnique({ where: { id: request.productId }, select: { id: true, name: true } }),
        tx.brandProfileVersion.findFirst({
          where: { createdAt: { lte: startedAt } },
          orderBy: [{ createdAt: 'desc' }, { versionNumber: 'desc' }, { id: 'desc' }],
          select: { voice: true, forbiddenClaims: true, requiredDisclaimers: true, companyFacts: true },
        }),
      ])
      if (!product || frozen.length === 0) throw executionError('GENERATION_INPUT_INSUFFICIENT', false)
      const knowledge = frozen.map(({ ordinal, knowledgeVersionId, knowledgeVersion }) => ({
        ordinal,
        knowledgeVersionId,
        dimension: knowledgeVersion.entry.dimension,
        title: knowledgeVersion.title,
        body: knowledgeVersion.body,
      }))
      return {
        source: { ...source, startedAt },
        request,
        knowledge,
        brand: brandVersion ?? NEUTRAL_BRAND,
        productName: product.name,
      } satisfies PreparedGeneration
    })
  }

  private async commit(
    context: ProcessorContext,
    prepared: PreparedGeneration,
    output: ReturnType<typeof validateGeneratedText>,
    usage: LlmTokenUsage,
  ): Promise<TextGenerationJobProcessorResult> {
    return this.runTransaction(actorContext(context, prepared.source.createdById), async (tx) => {
      context.signal.throwIfAborted()
      await lockOwnedExecution(tx, context)
      context.signal.throwIfAborted()
      await this.dependencies.generations.finishProcessing(tx, {
        generationRecordId: prepared.source.id,
        generation: context.generation,
        outcome: 'SUCCEEDED',
        responseHash: hashGeneratedText(output),
        responseSnapshot: { body: output.body, citations: [...output.citations] },
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        settledUnits: CONTENT_GENERATION_QUOTA_AMOUNT,
        completedAt: this.now(),
      })
      const existing = await findLinkedVersion(tx, context.tenantId, prepared.source.id)
      if (existing) return result(prepared.source.id, existing.assetId, existing.versionNumber)

      const committed = await this.dependencies.assets.commitGeneratedText(tx, {
        tenantId: context.tenantId,
        actorId: prepared.source.createdById,
        generationRecordId: prepared.source.id,
        productId: prepared.request.productId,
        ...(prepared.request.folderId === undefined ? {} : { folderId: prepared.request.folderId }),
        ...(prepared.request.targetAssetId === undefined ? {} : {
          targetAssetId: prepared.request.targetAssetId,
          targetAssetVersion: prepared.request.targetAssetVersion!,
        }),
        title: generatedTitle(prepared.productName, prepared.request.purpose),
        body: output.body,
        language: prepared.request.language,
        channel: prepared.request.channel,
        market: prepared.request.market,
        targetRole: prepared.request.targetRole,
      })
      if (!committed.created) {
        return result(prepared.source.id, committed.asset.id, committed.version.versionNumber)
      }
      const transactionContext = actorContext(context, prepared.source.createdById)
      await this.audit.append(tx, transactionContext, {
        action: 'CONTENT_ASSET_GENERATED',
        resourceType: 'content_asset',
        resourceId: committed.asset.id,
        outcome: 'SUCCESS',
        after: {
          generationRecordId: prepared.source.id,
          assetVersionNumber: committed.version.versionNumber,
          productId: prepared.request.productId,
          purpose: prepared.request.purpose,
          responseHash: hashGeneratedText(output),
        },
      })
      await this.events.append(tx, {
        tenantId: context.tenantId,
        visibility: 'TENANT',
        name: prepared.request.targetAssetId === undefined ? 'asset.created' : 'asset.updated',
        schemaVersion: 1,
        aggregateType: 'content_asset',
        aggregateId: committed.asset.id,
        resourceVersion: committed.asset.version,
        publicPayload: {
          assetId: committed.asset.id,
          versionNumber: committed.version.versionNumber,
          status: committed.asset.status,
        },
        requestId: context.jobId,
        actorId: prepared.source.createdById,
        occurredAt: this.now(),
      })
      context.signal.throwIfAborted()
      return result(prepared.source.id, committed.asset.id, committed.version.versionNumber)
    })
  }

  private async failPrepared(
    context: ProcessorContext,
    source: GenerationSource,
    caught: unknown,
    usage?: LlmTokenUsage,
  ): Promise<Error> {
    const error = normalizeGenerationError(caught)
    await this.runTransaction(actorContext(context, source.createdById), async (tx) => {
      await lockOwnedExecution(tx, context)
      await this.dependencies.generations.finishProcessing(tx, {
        generationRecordId: source.id,
        generation: context.generation,
        outcome: 'FAILED',
        errorCode: error.code,
        ...(usage === undefined ? {} : { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }),
        settledUnits: 0n,
        completedAt: this.now(),
      })
    })
    return error
  }
}

function systemContext(context: ProcessorContext): TenantTransactionContext {
  return { tenantId: context.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: context.jobId }
}

function actorContext(context: ProcessorContext, actorId: string): TenantTransactionContext {
  return { tenantId: context.tenantId, actorId, requestId: context.jobId }
}

async function checkpoint(context: ProcessorContext, progress: number): Promise<void> {
  context.signal.throwIfAborted()
  await context.reportProgress(progress)
  context.signal.throwIfAborted()
}

async function lockOwnedExecution(tx: Prisma.TransactionClient, context: ProcessorContext): Promise<void> {
  const [owned] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM background_jobs
    WHERE tenant_id = ${context.tenantId}::uuid
      AND id = ${context.jobId}::uuid
      AND generation = ${context.generation}
      AND status = 'RUNNING'
      AND attempt_count = ${context.attemptNumber}
    FOR UPDATE
  `
  if (!owned) throw executionError('JOB_EXECUTION_STALE', false)
}

function validateSource(source: GenerationSource | null, context: ProcessorContext): asserts source is GenerationSource {
  if (!source || source.tenantId !== context.tenantId || source.backgroundJobId !== context.jobId) {
    throw executionError('GENERATION_SOURCE_INVALID', false)
  }
}

function parseRequestSnapshot(snapshot: Prisma.JsonValue) {
  const parsed = generateTextRequestSchema.safeParse(snapshot)
  if (!parsed.success) throw executionError('GENERATION_SOURCE_INVALID', false)
  return parsed.data
}

async function linkedResult(tx: Prisma.TransactionClient, source: GenerationSource) {
  const linked = await findLinkedVersion(tx, source.tenantId, source.id)
  if (!linked) throw executionError('GENERATION_INTEGRITY_ERROR', false)
  return result(source.id, linked.assetId, linked.versionNumber)
}

function findLinkedVersion(tx: Prisma.TransactionClient, tenantId: string, generationRecordId: string) {
  return tx.contentAssetVersion.findUnique({
    where: { tenantId_generationRecordId: {
      tenantId,
      generationRecordId,
    } },
    select: { assetId: true, versionNumber: true },
  })
}

function result(generationRecordId: string, assetId: string, assetVersionNumber: number): TextGenerationJobProcessorResult {
  return {
    type: 'content.generate-text.v1',
    payload: { assetId, assetVersionNumber, generationRecordId },
  }
}

function generatedTitle(productName: string, purpose: string): string {
  const labels: Readonly<Record<string, string>> = {
    VALUE_PROPOSITION: 'Value proposition',
    EMAIL: 'Email',
    LINKEDIN: 'LinkedIn',
    WHATSAPP: 'WhatsApp',
    PRODUCT_INTRODUCTION: 'Product introduction',
  }
  return Array.from(`${productName.trim()} — ${labels[purpose] ?? 'Generated copy'}`).slice(0, 240).join('')
}

function normalizeGenerationError(caught: unknown): JobExecutionError {
  if (caught instanceof JobExecutionError) return caught
  if (caught instanceof LlmProviderError) return executionError(caught.code, caught.retryable)
  if (caught instanceof GenerationOutputError) return executionError('GENERATION_OUTPUT_INVALID', false)
  if (caught instanceof GenerationPolicyError) return executionError('GENERATION_POLICY_REJECTED', false)
  if (caught instanceof GenerationPromptError) return executionError('GENERATION_INPUT_INSUFFICIENT', false)
  if (caught instanceof GenerationStoreError) {
    if (caught.code === 'GENERATION_FENCE_LOST') return executionError('JOB_EXECUTION_STALE', false)
    if (caught.code === 'GENERATION_INPUT_CONFLICT') return executionError('GENERATION_INPUT_INSUFFICIENT', false)
    return executionError(caught.code, false)
  }
  if (caught instanceof AssetStoreError) return executionError(caught.code, false)
  return executionError('UNEXPECTED_JOB_ERROR', false)
}

function executionError(code: string, retryable: boolean): JobExecutionError {
  return new JobExecutionError(code, code, retryable)
}
