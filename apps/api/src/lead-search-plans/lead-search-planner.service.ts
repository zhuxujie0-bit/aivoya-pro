import { randomUUID } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import {
  CompanyRoleSchema,
  InterpretDraftResponseSchema,
  SearchLocationSchema,
  SearchPlanSchema,
  SearchSurfaceSchema,
  TaskDraftSchema,
  executableDraftIssues,
  isVisualSurface,
  type GuidedChoiceSchema,
  type GuidedField,
  type InterpretDraftRequest,
  type InterpretDraftResponse,
  type SearchPlan,
  type TaskDraft,
} from '@aivoya/contracts'
import type { LlmProvider } from '@aivoya/provider-sdk'
import { z } from 'zod'
import type { AuthContext } from '../auth/auth-context.js'
import { GENERATE_PLAN_PROMPT, INTERPRET_DRAFT_PROMPT } from './lead-search-prompts.js'

export const LEAD_SEARCH_LLM_PROVIDER = Symbol('LEAD_SEARCH_LLM_PROVIDER')

const InterpretedDraftSchema = z.object({
  originalInput: z.string().trim().min(1).max(2_000),
  companyRoles: z.array(CompanyRoleSchema).max(9),
  exclusions: z.array(z.string().trim().min(1).max(120)).max(20),
  location: SearchLocationSchema,
  targetCount: z.number().int().min(1).max(500),
  channels: z.array(SearchSurfaceSchema).max(6),
}).strict()

const GeneratedQueriesSchema = z.object({
  translatedIntent: z.string().trim().min(1).max(2_000),
  queries: z.array(z.object({
    surface: SearchSurfaceSchema,
    englishQuery: z.string().trim().min(1).max(500),
  }).strict()).min(3).max(12),
}).strict()

export class LeadSearchPlannerError extends Error {
  constructor(readonly code: 'SEARCH_DRAFT_INCOMPLETE' | 'SEARCH_PLAN_INVALID') {
    super(code)
    this.name = 'LeadSearchPlannerError'
  }
}

@Injectable()
export class LeadSearchPlannerService {
  constructor(@Inject(LEAD_SEARCH_LLM_PROVIDER) private readonly llm: LlmProvider) {}

  async interpret(
    auth: AuthContext,
    requestId: string,
    input: InterpretDraftRequest,
    signal: AbortSignal,
  ): Promise<InterpretDraftResponse> {
    const completion = await this.llm.completeStructured({
      schemaName: 'lead_search_draft',
      jsonSchema: interpretedDraftJsonSchema,
      messages: [
        { role: 'system', content: INTERPRET_DRAFT_PROMPT },
        { role: 'user', content: JSON.stringify({ message: input.message }) },
      ],
      parse: (value) => InterpretedDraftSchema.parse(value),
    }, { tenantId: auth.tenantId, requestId, signal })

    let draft = mergeDraft(input.draft, completion.value)
    if (input.message.trim() === '按推荐继续') draft = applyCurrentRecommendation(draft)
    const nextField = executableDraftIssues(draft)[0] ?? null
    const guidance = nextField ? guidanceFor(nextField) : { question: null, choices: [] }
    return InterpretDraftResponseSchema.parse({
      draft, nextField, ...guidance, imageAnalyses: [],
    })
  }

  guidance(draft: TaskDraft): Omit<InterpretDraftResponse, 'imageAnalyses'> {
    const parsedDraft = TaskDraftSchema.parse(draft)
    const nextField = executableDraftIssues(parsedDraft)[0] ?? null
    const guidance = nextField ? guidanceFor(nextField) : { question: null, choices: [] }
    return { draft: parsedDraft, nextField, ...guidance }
  }

  async generate(
    auth: AuthContext,
    requestId: string,
    draft: TaskDraft,
    signal: AbortSignal,
  ): Promise<SearchPlan> {
    const parsedDraft = TaskDraftSchema.parse(draft)
    if (executableDraftIssues(parsedDraft).length > 0) {
      throw new LeadSearchPlannerError('SEARCH_DRAFT_INCOMPLETE')
    }
    const completion = await this.llm.completeStructured({
      schemaName: 'lead_search_plan',
      jsonSchema: generatedQueriesJsonSchema,
      messages: [
        { role: 'system', content: GENERATE_PLAN_PROMPT },
        { role: 'user', content: JSON.stringify(parsedDraft) },
      ],
      parse: (value) => GeneratedQueriesSchema.parse(value),
    }, { tenantId: auth.tenantId, requestId, signal })

    const enabled = new Set(parsedDraft.channels)
    const seen = new Set<string>()
    const queries = completion.value.queries.filter((query) => {
      const key = query.englishQuery.trim().toLocaleLowerCase('en-US')
      if (!enabled.has(query.surface) || seen.has(key)) return false
      seen.add(key)
      return true
    })
    if (queries.length < 3) throw new LeadSearchPlannerError('SEARCH_PLAN_INVALID')
    const totalRawLimit = parsedDraft.targetCount * 3
    const baseLimit = Math.max(1, Math.floor(totalRawLimit / queries.length))
    let remainder = totalRawLimit - baseLimit * queries.length
    const tasks = queries.map((query) => {
      const resultLimit = baseLimit + (remainder-- > 0 ? 1 : 0)
      return {
        id: randomUUID(), ...query, resultLimit,
        imageAssetIds: isVisualSurface(query.surface)
          ? parsedDraft.images.map(({ localAssetId }) => localAssetId)
          : [],
        enabled: true, status: 'draft' as const,
      }
    })
    return SearchPlanSchema.parse({
      id: randomUUID(),
      originalInput: parsedDraft.originalInput,
      translatedIntent: completion.value.translatedIntent,
      companyRoles: parsedDraft.companyRoles,
      exclusions: parsedDraft.exclusions,
      location: parsedDraft.location,
      targetCount: parsedDraft.targetCount,
      images: parsedDraft.images,
      tasks,
    })
  }
}

