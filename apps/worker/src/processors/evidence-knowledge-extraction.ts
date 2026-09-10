import type {
  KnowledgeStore,
  DirectKnowledgeEvidenceLocator,
  ExtractionKnowledgeInput,
  KnowledgeDimension,
  KnowledgeEvidenceLocator,
  Prisma,
  TenantTransactionContext,
} from '@aivoya/database'
import type { LlmProvider, ProviderExecutionContext } from '@aivoya/provider-sdk'

import { randomUUID } from 'node:crypto'

import type { ProductEvidenceBlock } from './product-evidence.processor.js'

const KNOWLEDGE_DIMENSIONS = Object.freeze([
  'FACTS', 'ADVANTAGES', 'BENEFITS', 'ROLES', 'SCENARIOS', 'LIMITS', 'CREDIBILITY',
] as const)
const dimensions = new Set<KnowledgeDimension>(KNOWLEDGE_DIMENSIONS)
const EXTRACTABLE_CATEGORIES = new Set<ProductEvidenceBlock['category']>([
  'EXTRACTED_TEXT',
  'EXTRACTED_TABLE',
  'OCR_TRANSCRIPT',
  'MACHINE_VISUAL_OBSERVATION',
])
const MAX_EVIDENCE_BLOCKS = 120

type KnowledgeCommitter = Pick<KnowledgeStore, 'commitExtraction'>
type EvidenceKnowledgeTransactionRunner = <T>(
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>

type ModelEvidence = Readonly<{ segmentId: string; confidence: number }>
type ModelEntry = Readonly<{
  dimension: KnowledgeDimension
  title: string
  body: string
  confidence: number
  evidence: readonly ModelEvidence[]
}>
type ModelExtraction = Readonly<{ entries: readonly ModelEntry[] }>

export type EvidenceKnowledgeExtractionDependencies = Readonly<{
  /** 未配置 LLM 时保持 v2 原有的 deterministic-only 行为。 */
  llm?: LlmProvider
  committer: KnowledgeCommitter
  runTransaction: EvidenceKnowledgeTransactionRunner
}>

export type EvidenceKnowledgeExtractionInput = Readonly<{
  tenantId: string
  productId: string
  productFileId: string
  parseJobId: string
  actorId: string
  requestId: string
  signal: AbortSignal
  productName?: string
  productDescription?: string | null
  blocks: readonly Pick<ProductEvidenceBlock, 'sourceBlockId' | 'category' | 'locator' | 'text'>[]
}>

export type EvidenceKnowledgeExtractionResult =
  | Readonly<{ status: 'SKIPPED'; reason: 'LLM_UNAVAILABLE' | 'NO_ELIGIBLE_BLOCKS' }>
  | Readonly<{ status: 'COMMITTED'; knowledgeVersionCount: number; replayed: boolean }>
  | Readonly<{ status: 'FAILED'; errorCode: string }>

const KNOWLEDGE_EXTRACTION_JSON_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['entries'],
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
          dimension: { type: 'string', enum: [...KNOWLEDGE_DIMENSIONS] },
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
                // v2 的引用 ID 来自 deterministic evidence snapshot，而不是 v1 的 segment-xxxxxx。
                segmentId: { type: 'string', minLength: 1, maxLength: 256 },
                confidence: { type: 'integer', minimum: 0, maximum: 100 },
              },
            },
          },
        },
      },
    },
  },
})

/**
 * 在硬 evidence 已经落盘之后，异步边界内做知识提炼。知识写入失败只能影响知识结果，
 * 不能回滚或改写已经成功的 evidence 快照，因此这里把 LLM 与 commit 都包在失败隔离里。
 */
