import type { LlmProvider, StructuredCompletionInput } from '@aivoya/provider-sdk'
import type { ContextPack } from '@aivoya/memory'

import { CORE_AGENTS } from '../agents/agent-catalog.js'
import {
  GUANLAN_MEMORY_PROFILE_DIGEST,
  GUANLAN_MEMORY_PROFILE_VERSION,
} from '../agents/guanlan-memory-registration.js'
import {
  LIEYING_MEMORY_PROFILE_DIGEST,
  LIEYING_MEMORY_PROFILE_VERSION,
} from '../agents/lieying-memory-registration.js'
import {
  ZHIYIN_MEMORY_PROFILE_DIGEST,
  ZHIYIN_MEMORY_PROFILE_VERSION,
} from '../agents/zhiyin-memory-registration.js'
import { JobExecutionError } from './job-errors.js'
import type { JobProcessor, JobProcessorResult, ProcessorContext } from './job-processor.js'
import {
  runAgentStage,
  safeStageError,
  stageArtifactId,
  stageHashReference,
  type AgentStageProfile,
  type StageMemoryRuntime,
  type StageRunPipeline,
} from './find-customers-agent-stage.js'

/* ============================== Input / Output ============================== */

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'
const LIEYING_MAX_QUERIES = 15
const LIEYING_TARGET_BUYERS = 1000
const LIEYING_SEARCH_TIMEOUT_MS = 30_000
const DEFAULT_BUYER_INTEL_BASE_URL = 'http://127.0.0.1:3344'

type SevenDimensionKnowledge = Readonly<{
  facts: readonly string[]
  advantages: readonly string[]
  benefits: readonly string[]
  roles: readonly string[]
  scenarios: readonly string[]
  limits: readonly string[]
  credibility: readonly string[]
}>

export type FindCustomersProduct = Readonly<{
  productName: string
  confidence: number
  summary: string
  knowledge: SevenDimensionKnowledge
}>

export type FindCustomersStrategy = Readonly<{
  targetMarkets?: readonly Readonly<{ country: string; reason: string }>[]
  searchKeywords?: readonly string[]
}>

export type FindCustomersJobInput = Readonly<{
  findCustomersRunId: string
  product: FindCustomersProduct
  strategy?: FindCustomersStrategy
}>

type GuanlanOutput = Readonly<{
  targetMarkets: readonly Readonly<{ country: string; reason: string }>[]
  buyerArchetypes: readonly Readonly<{ role: string; industry: string; need: string }>[]
  searchKeywords: readonly string[]
  timingSignals: readonly string[]
}>

type LieyingBuyer = Readonly<{
  company: string
  country: string
  role: string
  whyFit: string
  contactHint: string
}>

type LieyingOutput = Readonly<{
  buyers: readonly LieyingBuyer[]
  source: 'apollo-live' | 'openai-fallback'
  count: number
  queries: readonly string[]
}>

type ZhiyinScored = Readonly<{
  company: string
  score: number
  credibility: string
  purchaseMaturity: string
  priority: string
  valueHypothesis: string
}>

type ZhiyinOutput = Readonly<{ scored: readonly ZhiyinScored[] }>

export type FindCustomersJobResult = Readonly<{
  findCustomersRunId: string
  guanlan: GuanlanOutput
  lieying: LieyingOutput
  zhiyin: ZhiyinOutput
  agentRuns: readonly Readonly<{
    agentId: 'guanlan' | 'lieying' | 'zhiyin'
    runId: string
    status: 'SUCCEEDED' | 'FAILED'
  }>[]
  memory: Readonly<{ recalledCounts: Readonly<{ guanlan: number; lieying: number; zhiyin: number }> }>
}>

export type FindCustomersProcessorResult = Readonly<{
  type: 'agent.find-customers.v1'
  payload: FindCustomersJobResult
}>

/* ============================== Dependencies ============================== */

export type FindCustomersProcessorDependencies = Readonly<{
  llm: LlmProvider
  memoryRuntime?: StageMemoryRuntime
  runPipelines: Readonly<{
    guanlan: StageRunPipeline
    lieying: StageRunPipeline
    zhiyin: StageRunPipeline
  }>
  /** Injected fetch; 127.0.0.1 is in NO_PROXY so search-jobs stays direct. */
  fetch: typeof fetch
  /** Web embedded server base for the real Apollo discovery endpoint. */
  buyerIntelBaseUrl?: string
}>

