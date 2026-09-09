import { describe, expect, it } from 'vitest'
import { buildQueryPrompt, sanitizeQueries } from './query-generator.js'
import { localGeneratePlan } from './local-planner.js'
import type { GenerateSearchPlanRequest, TaskDraft } from '@aivoya/contracts'

describe('AI query sanitising', () => {
  it('drops queries that are not usable English search terms', () => {
    expect(sanitizeQueries([
      'automotive stamping parts manufacturer',
      '汽车冲压件 manufacturer',                       // 没翻译成功
      'site:alibaba.com stamping',                     // 高级语法收得过窄
      'AUTOMOTIVE STAMPING PARTS MANUFACTURER',        // 与第一条重复（大小写）
      'x'.repeat(120),                                 // 超长
      '"metal stampings" supplier',
      42,
    ])).toEqual(['automotive stamping parts manufacturer', '"metal stampings" supplier'])
  })

  it('returns null when nothing usable survives, so the caller can fall back', () => {
    expect(sanitizeQueries(['汽车冲压件', 'site:foo.com'])).toBeNull()
    expect(sanitizeQueries('not an array')).toBeNull()
  })
})

describe('surface-aware prompt selection', () => {
  const base: TaskDraft = {
    originalInput: 'tire', companyRoles: ['buyer'], exclusions: [],
    location: { mode: 'radius', center: { latitude: 38.2, longitude: -77.9 }, radiusKm: 50 },
    targetCount: 50, channels: ['google_maps'], images: [], confirmedFields: [],
  }

  it('uses short business-category keywords for maps-only plans, no intent phrases', () => {
    // 回归：网页搜索的意图短语（"become a supplier"）在 Google 地图上匹配不到商家，
    // 实测 50 家目标只召回 10 家。地图计划必须走类别词 prompt。
    const { system, user } = buildQueryPrompt(base)
    expect(system).toContain('类别词')
    expect(system).not.toContain('requiredIntentWords')
    expect(user).not.toContain('requiredIntentWords')
  })

  it('keeps intent-word queries for web search plans', () => {
    const { system, user } = buildQueryPrompt({ ...base, channels: ['google_search'] })
    expect(system).toContain('意图词')
    expect(user).toContain('requiredIntentWords')
  })

  it('treats mixed-channel plans as web search', () => {
    const { user } = buildQueryPrompt({ ...base, channels: ['google_maps', 'google_search'] })
    expect(user).toContain('requiredIntentWords')
  })
})

describe('角色决定意图词', () => {
  const draft = (companyRoles: TaskDraft['companyRoles']): TaskDraft => ({
    originalInput: 'mosquito killer', companyRoles, exclusions: [],
    location: { mode: 'area', country: 'US' },
    targetCount: 20, channels: ['google_search'], images: [], confirmedFields: [],
  })

  it('找经销商时不会生成「成为供应商」这类采购页意图词', () => {
    // 真实踩过：直接采集模式把角色写死成 buyer，灭蚊器搜出的是
    // "become a supplier" mosquito killer —— 打的是大企业的供应商招募页，
    // 而用户要找的是经销商，结果全是招标公告和会展招商。
    const { user } = buildQueryPrompt(draft(['distributor']))
    const intents = JSON.parse(user).requiredIntentWords as string[]

    expect(intents).toContain('distributor')
    expect(intents).toContain('wholesaler')
    expect(intents).not.toContain('become a supplier')
    expect(intents).not.toContain('supplier registration')
  })

  it('找采购商时才用供应商招募页那套意图词', () => {
    const { user } = buildQueryPrompt(draft(['buyer']))
    const intents = JSON.parse(user).requiredIntentWords as string[]
    expect(intents).toContain('become a supplier')
  })

  it('对话式（空角色）不强塞采购商意图词，改由模型读整句自己判断', () => {
    // 真实踩过：FindChat 发空角色 → 默认成 buyer → 「灭蚊器的美国零售商」被搜成
    // "supplier registration" mosquito zapper retailer，全是招募供应商页。
    const { system, user } = buildQueryPrompt(draft([]))
    // 空角色分支不再输出 requiredIntentWords（不强制某一类意图），改成把整句交给模型判断。
    expect(JSON.parse(user).requiredIntentWords).toBeUndefined()
    expect(JSON.parse(user).request).toBe('mosquito killer')
    // system 提示里要引导模型按描述区分零售商/经销商/制造商/采购商。
    expect(system).toMatch(/零售商/)
    expect(system).toMatch(/采购商/)
  })
})