export async function extractKnowledgeFromEvidence(
  deps: EvidenceKnowledgeExtractionDependencies,
  input: EvidenceKnowledgeExtractionInput,
): Promise<EvidenceKnowledgeExtractionResult> {
  if (!deps.llm) {
    // 跳过和失败对客户是同一个结果：资料显示已解析，知识点却是 0。此前这条路径
    // 一个字都不留，运维无从区分「没配模型」和「模型答不出来」。
    process.stdout.write(`${JSON.stringify({
      event: 'evidence_knowledge_extraction_skipped',
      parseJobId: input.parseJobId,
      reason: 'LLM_UNAVAILABLE',
    })}\n`)
    return { status: 'SKIPPED', reason: 'LLM_UNAVAILABLE' }
  }

  const eligible = input.blocks
    .filter((block) => EXTRACTABLE_CATEGORIES.has(block.category) && block.text.trim().length > 0)
  // 大文档稳健化：单块截断 + 总输入预算（优先保结构化文本，其次机器观察），
  // 避免整段原文冲爆模型上下文导致 LLM_INVALID_RESPONSE。
  // 按信息密度选块：长文本优先（碎渣表格单元格几十字符的排后），类别只作次级排序。
  const categoryRank = (c: string) => (c === 'EXTRACTED_TEXT' || c === 'EXTRACTED_TABLE' ? 0 : 1)
  const prioritized = [...eligible]
    .sort((a, b) => categoryRank(a.category) - categoryRank(b.category) || b.text.length - a.text.length)
    .slice(0, MAX_EVIDENCE_BLOCKS)
  const blocks: typeof prioritized = []
  let budget = 60_000
  for (const block of prioritized) {
    if (budget <= 0) break
    const text = block.text.length > 800 ? block.text.slice(0, 800) : block.text
    blocks.push({ ...block, text })
    budget -= text.length
  }
  if (blocks.length === 0) return { status: 'SKIPPED', reason: 'NO_ELIGIBLE_BLOCKS' }

  try {
    input.signal.throwIfAborted()
    const providerContext: ProviderExecutionContext = {
      tenantId: input.tenantId,
      requestId: input.requestId,
      signal: input.signal,
    }
    const completion = await deps.llm.completeStructured<ModelExtraction>({
      schemaName: 'product_knowledge_extraction_v2',
      jsonSchema: KNOWLEDGE_EXTRACTION_JSON_SCHEMA,
      messages: [
        {
          role: 'system',
          content: [
            'Extract only product knowledge grounded in currentEvidenceSegments.',
            'Produce at most 24 entries, and at most 12 of them may use the FACTS dimension.',
            'dimension MUST be exactly one of: FACTS, ADVANTAGES, BENEFITS, ROLES, SCENARIOS, LIMITS, CREDIBILITY (uppercase English enum, never any other value).',
            'Walk the six non-FACTS dimensions one at a time and ask whether the evidence supports that dimension, rather than filling the entry budget in whatever order the evidence happens to be ordered. A dimension the evidence genuinely does not cover must stay empty — leaving it empty is the correct answer and is never a reason to invent, restate a FACTS entry under another dimension, or stretch a weak reading.',
            'title is written in Chinese for the end user.',
            'body MUST contain exactly two parts in this exact structure: first a Chinese factual statement (a plain sentence, no more than 400 Chinese characters), then a line break, then the literal marker "[EN] " followed by one complete, grammatical English sentence that states the exact same fact.',
            'The English sentence after "[EN] " will later be quoted verbatim, word-for-word, by a downstream script generator, so it must be a fully readable standalone sentence ending with proper punctuation ("." "!" or "?"), written in plain factual language with no marketing adjectives (never use guaranteed, certified, best, or leading, or any grammatical variant), and it must NOT introduce any number, unit, certification, capability, customer, or claim that is not already present in the Chinese statement — the English sentence is a faithful translation, not an elaboration.',
            'Cite every entry with one or more current segment IDs as evidence.',
            'Do not infer values that are not present in the supplied evidence.',
          ].join(' '),
        },
        {
          role: 'user',
          content: JSON.stringify({
            product: {
              name: input.productName ?? '',
              description: input.productDescription?.slice(0, 4000) ?? null,
            },
            currentEvidenceSegments: blocks.map(({ sourceBlockId, text }) => ({ id: sourceBlockId, text })),
          }),
        },
      ],
      parse: parseModelExtraction,
    }, providerContext)

    const extraction = parseModelExtraction(completion.value)
    const byId = new Map(blocks.map((block) => [block.sourceBlockId, block]))
    const entries = groundedEntries(extraction.entries, byId)
    const transactionContext = {
      tenantId: input.tenantId,
      actorId: input.actorId,
      // 审计与租户事务要求 requestId 为 UUID；调用方传来的 jobId 若非 UUID 则退化为随机 UUID。
      requestId: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(input.requestId)
        ? input.requestId
        : randomUUID(),
    } satisfies TenantTransactionContext
    const committed = await deps.runTransaction(transactionContext, (tx) => deps.committer.commitExtraction(
      tx,
      transactionContext,
      {
        parseJobId: input.parseJobId,
        productId: input.productId,
        productFileId: input.productFileId,
        entries,
      },
    ))
    return {
      status: 'COMMITTED',
      knowledgeVersionCount: committed.knowledgeVersionCount,
      replayed: committed.replayed,
    }
  } catch (caught) {
    const errorCode = extractionErrorCode(caught)
    // 这是 evidence 成功后的 best-effort 阶段，日志必须可检索但不应泄露模型输出或原文。
    process.stdout.write(`${JSON.stringify({
      event: 'evidence_knowledge_extraction_failed',
      parseJobId: input.parseJobId,
      errorCode,
    })}\n`)
    return { status: 'FAILED', errorCode }
  }
}

