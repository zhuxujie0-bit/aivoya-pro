import { randomUUID } from 'node:crypto'
import type { LlmProvider } from '@aivoya/provider-sdk'
import { describe, expect, it } from 'vitest'
import { LeadSearchPlannerService } from './lead-search-planner.service.js'

const auth = {
  actorId: randomUUID(), tenantId: randomUUID(), membershipId: randomUUID(),
  sessionId: randomUUID(), permissions: ['lead.manage'] as const,
}

describe('LeadSearchPlannerService', () => {
  it('does not invent geography and asks for the first missing choice', async () => {
    const service = planner({
      originalInput: '汽车冲压件', companyRoles: [], exclusions: [],
      location: { mode: 'global' }, targetCount: 50, channels: [],
    })

    const result = await service.interpret(auth, randomUUID(), {
      message: '汽车冲压件', draft: null, imageUploadIds: [],
    }, new AbortController().signal)

    expect(result.draft.originalInput).toBe('汽车冲压件')
    expect(result.draft.location).toEqual({ mode: 'global' })
    expect(result.draft.confirmedFields).toEqual([])
    expect(result.nextField).toBe('company_roles')
    expect(result.choices[0]).toMatchObject({ value: 'buyer', recommended: true })
  })

  it('keeps supplied user selections over model output', async () => {
    const service = planner({
      originalInput: '汽车冲压件', companyRoles: ['manufacturer'], exclusions: [],
      location: { mode: 'global' }, targetCount: 100, channels: ['bing_search'],
    })
    const draft = {
      originalInput: '汽车冲压件', companyRoles: ['buyer'] as const, exclusions: [],
      location: { mode: 'area' as const, country: 'Germany' }, targetCount: 50,
      channels: ['google_search'] as const, images: [],
      confirmedFields: ['company_roles', 'market', 'target_count', 'channels'] as const,
    }

    const result = await service.interpret(auth, randomUUID(), {
      message: '继续', draft, imageUploadIds: [],
    }, new AbortController().signal)

    expect(result.draft).toMatchObject({
      companyRoles: ['buyer'], location: { mode: 'area', country: 'Germany' },
      targetCount: 50, channels: ['google_search'],
    })
    expect(result.nextField).toBeNull()
  })

  it('applies only the currently displayed recommendation when the user asks to continue', async () => {
    const service = planner({
      originalInput: '汽车冲压件', companyRoles: [], exclusions: [],
      location: { mode: 'global' }, targetCount: 50, channels: [],
    })
    const draft = {
      originalInput: '汽车冲压件', companyRoles: [] as const, exclusions: [],
      location: { mode: 'global' as const }, targetCount: 50,
      channels: [] as const, images: [], confirmedFields: [] as const,
    }

    const result = await service.interpret(auth, randomUUID(), {
      message: '按推荐继续', draft, imageUploadIds: [],
    }, new AbortController().signal)

    expect(result.draft.companyRoles).toEqual(['buyer'])
    expect(result.draft.confirmedFields).toEqual(['company_roles'])
    expect(result.nextField).toBe('market')
  })

  it('generates distinct editable English tasks only after draft validation', async () => {
    const service = planner({
      translatedIntent: 'Find automotive stamping part buyers near Stuttgart',
      queries: [
        { surface: 'google_search', englishQuery: 'automotive stamping parts buyers Stuttgart' },
        { surface: 'google_maps', englishQuery: 'automotive sheet metal companies Stuttgart' },
        { surface: 'google_search', englishQuery: 'automotive stamping suppliers Baden-Württemberg' },
        { surface: 'google_search', englishQuery: 'AUTOMOTIVE STAMPING PARTS BUYERS STUTTGART' },
      ],
    })
    const draft = {
      originalInput: '寻找德国斯图加特50公里内与汽车冲压件相关的企业，找50家',
      companyRoles: ['buyer'] as const, exclusions: [],
      location: { mode: 'radius' as const, country: 'Germany', city: 'Stuttgart', radiusKm: 50 },
      targetCount: 50,
      channels: ['google_search', 'google_maps'] as const,
      images: [],
      confirmedFields: ['company_roles', 'market', 'radius', 'target_count', 'channels'] as const,
    }

    const result = await service.generate(auth, randomUUID(), draft, new AbortController().signal)

    expect(result.tasks).toHaveLength(3)
    expect(new Set(result.tasks.map(({ englishQuery }) => englishQuery.toLowerCase())).size).toBe(3)
    expect(result.tasks.every((task) => task.status === 'draft')).toBe(true)
    expect(result.tasks.reduce((total, task) => total + task.resultLimit, 0)).toBeLessThanOrEqual(150)
  })

  it('rejects generation while guided fields remain unconfirmed', async () => {
    const service = planner({ translatedIntent: 'irrelevant', queries: [] })
    await expect(service.generate(auth, randomUUID(), {
      originalInput: '汽车冲压件', companyRoles: [], exclusions: [],
      location: { mode: 'global' }, targetCount: 50, channels: [], images: [], confirmedFields: [],
    }, new AbortController().signal)).rejects.toMatchObject({ code: 'SEARCH_DRAFT_INCOMPLETE' })
  })
})

function planner(value: unknown): LeadSearchPlannerService {
  const llm: LlmProvider = {
    completeStructured: async <T>(input: { parse: (candidate: unknown) => T }) => ({
      value: input.parse(value), usage: { inputTokens: 1, outputTokens: 1 },
    }),
  }
  return new LeadSearchPlannerService(llm)
}