/**
 * Runs 观澜(guanlan) → 猎影(lieying) → 知音(zhiyin) SEQUENTIALLY, each stage
 * repeating the product-parse memory ceremony (prepare→captureContext→work→
 * complete/reflect) against its OWN AgentRunPipeline + the shared
 * AgentMemoryRuntime. 猎影 performs the REAL Apollo discovery by calling the web
 * embedded server's proven /api/v1/search-jobs endpoint over injected fetch; on
 * 0-results / timeout / error it falls back to an OpenAI completion.
 *
 * A stage failure never aborts the chain — downstream stages still consume
 * whatever upstream produced (growth-run parity). xiwei(析微) is NOT re-run: its
 * seven-dimension product knowledge is the chain seed, passed through in input.
 */
export class FindCustomersProcessor implements JobProcessor {
  private readonly llm: LlmProvider
  private readonly memoryRuntime: StageMemoryRuntime | undefined
  private readonly pipelines: FindCustomersProcessorDependencies['runPipelines']
  private readonly fetchImpl: typeof fetch
  private readonly buyerIntelBaseUrl: string

  constructor(dependencies: FindCustomersProcessorDependencies) {
    this.llm = dependencies.llm
    this.memoryRuntime = dependencies.memoryRuntime
    this.pipelines = dependencies.runPipelines
    this.fetchImpl = dependencies.fetch
    this.buyerIntelBaseUrl = (dependencies.buyerIntelBaseUrl ?? DEFAULT_BUYER_INTEL_BASE_URL).replace(/\/+$/, '')
  }

  async execute(rawInput: unknown, context: ProcessorContext): Promise<JobProcessorResult> {
    const input = parseFindCustomersInput(rawInput)
    const product = input.product
    const productSlug = slugify(product.productName)
    const knowledgeQuery = productKnowledgeQuery(product)
    const agentRuns: Array<FindCustomersJobResult['agentRuns'][number]> = []
    const recalledCounts = { guanlan: 0, lieying: 0, zhiyin: 0 }

    /* -------------------------- 观澜 guanlan -------------------------- */
    const guanlanStage = await runAgentStage<GuanlanOutput>(this.memoryRuntime, {
      profile: guanlanProfile(this.pipelines.guanlan),
      context,
      actorId: SYSTEM_ACTOR_ID,
      entity: { type: 'market', id: `market:${productSlug}` },
      goal: 'Research target markets, buyer archetypes and search keywords for the current product.',
      query: knowledgeQuery,
      inputRefs: [{
        kind: 'controlled-artifact',
        id: stageArtifactId(`find-customers-product:${input.findCustomersRunId}`),
        contentHash: stageHashReference({ productName: product.productName, confidence: product.confidence }),
        capturedAt: new Date().toISOString(),
      }],
      work: async (pack) => {
        const value = await this.runGuanlan(product, input.strategy, pack, context)
        return {
          value,
          outputRefs: [{
            kind: 'controlled-artifact',
            id: stageArtifactId(`market:${productSlug}`),
            contentHash: stageHashReference(value),
            capturedAt: new Date().toISOString(),
          }],
        }
      },
    })
    recalledCounts.guanlan = guanlanStage.recalledCount
    if (guanlanStage.runId) {
      agentRuns.push({ agentId: 'guanlan', runId: guanlanStage.runId, status: guanlanStage.status })
    }
    const guanlan = guanlanStage.value ?? seedGuanlan(product, input.strategy)

    /* -------------------------- 猎影 lieying -------------------------- */
    const lieyingStage = await runAgentStage<LieyingOutput>(this.memoryRuntime, {
      profile: lieyingProfile(this.pipelines.lieying),
      context,
      actorId: SYSTEM_ACTOR_ID,
      entity: { type: 'company', id: `company-search:${productSlug}` },
      goal: 'Discover real overseas buyer companies matching the product and target markets.',
      query: lieyingQuery(guanlan),
      inputRefs: [{
        kind: 'controlled-artifact',
        id: stageArtifactId(`market:${productSlug}`),
        contentHash: stageHashReference(guanlan),
        capturedAt: new Date().toISOString(),
      }],
      work: async () => {
        const value = await this.runLieying(product, guanlan, context)
        return {
          value,
          outputRefs: [{
            kind: 'controlled-artifact',
            id: stageArtifactId(`company-search:${productSlug}`),
            contentHash: stageHashReference({ source: value.source, count: value.count }),
            capturedAt: new Date().toISOString(),
          }],
        }
      },
    })
    recalledCounts.lieying = lieyingStage.recalledCount
    if (lieyingStage.runId) {
      agentRuns.push({ agentId: 'lieying', runId: lieyingStage.runId, status: lieyingStage.status })
    }
    const lieying = lieyingStage.value ?? emptyLieying()

    /* -------------------------- 知音 zhiyin -------------------------- */
    const zhiyinStage = await runAgentStage<ZhiyinOutput>(this.memoryRuntime, {
      profile: zhiyinProfile(this.pipelines.zhiyin),
      context,
      actorId: SYSTEM_ACTOR_ID,
      entity: { type: 'opportunity', id: `opportunity:${productSlug}` },
      goal: 'Score discovered buyers on value fit, credibility, purchase maturity and priority.',
      query: zhiyinQuery(guanlan, lieying),
      inputRefs: [{
        kind: 'controlled-artifact',
        id: stageArtifactId(`company-search:${productSlug}`),
        contentHash: stageHashReference({ source: lieying.source, count: lieying.count }),
        capturedAt: new Date().toISOString(),
      }],
      work: async (pack) => {
        const value = await this.runZhiyin(product, guanlan, lieying, pack, context)
        return {
          value,
          outputRefs: [{
            kind: 'controlled-artifact',
            id: stageArtifactId(`opportunity:${productSlug}`),
            contentHash: stageHashReference({ scoredCount: value.scored.length }),
            capturedAt: new Date().toISOString(),
          }],
        }
      },
    })
    recalledCounts.zhiyin = zhiyinStage.recalledCount
    if (zhiyinStage.runId) {
      agentRuns.push({ agentId: 'zhiyin', runId: zhiyinStage.runId, status: zhiyinStage.status })
    }
    const zhiyin = zhiyinStage.value ?? { scored: [] }

    const result: FindCustomersProcessorResult = {
      type: 'agent.find-customers.v1',
      payload: {
        findCustomersRunId: input.findCustomersRunId,
        guanlan,
        lieying,
        zhiyin,
        agentRuns,
        memory: { recalledCounts },
      },
    }
    // The 'agent.find-customers.v1' arm joins JobProcessorResult via the Integrate
    // agent's shared job-processor.ts / contracts edit; until then the structural
    // result is returned through the registry's Map<string, JobProcessor>.
    return result as unknown as JobProcessorResult
  }

