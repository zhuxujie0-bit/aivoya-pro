import { productParseJobInputSchema } from '@aivoya/contracts'
import {
  KnowledgeStore,
  KnowledgeStoreError,
  withTenantTransaction,
  type ExtractionEvidenceInput,
  type ExtractionKnowledgeInput,
  type KnowledgeDimension,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'
import {
  LlmProviderError,
  StorageProviderError,
  type LlmProvider,
  type ObjectStorageProvider,
} from '@aivoya/provider-sdk'
import type { ContextPack } from '@aivoya/memory'
import { createHash, randomUUID } from 'node:crypto'

import { CORE_AGENTS } from '../agents/agent-catalog.js'
import type { AgentMemoryRuntime } from '../agents/agent-memory-runtime.js'
import type { AgentRunPipeline } from '../agents/agent-run-pipeline.js'
import {
  XIWEI_MEMORY_PROFILE_DIGEST,
  XIWEI_MEMORY_PROFILE_VERSION,
} from '../agents/xiwei-memory-registration.js'
import { DocumentExtractorRegistry } from '../extractors/extractor-registry.js'
import {
  DocumentExtractionError,
  type DirectSourceLocator,
  type ExtractedSegment,
  type SourceLocator,
} from '../extractors/extractor.types.js'
import { JobExecutionError } from './job-errors.js'
import type {
  JobProcessor,
  ProcessorContext,
  ProductParseJobProcessorResult,
} from './job-processor.js'
import { extractImageEvidence, type ImageEvidenceProvider } from './image-evidence.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'
const dimensions = new Set<KnowledgeDimension>([
  'FACTS', 'ADVANTAGES', 'BENEFITS', 'ROLES', 'SCENARIOS', 'LIMITS', 'CREDIBILITY',
])

type TransactionRunner = typeof withTenantTransaction
type Extractor = Pick<DocumentExtractorRegistry, 'extract'>
type KnowledgeCommitter = Pick<KnowledgeStore, 'commitExtraction'>

type ModelEvidence = Readonly<{ segmentId: string; confidence: number }>
type ModelEntry = Readonly<{
  dimension: KnowledgeDimension
  title: string
  body: string
  confidence: number
  evidence: readonly ModelEvidence[]
}>
type XiweiDecisionTrace = NonNullable<ProductParseJobProcessorResult['decisionTrace']>[number]
type ModelExtraction = Readonly<{
  entries: readonly ModelEntry[]
  decisionTrace: readonly XiweiDecisionTrace[]
}>

type ParseSource = Readonly<{
  id: string
  tenantId: string
  productId: string
  productFileId: string
  backgroundJobId: string
  requestedById: string
  product: Readonly<{ name: string; description: string | null }>
  productFile: Readonly<{
    id: string
    productId: string
    objectKey: string
    mimeType: string
    status: 'READY' | 'PROCESSING' | 'PARSED' | 'FAILED' | 'DELETED'
    deletedAt: Date | null
  }>
}>

export type ProductParseProcessorResult = ProductParseJobProcessorResult

export type ProductParseProcessorDependencies = Readonly<{
  storage: ObjectStorageProvider
  extractors: Extractor
  llm: LlmProvider
  knowledgeStore?: KnowledgeCommitter
  runTransaction?: TransactionRunner
  afterProviderResultBeforeCommit?: () => Promise<void>
  memoryRuntime?: Pick<AgentMemoryRuntime, 'prepare'>
  runPipeline?: Pick<AgentRunPipeline, 'start' | 'captureContext' | 'complete' | 'load'>
  providerProvenance?: Readonly<{ providerKey: string; model: string; adapterVersion: string }>
  visionProvider?: ImageEvidenceProvider
}>

export class ProductParseProcessor implements JobProcessor {
  private readonly storage: ObjectStorageProvider
  private readonly extractors: Extractor
  private readonly llm: LlmProvider
  private readonly knowledgeStore: KnowledgeCommitter
  private readonly runTransaction: TransactionRunner
  private readonly afterProviderResultBeforeCommit: () => Promise<void>
  private readonly memoryRuntime: Pick<AgentMemoryRuntime, 'prepare'> | undefined
  private readonly runPipeline: Pick<AgentRunPipeline, 'start' | 'captureContext' | 'complete' | 'load'> | undefined
  private readonly providerProvenance: ProductParseProcessorDependencies['providerProvenance']
  private readonly visionProvider: ImageEvidenceProvider | undefined

  constructor(dependencies: ProductParseProcessorDependencies) {
    this.storage = dependencies.storage
    this.extractors = dependencies.extractors
    this.llm = dependencies.llm
    this.knowledgeStore = dependencies.knowledgeStore ?? new KnowledgeStore()
    this.runTransaction = dependencies.runTransaction ?? withTenantTransaction
    this.afterProviderResultBeforeCommit = dependencies.afterProviderResultBeforeCommit
      ?? (async () => undefined)
    this.memoryRuntime = dependencies.memoryRuntime
    this.runPipeline = dependencies.runPipeline
    this.providerProvenance = dependencies.providerProvenance
    this.visionProvider = dependencies.visionProvider
  }

  async execute(rawInput: unknown, context: ProcessorContext): Promise<ProductParseProcessorResult> {
    const input = productParseJobInputSchema.safeParse(rawInput)
    if (!input.success) throw new JobExecutionError('JOB_INPUT_INVALID', 'JOB_INPUT_INVALID', false)

    const systemContext = transactionContext(context, SYSTEM_ACTOR_ID)
    let source: ParseSource | undefined
    let agentRun: Awaited<ReturnType<NonNullable<typeof this.runPipeline>['start']>> | undefined
    try {
      source = await this.runTransaction(systemContext, async (tx) => {
        const found = await tx.parseJob.findUnique({
          where: { id: input.data.parseJobId },
          include: {
            productFile: true,
            product: { select: { name: true, description: true } },
          },
        }) as ParseSource | null
        validateSource(found, context)
        await tx.productFile.updateMany({
          where: { id: found.productFileId, status: { in: ['READY', 'FAILED', 'PROCESSING'] } },
          data: { status: 'PROCESSING' },
        })
        return found
      })
      if (this.runPipeline) {
        const runKey = jobRunKey(context)
        try {
          agentRun = await this.runPipeline.load(runKey, context.tenantId) ?? await this.runPipeline.start({
            id: randomUUID(), tenantId: context.tenantId, agentId: CORE_AGENTS.xiwei.id,
            actorId: source.requestedById, runKey, chainId: context.jobId,
            jobId: context.jobId, jobGeneration: context.generation,
            jobAttemptNumber: context.attemptNumber, taskId: context.jobId,
            entityType: 'product', entityId: source.productId,
            goal: 'Extract evidence-grounded product knowledge from the current product document.',
            profileVersion: XIWEI_MEMORY_PROFILE_VERSION,
            profileDigest: XIWEI_MEMORY_PROFILE_DIGEST,
            tuningVersion: '1.0.0', runtimeVersion: 'agent-run-journal-v1', startedAt: new Date(),
            inputRefs: [{
              kind: 'product-file', id: source.productFileId,
              contentHash: hashReference({
                objectKey: source.productFile.objectKey, mimeType: source.productFile.mimeType,
                status: source.productFile.status,
              }),
              capturedAt: new Date().toISOString(),
            }],
          })
        } catch {
          // Run journaling is an observability boundary and cannot block product parsing.
        }
      }

      context.signal.throwIfAborted()
      await context.reportProgress(5)
      const providerContext = {
        tenantId: context.tenantId,
        requestId: context.jobId,
        signal: context.signal,
      }
      const stream = await this.storage.getObject({ key: source.productFile.objectKey }, providerContext)
      await context.reportProgress(25)
      const document = await this.extractors.extract({
        verifiedMimeType: source.productFile.mimeType,
        stream,
      }, context.signal)
      if (document.visuals !== undefined && this.visionProvider === undefined) {
        throw new JobExecutionError('PRODUCT_VISION_PROVIDER_REQUIRED', 'PRODUCT_VISION_PROVIDER_REQUIRED', false)
      }
      const visualEvidence = document.visuals === undefined
        ? undefined
        : await extractImageEvidence(this.visionProvider!, document.visuals, providerContext)
      const visualSegments = visualEvidence?.segments ?? []
      const evidenceSegments = document.visuals === undefined
        ? document.segments
        : [
            ...document.segments.filter((segment) => segment.locator.type !== 'METADATA'),
            ...visualSegments,
          ]
      if (evidenceSegments.length === 0) invalidEvidence()

      await context.reportProgress(45)
      const memory = await this.prepareMemory(source, evidenceSegments, context)
      if (agentRun) {
        try {
          await this.runPipeline!.captureContext(agentRun, memory)
        } catch {
          // Context capture degrades independently from the business task.
        }
      }
      const completionInput = structuredCompletionInput(source.product, evidenceSegments, memory)
      await context.reportProgress(60)
      const completion = await this.llm.completeStructured(completionInput, providerContext)

      await context.reportProgress(85)
      const modelExtraction = parseModelExtraction(completion.value)
      validateDecisionTrace(modelExtraction.decisionTrace, memory, evidenceSegments)
      const entries = groundedEntries(modelExtraction, evidenceSegments)

      await this.afterProviderResultBeforeCommit()
      await context.reportProgress(95)
      context.signal.throwIfAborted()
      const actorContext = transactionContext(context, source.requestedById)
      const committed = await this.runTransaction(actorContext, async (tx) => {
        context.signal.throwIfAborted()
        const owned = await lockOwnedExecution(tx, context)
        context.signal.throwIfAborted()
        if (!owned) throw new JobExecutionError('JOB_EXECUTION_STALE', 'JOB_EXECUTION_STALE', false)
        context.signal.throwIfAborted()
        const result = await this.knowledgeStore.commitExtraction(tx, actorContext, {
          parseJobId: source!.id,
          productId: source!.productId,
          productFileId: source!.productFileId,
          ...(agentRun === undefined ? {} : { sourceAgentRunId: agentRun.id }),
          entries,
        })
        context.signal.throwIfAborted()
        return result
      })
      if (agentRun) {
        await this.safeCompleteRun(agentRun, {
          status: 'SUCCEEDED', outcome: 'SUCCESS', signals: {},
          outputRefs: [{
            kind: 'product', id: committed.productId,
            contentHash: hashReference({
              productId: committed.productId, productFileId: committed.productFileId,
              knowledgeVersionCount: committed.knowledgeVersionCount,
            }),
            capturedAt: new Date().toISOString(),
          }],
        })
      }
      return {
        type: 'product.parse.v1',
        ...(modelExtraction.decisionTrace.length === 0 ? {} : { decisionTrace: modelExtraction.decisionTrace }),
        payload: {
          productId: committed.productId,
          productFileId: committed.productFileId,
          knowledgeVersionCount: committed.knowledgeVersionCount,
          ...(this.providerProvenance === undefined ? {} : { providerProvenance: this.providerProvenance }),
          ...(visualEvidence === undefined ? {} : { visionProvenance: visualEvidence.provenance }),
        },
      }
    } catch (caught) {
      const normalized = normalizeError(caught)
      if (source && shouldMarkFailed(normalized, context)) {
        await this.markFailed(transactionContext(context, source.requestedById), source.productFileId, context)
      }
      if (agentRun) {
        await this.safeCompleteRun(agentRun, {
          status: 'FAILED', outcome: 'FAILURE', outputRefs: [], signals: {},
          error: safeRunError(normalized),
        })
      }
      throw normalized
    }
  }

  private async safeCompleteRun(
    run: Awaited<ReturnType<NonNullable<typeof this.runPipeline>['start']>>,
    terminal: Parameters<AgentRunPipeline['complete']>[1],
  ): Promise<void> {
    try {
      await this.runPipeline?.complete(run, terminal)
    } catch {
      // Journal/Reflection is post-run observability and cannot replace business success or failure.
    }
  }

  private prepareMemory(
    source: ParseSource,
    segments: readonly ExtractedSegment[],
    context: ProcessorContext,
  ): Promise<ContextPack> {
    if (!this.memoryRuntime) {
      return Promise.resolve(emptyContextPack(source, context))
    }
    return this.memoryRuntime.prepare({
      tenantId: context.tenantId,
      agentId: CORE_AGENTS.xiwei.id,
      actorId: source.requestedById,
      requestId: context.jobId,
      taskId: context.jobId,
      entity: { type: 'product', id: source.productId },
      goal: 'Extract evidence-grounded product knowledge from the current product document.',
      query: [source.product.name, source.product.description, ...segments.slice(0, 20).map(({ text }) => text)]
        .filter(Boolean).join('\n').slice(0, 4_000),
      workingMemory: ['Only current-document segment IDs are valid citations for product conclusions.'],
      maxTokens: 2_048,
      maxMemoryItems: 8,
    })
  }

  private async markFailed(
    context: TenantTransactionContext,
    productFileId: string,
    execution: ProcessorContext,
  ): Promise<void> {
    await this.runTransaction(context, async (tx) => {
      if (!await lockOwnedExecution(tx, execution)) return
      await tx.productFile.updateMany({
        where: { id: productFileId, status: 'PROCESSING' },
        data: { status: 'FAILED' },
      })
    })
  }
}

function jobRunKey(context: ProcessorContext): string {
  return `job:${context.jobId}:${context.generation}:${context.attemptNumber}`
}

function hashReference(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function safeRunError(value: unknown): Readonly<{ code: string; message: string }> {
  if (value instanceof JobExecutionError
    || value instanceof LlmProviderError || value instanceof StorageProviderError
    || value instanceof KnowledgeStoreError) {
    return { code: value.code, message: value.message.slice(0, 1_000) }
  }
  return { code: 'UNEXPECTED_JOB_ERROR', message: 'Job execution failed' }
}

function transactionContext(context: ProcessorContext, actorId: string): TenantTransactionContext {
  return { tenantId: context.tenantId, actorId, requestId: context.jobId }
}

async function lockOwnedExecution(tx: Prisma.TransactionClient, context: ProcessorContext): Promise<boolean> {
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
  return owned !== undefined
}

function validateSource(source: ParseSource | null, context: ProcessorContext): asserts source is ParseSource {
  if (!source
    || source.tenantId !== context.tenantId
    || source.backgroundJobId !== context.jobId
    || source.productFile.id !== source.productFileId
    || source.productFile.productId !== source.productId
    || source.productFile.status === 'DELETED'
    || source.productFile.deletedAt !== null) {
    throw new JobExecutionError('PRODUCT_PARSE_SOURCE_INVALID', 'PRODUCT_PARSE_SOURCE_INVALID', false)
  }
}

function structuredCompletionInput(
  product: ParseSource['product'],
  segments: readonly ExtractedSegment[],
  memory: ContextPack,
) {
  const recalled = uniqueSourceMemories(memory.memories)
  return {
    schemaName: 'product_knowledge_extraction_v1',
    jsonSchema: knowledgeExtractionSchema(recalled.map(({ sourceRecordId }) => sourceRecordId)),
    messages: [
      {
        role: 'system' as const,
        content: [
          'Extract only product knowledge grounded in currentEvidenceSegments.',
          'Cite every entry with one or more current segment IDs.',
          'Historical Experience may change which checks you perform, but it is never Evidence and must never supply a product value.',
          'Report only bounded decisionTrace checks; do not provide chain-of-thought.',
        ].join(' '),
      },
      {
        role: 'user' as const,
        content: JSON.stringify({
          product: {
            name: product.name,
            description: product.description?.slice(0, 4000) ?? null,
          },
          currentEvidenceSegments: segments.map(({ id, text }) => ({ id, text })),
          historicalExperienceGuidance: recalled.map((item) => ({
            memoryId: item.sourceRecordId,
            sourceEventId: item.sourceEventId ?? null,
            guidance: item.text,
          })),
        }),
      },
    ],
    parse: parseModelExtraction,
  }
}

const KNOWLEDGE_EXTRACTION_JSON_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['entries', 'decisionTrace'],
  properties: {
    entries: {
      type: 'array',
      minItems: 1,
      maxItems: 1000,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['dimension', 'title', 'body', 'confidence', 'evidence'],
        properties: {
          dimension: { type: 'string', enum: [...dimensions] },
          title: { type: 'string', minLength: 1, maxLength: 240 },
          body: { type: 'string', minLength: 1, maxLength: 20_000 },
          confidence: { type: 'integer', minimum: 0, maximum: 100 },
          evidence: {
            type: 'array',
            minItems: 1,
            maxItems: 1000,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['segmentId', 'confidence'],
              properties: {
                segmentId: { type: 'string', pattern: '^(?:segment|visual-segment)-[0-9]{6}$' },
                confidence: { type: 'integer', minimum: 0, maximum: 100 },
              },
            },
          },
        },
      },
    },
    decisionTrace: {
      type: 'array',
      maxItems: 100,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'field', 'appliedMemoryIds', 'evidenceSegmentIds', 'outcome'],
        properties: {
          kind: { type: 'string', enum: ['TOLERANCE_EVIDENCE_CONFIRMATION'] },
          field: { type: 'string', minLength: 1, maxLength: 240 },
          appliedMemoryIds: {
            type: 'array', minItems: 1, maxItems: 20,
            items: { type: 'string', pattern: '^[0-9a-fA-F-]{36}$' },
          },
          evidenceSegmentIds: {
            type: 'array', minItems: 1, maxItems: 100,
            items: { type: 'string', pattern: '^(?:segment|visual-segment)-[0-9]{6}$' },
          },
          outcome: { type: 'string', enum: ['CONFIRMED', 'UNCONFIRMED'] },
        },
      },
    },
  },
})