function mergeDraft(
  current: TaskDraft | null,
  interpreted: z.infer<typeof InterpretedDraftSchema>,
): TaskDraft {
  if (!current) {
    return TaskDraftSchema.parse({ ...interpreted, images: [], confirmedFields: [] })
  }
  const confirmed = new Set(current.confirmedFields)
  return TaskDraftSchema.parse({
    originalInput: current.originalInput,
    companyRoles: confirmed.has('company_roles') ? current.companyRoles : interpreted.companyRoles,
    exclusions: current.exclusions.length > 0 ? current.exclusions : interpreted.exclusions,
    location: confirmed.has('market') ? current.location : interpreted.location,
    targetCount: confirmed.has('target_count') ? current.targetCount : interpreted.targetCount,
    channels: confirmed.has('channels') ? current.channels : interpreted.channels,
    images: current.images,
    confirmedFields: current.confirmedFields,
  })
}

function applyCurrentRecommendation(draft: TaskDraft): TaskDraft {
  const field = executableDraftIssues(draft)[0]
  if (!field) return draft
  const confirmedFields = [...draft.confirmedFields, field]
  switch (field) {
    case 'company_roles': return TaskDraftSchema.parse({
      ...draft, companyRoles: ['buyer'], confirmedFields,
    })
    case 'market': return TaskDraftSchema.parse({
      ...draft, location: { mode: 'global' }, confirmedFields,
    })
    case 'radius': return TaskDraftSchema.parse({
      ...draft,
      location: draft.location.mode === 'radius'
        ? { ...draft.location, radiusKm: 50 }
        : draft.location,
      confirmedFields,
    })
    case 'target_count': return TaskDraftSchema.parse({
      ...draft, targetCount: 50, confirmedFields,
    })
    case 'channels': return TaskDraftSchema.parse({
      ...draft, channels: ['google_search'], confirmedFields,
    })
    case 'image':
    case 'map_location':
      return draft
  }
}

type GuidedChoice = z.infer<typeof GuidedChoiceSchema>

function guidanceFor(field: GuidedField): { question: string; choices: GuidedChoice[] } {
  const choices = (values: Array<[string, string]>, recommended: string): GuidedChoice[] =>
    values.map(([value, label]) => ({ value, label, recommended: value === recommended }))
  switch (field) {
    case 'company_roles': return {
      question: '您希望找到哪类企业？',
      choices: choices([
        ['buyer', '采购商'], ['manufacturer', '制造商'], ['distributor', '经销商'],
        ['importer', '进口商'], ['possible_end_user', '潜在终端用户'], ['all', '全部相关企业'],
      ], 'buyer'),
    }
    case 'market': return {
      question: '目标市场在哪里？',
      choices: choices([['global', '全球'], ['country', '按国家'], ['region', '按地区']], 'global'),
    }
    case 'map_location': return {
      question: '地图搜索以哪里为中心？',
      choices: choices([['city', '输入城市'], ['map_pin', '地图选点']], 'city'),
    }
    case 'radius': return {
      question: '搜索半径是多少公里？',
      choices: choices([['25', '25 公里'], ['50', '50 公里'], ['100', '100 公里']], '50'),
    }
    case 'target_count': return {
      question: '希望找到多少家企业？',
      choices: choices([['25', '25 家'], ['50', '50 家'], ['100', '100 家']], '50'),
    }
    case 'channels': return {
      question: '使用哪些搜索渠道？',
      choices: choices([
        ['google_search', 'Google 搜索'], ['bing_search', 'Bing 搜索'],
        ['google_maps', 'Google 地图'], ['bing_maps', 'Bing 地图'],
      ], 'google_search'),
    }
    case 'image': return {
      question: '请先上传用于识图的产品图片。',
      choices: [],
    }
  }
}

const interpretedDraftJsonSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    originalInput: { type: 'string' },
    companyRoles: { type: 'array', items: { type: 'string' } },
    exclusions: { type: 'array', items: { type: 'string' } },
    location: { type: 'object' },
    targetCount: { type: 'integer' },
    channels: { type: 'array', items: { type: 'string' } },
  },
  required: ['originalInput', 'companyRoles', 'exclusions', 'location', 'targetCount', 'channels'],
} as const

const generatedQueriesJsonSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    translatedIntent: { type: 'string' },
    queries: { type: 'array', minItems: 3, maxItems: 12, items: {
      type: 'object', additionalProperties: false,
      properties: { surface: { type: 'string' }, englishQuery: { type: 'string' } },
      required: ['surface', 'englishQuery'],
    } },
  }, required: ['translatedIntent', 'queries'],
} as const