function parseModelExtraction(value: unknown): ModelExtraction {
  if (!isRecord(value) || !hasExactKeys(value, ['entries']) || !Array.isArray(value.entries)
    || value.entries.length < 1 || value.entries.length > 1000) {
    throw new KnowledgeExtractionError('KNOWLEDGE_EXTRACTION_INVALID')
  }
  return {
    entries: value.entries.map((candidate) => {
      if (!isRecord(candidate)
        || !hasExactKeys(candidate, ['dimension', 'title', 'body', 'confidence', 'evidence'])
        || typeof candidate.dimension !== 'string'
        || !dimensions.has(candidate.dimension as KnowledgeDimension)
        || typeof candidate.title !== 'string'
        || candidate.title.trim().length < 1
        || candidate.title.trim().length > 240
        || typeof candidate.body !== 'string'
        || candidate.body.trim().length < 1
        || candidate.body.trim().length > 20_000
        || !validConfidence(candidate.confidence)
        || !Array.isArray(candidate.evidence)
        || candidate.evidence.length < 1
        || candidate.evidence.length > 1000) {
        throw new KnowledgeExtractionError('KNOWLEDGE_EXTRACTION_INVALID')
      }
      return {
        dimension: candidate.dimension as KnowledgeDimension,
        title: candidate.title,
        body: candidate.body,
        confidence: candidate.confidence,
        evidence: candidate.evidence.map((item) => {
          if (!isRecord(item) || !hasExactKeys(item, ['segmentId', 'confidence'])
            || typeof item.segmentId !== 'string' || item.segmentId.trim().length < 1
            || item.segmentId.length > 256 || !validConfidence(item.confidence)) {
            throw new KnowledgeExtractionError('KNOWLEDGE_EXTRACTION_INVALID')
          }
          return { segmentId: item.segmentId, confidence: item.confidence }
        }),
      }
    }),
  }
}

function groundedEntries(
  modelEntries: readonly ModelEntry[],
  byId: ReadonlyMap<string, EvidenceKnowledgeExtractionInput['blocks'][number]>,
): readonly ExtractionKnowledgeInput[] {
  // 模型偶尔会幻写引用 ID：无效引用剔除；一个条目至少要留下一条真实引用才可入库，
  // 否则整条丢弃（宁缺毋假）。全部条目都无有效引用时按无产出处理。
  const entries: ExtractionKnowledgeInput[] = []
  for (const entry of modelEntries) {
    const evidence = entry.evidence.flatMap(({ segmentId, confidence }) => {
      const block = byId.get(segmentId)
      if (!block) return []
      return [{
        locator: knowledgeLocator(block.locator),
        excerpt: block.text.slice(0, 500),
        confidence,
      }]
    })
    if (evidence.length === 0) continue
    entries.push({
      dimension: entry.dimension,
      title: entry.title,
      body: entry.body,
      confidence: entry.confidence,
      evidence,
    })
  }
  if (entries.length === 0) throw new KnowledgeExtractionError('KNOWLEDGE_EXTRACTION_EVIDENCE_NOT_FOUND')
  return entries
}

type EvidenceBlockLocator = ProductEvidenceBlock['locator']
type ArchiveEntryEvidenceBlockLocator = Extract<EvidenceBlockLocator, { type: 'ARCHIVE_ENTRY' }>
type DirectEvidenceBlockLocator = Exclude<EvidenceBlockLocator, ArchiveEntryEvidenceBlockLocator>

function knowledgeLocator(locator: EvidenceBlockLocator): KnowledgeEvidenceLocator {
  if (locator.type === 'ARCHIVE_ENTRY') {
    return {
      type: 'ARCHIVE_ENTRY',
      path: locator.path,
      locator: directKnowledgeLocator(locator.locator),
    }
  }
  return directKnowledgeLocator(locator)
}

function directKnowledgeLocator(locator: DirectEvidenceBlockLocator): DirectKnowledgeEvidenceLocator {
  switch (locator.type) {
    case 'PAGE': return { type: 'PAGE', pageNumber: locator.pageNumber }
    case 'PARAGRAPH': return { type: 'PARAGRAPH', paragraphNumber: locator.paragraphNumber }
    case 'TABLE': return { type: 'TABLE', tableNumber: locator.tableNumber }
    case 'SLIDE': return { type: 'SLIDE', slideNumber: locator.slideNumber }
    case 'CELL': return { type: 'SHEET_CELL', sheetName: locator.sheetName, cellRange: locator.cell }
    case 'WHOLE_FILE': return { type: 'WHOLE_FILE' }
    // 文本、行、元数据和视觉观察没有更细的数据库范围字段，沿用 v1 的 whole-file 语义。
    case 'TEXT':
    case 'ROW':
    case 'METADATA':
    case 'VISUAL': return { type: 'WHOLE_FILE' }
  }
}

function extractionErrorCode(caught: unknown): string {
  if (isRecord(caught) && typeof caught.code === 'string' && caught.code.length > 0) return caught.code
  return 'UNEXPECTED_KNOWLEDGE_EXTRACTION_ERROR'
}

function validConfidence(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort()
  return actual.length === keys.length && actual.every((key, index) => key === [...keys].sort()[index])
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

class KnowledgeExtractionError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'KnowledgeExtractionError'
  }
}