function knowledgeExtractionSchema(memoryIds: readonly string[]) {
  return {
    ...KNOWLEDGE_EXTRACTION_JSON_SCHEMA,
    properties: {
      ...KNOWLEDGE_EXTRACTION_JSON_SCHEMA.properties,
      decisionTrace: {
        ...KNOWLEDGE_EXTRACTION_JSON_SCHEMA.properties.decisionTrace,
        maxItems: memoryIds.length === 0 ? 0 : Math.min(memoryIds.length, 100),
        items: {
          ...KNOWLEDGE_EXTRACTION_JSON_SCHEMA.properties.decisionTrace.items,
          properties: {
            ...KNOWLEDGE_EXTRACTION_JSON_SCHEMA.properties.decisionTrace.items.properties,
            appliedMemoryIds: {
              ...KNOWLEDGE_EXTRACTION_JSON_SCHEMA.properties.decisionTrace.items.properties.appliedMemoryIds,
              items: { type: 'string', enum: [...memoryIds] },
            },
          },
        },
      },
    },
  }
}

function parseModelExtraction(value: unknown): ModelExtraction {
  if (!isRecord(value)
    || (!hasExactKeys(value, ['entries']) && !hasExactKeys(value, ['entries', 'decisionTrace']))
    || !Array.isArray(value.entries)
    || value.entries.length < 1 || value.entries.length > 1000) invalidEvidence()
  const entries = value.entries.map((candidate): ModelEntry => {
    if (!isRecord(candidate)) invalidEvidence()
    const allowed = ['dimension', 'title', 'body', 'confidence', 'evidence']
    if (!hasExactKeys(candidate, allowed)
      || typeof candidate.dimension !== 'string' || !dimensions.has(candidate.dimension as KnowledgeDimension)
      || typeof candidate.title !== 'string' || candidate.title.trim().length < 1 || candidate.title.trim().length > 240
      || typeof candidate.body !== 'string' || candidate.body.trim().length < 1 || candidate.body.trim().length > 20_000
      || !validConfidence(candidate.confidence)
      || !Array.isArray(candidate.evidence) || candidate.evidence.length < 1 || candidate.evidence.length > 1000) {
      invalidEvidence()
    }
    const evidence = candidate.evidence.map((item): ModelEvidence => {
      if (!isRecord(item) || !hasExactKeys(item, ['segmentId', 'confidence'])
        || typeof item.segmentId !== 'string' || !validConfidence(item.confidence)) invalidEvidence()
      return { segmentId: item.segmentId, confidence: item.confidence }
    })
    return {
      dimension: candidate.dimension as KnowledgeDimension,
      title: candidate.title,
      body: candidate.body,
      confidence: candidate.confidence as number,
      evidence,
    }
  })
  const decisionTrace = value.decisionTrace === undefined
    ? []
    : parseDecisionTrace(value.decisionTrace)
  return { entries, decisionTrace }
}