  /* ---------------------------- 观澜 work ---------------------------- */

  private async runGuanlan(
    product: FindCustomersProduct,
    strategy: FindCustomersStrategy | undefined,
    pack: ContextPack,
    context: ProcessorContext,
  ): Promise<GuanlanOutput> {
    const raw = await this.completeJson({
      schemaName: 'guanlan_market_research_v1',
      jsonSchema: GUANLAN_JSON_SCHEMA,
      system:
        '你是「观澜」——资深 B2B 外贸市场研究专家。基于给定产品的七维知识，输出目标市场研判。' +
        '要求：结论要具体、可执行，贴合产品事实；只输出严格 JSON 对象，不要 markdown、不要多余文字。',
      schemaHint:
        '{ "targetMarkets":[{"country":string,"reason":string}], "buyerArchetypes":[{"role":string,"industry":string,"need":string}], "searchKeywords":[string], "timingSignals":[string] }',
      userContent: buildUserContent(product, guidanceFromPack(pack), [
        ...(strategy?.targetMarkets?.length
          ? [`已有目标市场预设：${JSON.stringify(strategy.targetMarkets)}`] : []),
        ...(strategy?.searchKeywords?.length
          ? [`已有搜索关键词预设：${JSON.stringify(strategy.searchKeywords)}`] : []),
      ]),
      context,
    })
    return {
      targetMarkets: coerceCountryReasons(raw.targetMarkets),
      buyerArchetypes: coerceArchetypes(raw.buyerArchetypes),
      searchKeywords: toStringArray(raw.searchKeywords),
      timingSignals: toStringArray(raw.timingSignals),
    }
  }

  /* ---------------------------- 猎影 work ---------------------------- */