describe('plan fan-out across generated queries', () => {
  const request = (): GenerateSearchPlanRequest => ({
    draft: {
      originalInput: '汽车冲压件',
      companyRoles: ['buyer'], exclusions: [],
      location: { mode: 'area', country: 'Germany' },
      targetCount: 60, channels: ['google_search'], images: [], confirmedFields: [],
    },
  })

  it('creates one task per query and splits the target count between them', () => {
    const plan = localGeneratePlan(request(), [
      'automotive stamping parts manufacturer',
      'metal stampings supplier automotive',
      'pressed metal components factory',
    ])

    expect(plan.tasks).toHaveLength(3)
    // 地名由程序拼接，不由模型生成，避免重复污染
    expect(plan.tasks.map(({ englishQuery }) => englishQuery)).toEqual([
      'automotive stamping parts manufacturer Germany',
      'metal stampings supplier automotive Germany',
      'pressed metal components factory Germany',
    ])
    // 翻页型渠道每条都按目标的三倍抓（封顶 120）：过滤会吃掉大半发现量，
    // 按「目标 ÷ 条数」平摊会让每条还没吃完一页就换词，最后凑不够有效线索。
    expect(plan.tasks.map(({ resultLimit }) => resultLimit)).toEqual([120, 120, 120])
  })

  it('falls back to the raw input when the model gave nothing usable', () => {
    const plan = localGeneratePlan(request(), undefined)
    expect(plan.tasks).toHaveLength(1)
    expect(plan.tasks[0]?.englishQuery).toBe('汽车冲压件 Germany')
    expect(plan.tasks[0]?.resultLimit).toBe(120)
  })
})

describe('关键词 Google Images 计划', () => {
  it('不附图也生成 google_lens 任务，完整保留关键词、地区和目标数', () => {
    const plan = localGeneratePlan({
      planId: '10000000-0000-4000-8000-00000000000b',
      draft: {
        originalInput: 'stainless steel fasteners', companyRoles: ['distributor'], exclusions: [],
        location: { mode: 'area', country: 'Germany' }, targetCount: 20,
        channels: ['google_lens'], images: [], confirmedFields: ['company_roles', 'market', 'target_count', 'channels'],
      },
    })

    expect(plan.tasks).toMatchObject([{
      surface: 'google_lens', englishQuery: 'stainless steel fasteners Germany', resultLimit: 60, imageAssetIds: [],
    }])
  })
})

describe('单条检索式的抓取深度', () => {
  const planFor = (targetCount: number, queries: readonly string[]) => localGeneratePlan({
    planId: '10000000-0000-4000-8000-00000000000a',
    draft: {
      originalInput: 'mosquito killer', companyRoles: ['distributor'], exclusions: [],
      location: { mode: 'area', country: 'US' }, targetCount,
      channels: ['google_search'], images: [], confirmedFields: [],
    },
  } as unknown as GenerateSearchPlanRequest, queries)

  // 关键词与图片搜索继续翻页/滚动就能拿到更多，不必换检索式（地图不行，见下）。
  // 而过滤会吃掉大半发现量——真实一轮：发现 45 → 入库 12 → 有邮箱只有 6。
  // 按「目标 ÷ 检索式条数」封顶，等于第一条还没吃完一页就换词，最后凑不够有效线索。
  it('翻页型渠道按目标的三倍抓，用冗余对冲过滤损耗', () => {
    const plan = planFor(20, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])
    expect(plan.tasks[0]!.resultLimit).toBe(60)
  })

  it('翻页型渠道的单条上限不再被总目标卡住', () => {
    // 目标 5 家时也允许多翻几页：5 家里可能只有 1 家有邮箱。
    expect(planFor(5, ['a', 'b']).tasks[0]!.resultLimit).toBe(15)
  })

  it('单条上限有硬顶，不会让一条冷门检索式拖死整轮', () => {
    expect(planFor(100, ['a', 'b', 'c', 'd']).tasks[0]!.resultLimit).toBe(120)
  })

  it('地图仍按检索式平摊——同一片区域的商家有限，只能换词或换网格', () => {
    const plan = localGeneratePlan({
      planId: '10000000-0000-4000-8000-00000000000a',
      draft: {
        originalInput: 'mosquito killer', companyRoles: ['distributor'], exclusions: [],
        location: { mode: 'radius', country: 'US', city: 'Austin', radiusKm: 50 }, targetCount: 100,
        channels: ['google_maps'], images: [], confirmedFields: [],
      },
    } as unknown as GenerateSearchPlanRequest, ['a', 'b', 'c', 'd'])
    expect(plan.tasks[0]!.resultLimit).toBe(25)
  })
})