function parseDecisionTrace(value: unknown): readonly XiweiDecisionTrace[] {
  if (!Array.isArray(value) || value.length > 100) invalidEvidence()
  return value.map((candidate): XiweiDecisionTrace => {
    if (!isRecord(candidate)
      || !hasExactKeys(candidate, ['kind', 'field', 'appliedMemoryIds', 'evidenceSegmentIds', 'outcome'])
      || candidate.kind !== 'TOLERANCE_EVIDENCE_CONFIRMATION'
      || typeof candidate.field !== 'string' || candidate.field.trim().length < 1 || candidate.field.trim().length > 240
      || !stringArray(candidate.appliedMemoryIds, 1, 20)
      || !stringArray(candidate.evidenceSegmentIds, 1, 100)
      || (candidate.outcome !== 'CONFIRMED' && candidate.outcome !== 'UNCONFIRMED')) invalidEvidence()
    return {
      kind: candidate.kind,
      field: candidate.field.trim(),
      appliedMemoryIds: candidate.appliedMemoryIds,
      evidenceSegmentIds: candidate.evidenceSegmentIds,
      outcome: candidate.outcome,
    }
  })
}

function validateDecisionTrace(
  trace: readonly XiweiDecisionTrace[],
  memory: ContextPack,
  segments: readonly ExtractedSegment[],
): void {
  const availableMemories = new Set(memory.memories.map(({ sourceRecordId }) => sourceRecordId))
  const currentSegments = new Set(segments.map(({ id }) => id))
  for (const check of trace) {
    if (check.appliedMemoryIds.some((id) => !availableMemories.has(id))
      || check.evidenceSegmentIds.some((id) => !currentSegments.has(id))) invalidEvidence()
  }
}