  private async runLieying(
    product: FindCustomersProduct,
    guanlan: GuanlanOutput,
    context: ProcessorContext,
  ): Promise<LieyingOutput> {
    const marketCountries = guanlan.targetMarkets.map((m) => m.country).filter(Boolean)
    const countryCode = toCountryCode(marketCountries[0])
    const kwList = (await this.deriveEnglishSearchTerms(product, guanlan.searchKeywords, context)).slice(0, 6)
    const marketEn = marketCountries.map(toCountryEnglish).filter(Boolean)
    const marketList = (marketEn.length ? marketEn : ['Germany', 'United States', 'Japan']).slice(0, 3)

    const queries: Array<{ query: string; country: string }> = []
    for (const kw of kwList) {
      for (const country of marketList) {
        if (queries.length >= LIEYING_MAX_QUERIES) break
        queries.push({ query: kw, country })
      }
      if (queries.length >= LIEYING_MAX_QUERIES) break
    }

    try {
      const buyers = await this.aggregateRealBuyers(queries)
      if (buyers.length === 0) {
        return this.lieyingOpenAiFallback(product, guanlan, context, '真实搜索返回 0 家买家')
      }
      const mapped = buyers.map((b) => mapBuyerToLieying(b, countryCode))
      return {
        buyers: mapped,
        source: 'apollo-live',
        count: mapped.length,
        queries: queries.map((q) => `${q.query}${q.country ? ' · ' + q.country : ''}`),
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return this.lieyingOpenAiFallback(product, guanlan, context, reason)
    }
  }

  private async deriveEnglishSearchTerms(
    product: FindCustomersProduct,
    guanlanKeywords: readonly string[],
    context: ProcessorContext,
  ): Promise<string[]> {
    const k = product.knowledge
    const system =
      '你是 B2B 采购检索专家。基于产品信息，给出用于 Google Maps 检索潜在买家/经销商/制造商的【英文】行业检索词。' +
      '只输出 JSON：{"terms":[string]}，包含 6-8 个多样化的简短英文检索词（覆盖 distributor/supplier/manufacturer/importer/wholesaler 等不同买家角色）。禁止出现中文。'
    const userContent =
      `产品名：${product.productName}\n概要：${product.summary}\n` +
      `适用角色：${JSON.stringify(k.roles)}\n应用场景：${JSON.stringify(k.scenarios)}\n能力优势：${JSON.stringify(k.advantages)}\n` +
      `观澜关键词（可能含中文，仅供参考）：${JSON.stringify(guanlanKeywords)}`
    try {
      const raw = await this.completeJson({
        schemaName: 'lieying_search_terms_v1', jsonSchema: LIEYING_TERMS_JSON_SCHEMA, system, schemaHint: '{ "terms":[string] }', userContent, context,
      })
      const terms = toStringArray(raw.terms).filter((t) => /[A-Za-z]/.test(t))
      if (terms.length) return terms
    } catch {
      // fall through to deterministic terms
    }
    const base = /[A-Za-z]/.test(product.productName)
      ? product.productName.replace(/[^\p{ASCII}]+/gu, '').trim() || 'precision metal parts'
      : 'precision metal parts'
    return [base, `${base} distributor`, `${base} supplier`, `${base} manufacturer`, `${base} importer`, 'auto parts wholesaler']
  }

  private async aggregateRealBuyers(
    queries: ReadonlyArray<{ query: string; country: string }>,
  ): Promise<Array<Record<string, unknown>>> {
    const byName = new Map<string, Record<string, unknown>>()
    const CONCURRENCY = 4
    for (let i = 0; i < queries.length; i += CONCURRENCY) {
      const batch = queries.slice(i, i + CONCURRENCY)
      const settled = await Promise.allSettled(
        batch.map((q) => this.fetchRealBuyers(q.query, q.country, 200)),
      )
      for (const s of settled) {
        if (s.status !== 'fulfilled') continue
        for (const buyer of s.value) {
          const company = isRecord(buyer.company) ? buyer.company : buyer
          const name = stringValue(company.name) ?? stringValue(company.normalizedName)
          if (!name) continue
          const key = name.trim().toLowerCase()
          if (!byName.has(key)) byName.set(key, buyer)
        }
      }
      if (byName.size >= LIEYING_TARGET_BUYERS) break
    }
    return [...byName.values()].slice(0, LIEYING_TARGET_BUYERS)
  }

  private async fetchRealBuyers(
    query: string,
    country: string,
    limit: number,
  ): Promise<Array<Record<string, unknown>>> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), LIEYING_SEARCH_TIMEOUT_MS)
    try {
      const createRes = await this.fetchImpl(`${this.buyerIntelBaseUrl}/api/v1/search-jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, ...(country ? { country } : {}), limit, detailLevel: 'discovery' }),
        signal: controller.signal,
      })
      const createRaw = await createRes.text()
      if (!createRes.ok) {
        throw new Error(`search-jobs 失败 HTTP ${createRes.status}：${createRaw.slice(0, 200)}`)
      }
      const created = safeJsonObject(createRaw)
      let buyers = asArray(created.results).filter(isRecord)
      if (buyers.length === 0) {
        const job = isRecord(created.job) ? created.job : {}
        const jobId = stringValue(job.id)
        if (jobId) {
          const resultsRes = await this.fetchImpl(
            `${this.buyerIntelBaseUrl}/api/v1/search-jobs/${encodeURIComponent(jobId)}/results`,
            { method: 'GET', signal: controller.signal },
          )
          const resultsRaw = await resultsRes.text()
          if (resultsRes.ok) {
            buyers = asArray(safeJsonObject(resultsRaw).results).filter(isRecord)
          }
        }
      }
      return buyers
    } finally {
      clearTimeout(timer)
    }
  }

  private async lieyingOpenAiFallback(
    product: FindCustomersProduct,
    guanlan: GuanlanOutput,
    context: ProcessorContext,
    reason: string,
  ): Promise<LieyingOutput> {
    process.stdout.write(`[find-customers] 猎影真实买家搜索不可用，回退 OpenAI：${reason}\n`)
    const raw = await this.completeJson({
      schemaName: 'lieying_buyer_discovery_v1',
      jsonSchema: LIEYING_BUYERS_JSON_SCHEMA,
      system:
        '你是「猎影」——B2B 海外买家发现专家。基于产品知识与观澜的市场关键词/目标市场，' +
        '提出真实可信的候选买家公司（贴合行业与国别，给出为何匹配与联系线索）。' +
        '只输出严格 JSON 对象，不要 markdown、不要多余文字。',
      schemaHint:
        '{ "buyers":[{"company":string,"country":string,"role":string,"whyFit":string,"contactHint":string}] }',
      userContent: buildUserContent(product, [], [`观澜市场研判：${truncate(JSON.stringify(guanlan), 3500)}`]),
      context,
    })
    const buyers = coerceBuyers(raw.buyers)
    return { buyers, source: 'openai-fallback', count: buyers.length, queries: [] }
  }

  /* ---------------------------- 知音 work ---------------------------- */

  private async runZhiyin(
    product: FindCustomersProduct,
    guanlan: GuanlanOutput,
    lieying: LieyingOutput,
    pack: ContextPack,
    context: ProcessorContext,
  ): Promise<ZhiyinOutput> {
    const raw = await this.completeJson({
      schemaName: 'zhiyin_value_matching_v1',
      jsonSchema: ZHIYIN_JSON_SCHEMA,
      system:
        '你是「知音」——买家价值匹配与打分专家。基于产品知识、观澜市场研判与猎影候选买家，' +
        '对每个买家做 0-100 打分并给出可信度、采购成熟度、优先级与价值假设。' +
        '只输出严格 JSON 对象，不要 markdown、不要多余文字。',
      schemaHint:
        '{ "scored":[{"company":string,"score":int,"credibility":string,"purchaseMaturity":string,"priority":string,"valueHypothesis":string}] }',
      userContent: buildUserContent(product, guidanceFromPack(pack), [
        `观澜市场研判：${truncate(JSON.stringify(guanlan), 3500)}`,
        `猎影候选买家：${truncate(JSON.stringify(lieying.buyers), 3500)}`,
      ]),
      context,
    })
    return { scored: coerceScored(raw.scored) }
  }

  /* ---------------------------- LLM plumbing ---------------------------- */

  private async completeJson(input: Readonly<{
    schemaName: string
    jsonSchema: Record<string, unknown>
    system: string
    schemaHint: string
    userContent: string
    context: ProcessorContext
  }>): Promise<Record<string, unknown>> {
    const completionInput: StructuredCompletionInput<Record<string, unknown>> = {
      schemaName: input.schemaName,
      jsonSchema: input.jsonSchema,
      messages: [
        { role: 'system', content: `${input.system}\n\n请严格输出如下结构的 JSON 对象（只输出 JSON 本体）：\n${input.schemaHint}` },
        { role: 'user', content: input.userContent },
      ],
      parse: (value) => extractJsonObject(value),
    }
    const completion = await this.llm.completeStructured(completionInput, {
      tenantId: input.context.tenantId,
      requestId: input.context.jobId,
      signal: input.context.signal,
    })
    return completion.value
  }
}

/* ============================== Strict JSON schemas ============================== */
/*
 * The OpenAiCompatibleLlmProvider hardcodes response_format.json_schema with
 * strict:true (by design — a caller must not be able to downgrade a structured
 * request to free-text). OpenAI strict mode requires every object to declare its
 * full `properties` set with `additionalProperties:false` and `required` listing
 * ALL keys. These schemas mirror each stage's schemaHint so the request validates;
 * extractJsonObject remains the tolerant post-parser.
 */

const STR = { type: 'string' } as const
const STR_ARRAY = { type: 'array', items: { type: 'string' } } as const

const GUANLAN_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['targetMarkets', 'buyerArchetypes', 'searchKeywords', 'timingSignals'],
  properties: {
    targetMarkets: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['country', 'reason'],
        properties: { country: STR, reason: STR },
      },
    },
    buyerArchetypes: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['role', 'industry', 'need'],
        properties: { role: STR, industry: STR, need: STR },
      },
    },
    searchKeywords: STR_ARRAY,
    timingSignals: STR_ARRAY,
  },
}

const LIEYING_TERMS_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object', additionalProperties: false,
  required: ['terms'],
  properties: { terms: STR_ARRAY },
}

const LIEYING_BUYERS_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object', additionalProperties: false,
  required: ['buyers'],
  properties: {
    buyers: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['company', 'country', 'role', 'whyFit', 'contactHint'],
        properties: { company: STR, country: STR, role: STR, whyFit: STR, contactHint: STR },
      },
    },
  },
}

const ZHIYIN_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object', additionalProperties: false,
  required: ['scored'],
  properties: {
    scored: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['company', 'score', 'credibility', 'purchaseMaturity', 'priority', 'valueHypothesis'],
        properties: {
          company: STR,
          score: { type: 'integer' },
          credibility: STR,
          purchaseMaturity: STR,
          priority: STR,
          valueHypothesis: STR,
        },
      },
    },
  },
}

/* ============================== Stage profiles ============================== */

function guanlanProfile(runPipeline: StageRunPipeline): AgentStageProfile {
  return {
    agentId: CORE_AGENTS.guanlan.id,
    profileVersion: GUANLAN_MEMORY_PROFILE_VERSION,
    profileDigest: GUANLAN_MEMORY_PROFILE_DIGEST,
    runPipeline,
  }
}

function lieyingProfile(runPipeline: StageRunPipeline): AgentStageProfile {
  return {
    agentId: CORE_AGENTS.lieying.id,
    profileVersion: LIEYING_MEMORY_PROFILE_VERSION,
    profileDigest: LIEYING_MEMORY_PROFILE_DIGEST,
    runPipeline,
  }
}

function zhiyinProfile(runPipeline: StageRunPipeline): AgentStageProfile {
  return {
    agentId: CORE_AGENTS.zhiyin.id,
    profileVersion: ZHIYIN_MEMORY_PROFILE_VERSION,
    profileDigest: ZHIYIN_MEMORY_PROFILE_DIGEST,
    runPipeline,
  }
}

/* ============================== Input parsing ============================== */

export function parseFindCustomersInput(raw: unknown): FindCustomersJobInput {
  if (!isRecord(raw)) invalidInput()
  const runId = stringValue(raw.findCustomersRunId)
  if (!runId) invalidInput()
  const productRaw = isRecord(raw.product) ? raw.product : undefined
  if (!productRaw) invalidInput()
  const productName = stringValue(productRaw.productName)
  if (!productName) invalidInput()
  const k = isRecord(productRaw.knowledge) ? productRaw.knowledge : {}
  const product: FindCustomersProduct = {
    productName,
    confidence: clampInt(productRaw.confidence, 0, 100, 60),
    summary: stringValue(productRaw.summary) ?? '',
    knowledge: {
      facts: toStringArray(k.facts),
      advantages: toStringArray(k.advantages),
      benefits: toStringArray(k.benefits),
      roles: toStringArray(k.roles),
      scenarios: toStringArray(k.scenarios),
      limits: toStringArray(k.limits),
      credibility: toStringArray(k.credibility),
    },
  }
  const strategy = parseStrategy(raw.strategy)
  return { findCustomersRunId: runId, product, ...(strategy ? { strategy } : {}) }
}

function parseStrategy(raw: unknown): FindCustomersStrategy | undefined {
  if (!isRecord(raw)) return undefined
  const targetMarkets = coerceCountryReasons(raw.targetMarkets)
  const searchKeywords = toStringArray(raw.searchKeywords)
  if (targetMarkets.length === 0 && searchKeywords.length === 0) return undefined
  return {
    ...(targetMarkets.length ? { targetMarkets } : {}),
    ...(searchKeywords.length ? { searchKeywords } : {}),
  }
}

function invalidInput(): never {
  throw new JobExecutionError('JOB_INPUT_INVALID', 'JOB_INPUT_INVALID', false)
}

/* ============================== Query builders ============================== */

function productKnowledgeQuery(product: FindCustomersProduct): string {
  const k = product.knowledge
  return [
    product.productName, product.summary,
    ...k.facts, ...k.advantages, ...k.benefits, ...k.roles, ...k.scenarios, ...k.limits, ...k.credibility,
  ].filter(Boolean).join('\n')
}

function lieyingQuery(guanlan: GuanlanOutput): string {
  return [
    ...guanlan.searchKeywords,
    ...guanlan.targetMarkets.map((m) => m.country),
  ].filter(Boolean).join('\n')
}

function zhiyinQuery(guanlan: GuanlanOutput, lieying: LieyingOutput): string {
  return [
    ...lieying.buyers.map((b) => b.company),
    ...guanlan.targetMarkets.map((m) => m.country),
  ].filter(Boolean).join('\n')
}

function buildUserContent(
  product: FindCustomersProduct,
  guidance: readonly string[],
  extraSections: readonly string[],
): string {
  const k = product.knowledge
  const knowledgeLines = [
    `产品名称：${product.productName}`,
    `一句话摘要：${product.summary}`,
    `整体可信度：${product.confidence}`,
    '析微七维知识：',
    `- 事实证据 facts: ${fmtArr(k.facts)}`,
    `- 能力优势 advantages: ${fmtArr(k.advantages)}`,
    `- 客户收益 benefits: ${fmtArr(k.benefits)}`,
    `- 适用角色 roles: ${fmtArr(k.roles)}`,
    `- 应用场景 scenarios: ${fmtArr(k.scenarios)}`,
    `- 限制条件 limits: ${fmtArr(k.limits)}`,
    `- 可信度依据 credibility: ${fmtArr(k.credibility)}`,
  ].join('\n')
  const guidanceLines = guidance.length
    ? ['', '===== 历史经验（Historical Experience，仅作检查指引，绝非产品事实） =====', ...guidance.map((g) => `- ${g}`)]
    : []
  const sections = extraSections.length
    ? ['', '===== 上游 Agent 已产出的结果（请充分利用，保持一致） =====', ...extraSections]
    : []
  return [knowledgeLines, ...guidanceLines, ...sections].join('\n')
}

function guidanceFromPack(pack: ContextPack): readonly string[] {
  return pack.memories.slice(0, 8).map((m) => truncate(m.text, 500))
}

/* ============================== Buyer mapping ============================== */

function mapBuyerToLieying(buyer: Record<string, unknown>, fallbackCountry: string | undefined): LieyingBuyer {
  const c = isRecord(buyer.company) ? buyer.company : buyer
  const scores = isRecord(buyer.scores) ? buyer.scores : {}
  const company = stringValue(c.name) ?? '（未命名买家）'
  const country = stringValue(c.country) ?? fallbackCountry ?? '未知'
  const city = stringValue(c.city)
  const state = stringValue(c.state)
  const category = stringValue(c.category)
  const role = category ?? 'distributor'
  const rating = typeof c.rating === 'number' ? c.rating : undefined
  const reviewCount = typeof c.reviewCount === 'number' ? c.reviewCount : undefined
  const priority = typeof scores.priority === 'number' ? scores.priority : undefined
  const locality = [city, state].filter(Boolean).join('，')
  const whyFit =
    [
      category ? `主营「${category}」` : '',
      locality ? `位于 ${locality}` : '',
      rating ? `Google 评分 ${rating}${reviewCount ? `（${reviewCount} 条评价）` : ''}` : '',
      priority ? `优先级评分 ${priority}` : '',
    ].filter(Boolean).join(' · ') || 'Google Maps 匹配到的相关企业'
  const phone = stringValue(c.phone)
  const website = stringValue(c.website) ?? stringValue(c.site)
  const contactHint = phone
    ? `电话 ${phone}${website ? ` · 官网 ${website}` : ''}`
    : website ? `官网 ${website}` : '可据公司名做官网/LinkedIn 检索'
  return { company, country, role, whyFit, contactHint }
}

/* ============================== Country maps ============================== */

const COUNTRY_NAME_TO_CODE: Record<string, string> = {
  德国: 'DE', 日本: 'JP', 美国: 'US', 英国: 'GB', 法国: 'FR',
  意大利: 'IT', 西班牙: 'ES', 荷兰: 'NL', 加拿大: 'CA', 墨西哥: 'MX',
  巴西: 'BR', 印度: 'IN', 韩国: 'KR', 澳大利亚: 'AU', 波兰: 'PL',
  土耳其: 'TR', 越南: 'VN', 泰国: 'TH', 印度尼西亚: 'ID', 俄罗斯: 'RU',
  瑞士: 'CH', 瑞典: 'SE', 比利时: 'BE', 奥地利: 'AT', 阿联酋: 'AE',
  沙特阿拉伯: 'SA', 南非: 'ZA', 新加坡: 'SG', 马来西亚: 'MY',
  germany: 'DE', japan: 'JP', usa: 'US', 'united states': 'US',
  uk: 'GB', 'united kingdom': 'GB', france: 'FR', italy: 'IT',
  spain: 'ES', netherlands: 'NL', canada: 'CA', mexico: 'MX',
}

const COUNTRY_CODE_TO_EN: Record<string, string> = {
  DE: 'Germany', JP: 'Japan', US: 'United States', GB: 'United Kingdom', FR: 'France',
  IT: 'Italy', ES: 'Spain', NL: 'Netherlands', CA: 'Canada', MX: 'Mexico',
  BR: 'Brazil', IN: 'India', KR: 'South Korea', AU: 'Australia', PL: 'Poland',
  TR: 'Turkey', VN: 'Vietnam', TH: 'Thailand', ID: 'Indonesia', RU: 'Russia',
  CH: 'Switzerland', SE: 'Sweden', BE: 'Belgium', AT: 'Austria', AE: 'United Arab Emirates',
  SA: 'Saudi Arabia', ZA: 'South Africa', SG: 'Singapore', MY: 'Malaysia',
}

function toCountryCode(raw: string | undefined): string | undefined {
  const value = stringValue(raw)
  if (!value) return undefined
  if (/^[A-Za-z]{2}$/.test(value)) return value.toUpperCase()
  const key = value.trim().toLowerCase()
  return COUNTRY_NAME_TO_CODE[value.trim()] ?? COUNTRY_NAME_TO_CODE[key]
}

function toCountryEnglish(raw: string | undefined): string {
  const value = stringValue(raw) ?? ''
  const code = toCountryCode(value)
  if (code && COUNTRY_CODE_TO_EN[code]) return COUNTRY_CODE_TO_EN[code]
  return value
}

/* ============================== Coercion helpers ============================== */

function coerceCountryReasons(value: unknown): readonly Readonly<{ country: string; reason: string }>[] {
  return asArray(value).filter(isRecord).map((m) => ({
    country: stringValue(m.country) ?? '',
    reason: stringValue(m.reason) ?? '',
  })).filter((m) => m.country.length > 0)
}

function coerceArchetypes(value: unknown): readonly Readonly<{ role: string; industry: string; need: string }>[] {
  return asArray(value).filter(isRecord).map((a) => ({
    role: stringValue(a.role) ?? '',
    industry: stringValue(a.industry) ?? '',
    need: stringValue(a.need) ?? '',
  }))
}

function coerceBuyers(value: unknown): readonly LieyingBuyer[] {
  return asArray(value).filter(isRecord).map((b) => ({
    company: stringValue(b.company) ?? '（未命名买家）',
    country: stringValue(b.country) ?? '未知',
    role: stringValue(b.role) ?? 'distributor',
    whyFit: stringValue(b.whyFit) ?? '',
    contactHint: stringValue(b.contactHint) ?? '',
  }))
}

function coerceScored(value: unknown): readonly ZhiyinScored[] {
  return asArray(value).filter(isRecord).map((s) => ({
    company: stringValue(s.company) ?? '（未命名买家）',
    score: clampInt(s.score, 0, 100, 0),
    credibility: stringValue(s.credibility) ?? '',
    purchaseMaturity: stringValue(s.purchaseMaturity) ?? '',
    priority: stringValue(s.priority) ?? '',
    valueHypothesis: stringValue(s.valueHypothesis) ?? '',
  }))
}

function seedGuanlan(product: FindCustomersProduct, strategy: FindCustomersStrategy | undefined): GuanlanOutput {
  return {
    targetMarkets: strategy?.targetMarkets ?? [],
    buyerArchetypes: [],
    searchKeywords: strategy?.searchKeywords ?? [product.productName].filter(Boolean),
    timingSignals: [],
  }
}

function emptyLieying(): LieyingOutput {
  return { buyers: [], source: 'openai-fallback', count: 0, queries: [] }
}

/* ============================== JSON utilities ============================== */

function extractJsonObject(value: unknown): Record<string, unknown> {
  if (isRecord(value)) return value
  if (typeof value === 'string') {
    const direct = safeJsonObject(value)
    if (Object.keys(direct).length > 0) return direct
    const start = value.indexOf('{')
    const end = value.lastIndexOf('}')
    if (start >= 0 && end > start) {
      const parsed = safeJsonObject(value.slice(start, end + 1))
      if (Object.keys(parsed).length > 0) return parsed
    }
  }
  throw new JobExecutionError('FIND_CUSTOMERS_INVALID_JSON', 'FIND_CUSTOMERS_INVALID_JSON', false)
}

function safeJsonObject(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw)
    return isRecord(value) ? value : {}
  } catch {
    return {}
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function stringValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    const single = stringValue(value)
    return single ? [single] : []
  }
  return value.map((entry) => stringValue(entry)).filter((entry): entry is string => Boolean(entry)).slice(0, 50)
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, Math.round(num)))
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

function fmtArr(arr: readonly string[]): string {
  return arr.length ? arr.join('；') : '（无）'
}

function slugify(value: string): string {
  const slug = value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')
  return slug.length > 0 ? slug.slice(0, 120) : 'product'
}
