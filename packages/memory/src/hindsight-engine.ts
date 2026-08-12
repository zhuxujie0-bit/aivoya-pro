import { z } from 'zod'

import type { EngineRecallItem, MemoryBank, MemoryEngine, TagGroup } from './engine.js'

const RetainResponseSchema = z.object({
  success: z.literal(true),
  items_count: z.number().int().nonnegative(),
}).passthrough()

const MemoryListResponseSchema = z.object({
  items: z.array(z.object({
    id: z.string().min(1),
    text: z.string(),
  }).passthrough()),
  total: z.number().int().nonnegative(),
}).passthrough()

const RecallResponseSchema = z.object({
  results: z.array(z.object({
    id: z.string().min(1),
    text: z.string().min(1),
    type: z.enum(['experience', 'observation']),
    context: z.string().nullish(),
    occurred_start: z.string().nullish(),
    mentioned_at: z.string().nullish(),
    scores: z.object({ final: z.number().optional() }).nullish(),
    source_fact_ids: z.array(z.string().min(1)).nullish(),
  }).passthrough()),
}).passthrough()

const ConsolidationResponseSchema = z.object({
  operation_id: z.string().min(1),
  deduplicated: z.boolean(),
}).passthrough()

export type HindsightMemoryEngineErrorCode =
  | 'HINDSIGHT_TIMEOUT'
  | 'HINDSIGHT_UNAVAILABLE'
  | 'HINDSIGHT_REQUEST_FAILED'
  | 'HINDSIGHT_INVALID_RESPONSE'

export class HindsightMemoryEngineError extends Error {
  constructor(readonly code: HindsightMemoryEngineErrorCode) {
    super(code)
    this.name = 'HindsightMemoryEngineError'
  }
}

export class HindsightMemoryEngine implements MemoryEngine {
  private readonly baseUrl: string
  private readonly apiToken: string | undefined
  private readonly timeoutMs: number

  constructor(input: Readonly<{ baseUrl: string; apiToken?: string; timeoutMs: number }>) {
    this.baseUrl = input.baseUrl.replace(/\/$/, '')
    this.apiToken = input.apiToken
    this.timeoutMs = input.timeoutMs
  }

  async probe(): Promise<void> {
    await this.request('/health', { method: 'GET' })
  }

  async ensureBank(bank: MemoryBank): Promise<void> {
    await this.request(`/v1/default/banks/${encodeURIComponent(bank.bankId)}`, {
      method: 'PUT',
      body: {
        name: `Aivoya ${bank.bankClass.toLowerCase()} memory`,
        enable_observations: true,
        retain_extraction_mode: 'concise',
        retain_mission: 'Extract only reusable agent experiences, corrections, outcomes, anomalies, and decisions.',
        observations_mission: 'Consolidate reusable lessons, conflicts, invalidations, and failure or success patterns.',
      },
    })
  }

  async retainExperience(input: Readonly<{
    bank: MemoryBank
    documentId: string
    content: string
    context: string
    timestamp: string
  }>): Promise<{ externalMemoryIds: readonly string[] }> {
    const bankPath = `/v1/default/banks/${encodeURIComponent(input.bank.bankId)}`
    const retained = await this.request(`${bankPath}/memories`, {
      method: 'POST',
      body: {
        async: false,
        items: [{
          content: input.content,
          context: input.context,
          document_id: input.documentId,
          observation_scopes: [input.bank.tags],
          tags: input.bank.tags,
          timestamp: input.timestamp,
        }],
      },
    })
    parseResponse(RetainResponseSchema, retained)
    const query = new URLSearchParams({ document_id: input.documentId, limit: '100' })
    const listed = parseResponse(MemoryListResponseSchema, await this.request(
      `${bankPath}/memories/list?${query.toString()}`,
      { method: 'GET' },
    ))
    const externalMemoryIds = [...new Set(listed.items.map(({ id }) => id))]
    if (externalMemoryIds.length === 0) {
      throw new HindsightMemoryEngineError('HINDSIGHT_INVALID_RESPONSE')
    }
    return { externalMemoryIds }
  }

  async recall(input: Readonly<{
    bank: MemoryBank
    query: string
    maxTokens: number
    tagGroups: readonly TagGroup[]
  }>): Promise<readonly EngineRecallItem[]> {
    const raw = await this.request(
      `/v1/default/banks/${encodeURIComponent(input.bank.bankId)}/memories/recall`,
      {
        method: 'POST',
        body: {
          budget: 'low',
          max_tokens: input.maxTokens,
          prefer_observations: true,
          query: input.query,
          ...(input.tagGroups.length === 0 ? {} : { tag_groups: input.tagGroups }),
          trace: false,
          types: ['experience', 'observation'],
        },
      },
    )
    const response = parseResponse(RecallResponseSchema, raw)
    return response.results.map((result, index) => {
      const occurredAt = result.occurred_start ?? result.mentioned_at
      return {
        id: result.id,
        text: result.text,
        type: result.type,
        ...(result.context ? { context: result.context } : {}),
        ...(occurredAt ? { occurredAt } : {}),
        sourceFactIds: result.source_fact_ids ?? [],
        score: result.scores?.final ?? 1 / (index + 1),
      }
    })
  }

  async invalidate(bank: MemoryBank, externalMemoryIds: readonly string[], reason: string): Promise<void> {
    await Promise.all([...new Set(externalMemoryIds)].map((externalMemoryId) => this.request(
      `/v1/default/banks/${encodeURIComponent(bank.bankId)}/memories/${encodeURIComponent(externalMemoryId)}`,
      { method: 'PATCH', body: { state: 'invalidated', reason } },
    )))
  }

  async consolidate(bank: MemoryBank, observationScopes: readonly (readonly string[])[]): Promise<void> {
    const raw = await this.request(
      `/v1/default/banks/${encodeURIComponent(bank.bankId)}/consolidate`,
      { method: 'POST', body: { observation_scopes: observationScopes } },
    )
    parseResponse(ConsolidationResponseSchema, raw)
  }

  private async request(path: string, input: { method: string; body?: unknown }): Promise<unknown> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method: input.method,
        headers: {
          accept: 'application/json',
          ...(input.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(this.apiToken ? { authorization: `Bearer ${this.apiToken}` } : {}),
        },
        ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
        signal: controller.signal,
      })
      if (!response.ok) throw new HindsightMemoryEngineError('HINDSIGHT_REQUEST_FAILED')
      const text = await response.text()
      if (!text) return null
      try {
        return JSON.parse(text) as unknown
      } catch {
        throw new HindsightMemoryEngineError('HINDSIGHT_INVALID_RESPONSE')
      }
    } catch (error: unknown) {
      if (error instanceof HindsightMemoryEngineError) throw error
      if (controller.signal.aborted) throw new HindsightMemoryEngineError('HINDSIGHT_TIMEOUT')
      throw new HindsightMemoryEngineError('HINDSIGHT_UNAVAILABLE')
    } finally {
      clearTimeout(timer)
    }
  }
}

function parseResponse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new HindsightMemoryEngineError('HINDSIGHT_INVALID_RESPONSE')
  return parsed.data
}