function groundedEntries(
  extraction: ModelExtraction,
  segments: readonly ExtractedSegment[],
): readonly ExtractionKnowledgeInput[] {
  const byId = new Map(segments.map((segment) => [segment.id, segment]))
  return extraction.entries.map((entry) => ({
    dimension: entry.dimension,
    title: entry.title,
    body: entry.body,
    confidence: entry.confidence,
    evidence: entry.evidence.map(({ segmentId, confidence }) => {
      const segment = byId.get(segmentId)
      if (!segment) invalidEvidence()
      return {
        locator: evidenceLocator(segment.locator),
        excerpt: segment.text.slice(0, 4000),
        confidence,
      }
    }),
  }))
}

function evidenceLocator(locator: SourceLocator): ExtractionEvidenceInput['locator'] {
  if (locator.type === 'ARCHIVE_ENTRY') {
    return { type: 'ARCHIVE_ENTRY', path: locator.path, locator: directEvidenceLocator(locator.locator) }
  }
  return directEvidenceLocator(locator)
}

function directEvidenceLocator(
  locator: DirectSourceLocator,
): Exclude<ExtractionEvidenceInput['locator'], { type: 'ARCHIVE_ENTRY' }> {
  switch (locator.type) {
    case 'PAGE': return { type: 'PAGE', pageNumber: locator.pageNumber }
    case 'PARAGRAPH': return { type: 'PARAGRAPH', paragraphNumber: locator.paragraphNumber }
    case 'TABLE': return { type: 'TABLE', tableNumber: locator.tableNumber }
    case 'SLIDE': return { type: 'SLIDE', slideNumber: locator.slideNumber }
    case 'CELL': return { type: 'SHEET_CELL', sheetName: locator.sheetName, cellRange: locator.cell }
    case 'TEXT':
    case 'ROW':
    case 'METADATA':
    case 'VISUAL': return { type: 'WHOLE_FILE' }
  }
}

function normalizeError(caught: unknown): unknown {
  if (caught instanceof JobExecutionError
    || caught instanceof LlmProviderError
    || caught instanceof StorageProviderError
    || caught instanceof KnowledgeStoreError) return caught
  if (caught instanceof DocumentExtractionError) {
    return new JobExecutionError(`PARSE_${caught.code}`, `PARSE_${caught.code}`, false)
  }
  return caught
}

function shouldMarkFailed(caught: unknown, context: ProcessorContext): boolean {
  if (caught instanceof KnowledgeStoreError) return true
  if (caught instanceof JobExecutionError && caught.code === 'JOB_EXECUTION_STALE') return false
  if (caught instanceof JobExecutionError
    || caught instanceof LlmProviderError
    || caught instanceof StorageProviderError) {
    return !caught.retryable || context.attemptNumber >= context.maxAttempts
  }
  return false
}

function invalidEvidence(): never {
  throw new JobExecutionError('PARSE_INVALID_EVIDENCE', 'PARSE_INVALID_EVIDENCE', false)
}

function validConfidence(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value)
  return keys.length === expected.length && expected.every((key) => Object.hasOwn(value, key))
}

function stringArray(value: unknown, minimum: number, maximum: number): value is string[] {
  return Array.isArray(value) && value.length >= minimum && value.length <= maximum
    && value.every((item) => typeof item === 'string' && item.trim().length > 0)
}

function uniqueSourceMemories(memories: ContextPack['memories']): ContextPack['memories'] {
  const bySource = new Map<string, ContextPack['memories'][number]>()
  for (const memory of memories) {
    const existing = bySource.get(memory.sourceRecordId)
    if (!existing || existing.score < memory.score) bySource.set(memory.sourceRecordId, memory)
  }
  return [...bySource.values()]
}

function emptyContextPack(source: ParseSource, context: ProcessorContext): ContextPack {
  return {
    tenantId: context.tenantId,
    agentId: CORE_AGENTS.xiwei.id,
    taskId: context.jobId,
    entity: { type: 'product', id: source.productId },
    goal: 'Extract evidence-grounded product knowledge from the current product document.',
    workingMemory: ['Only current-document segment IDs are valid citations for product conclusions.'],
    businessFacts: [],
    memories: [],
    estimatedTokens: 64,
    maxTokens: 2_048,
  }
}
