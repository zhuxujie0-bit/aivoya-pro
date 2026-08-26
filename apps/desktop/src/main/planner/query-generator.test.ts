import { describe, expect, it } from 'vitest'
import { sanitizeQueries } from './query-generator.js'
import { localGeneratePlan } from './local-planner.js'
import type { GenerateSearchPlanRequest } from '@aivoya/contracts'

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
    // 60 家目标分摊到 3 条，而不是每条各抓 60
    expect(plan.tasks.map(({ resultLimit }) => resultLimit)).toEqual([20, 20, 20])
  })

  it('falls back to the raw input when the model gave nothing usable', () => {
    const plan = localGeneratePlan(request(), undefined)
    expect(plan.tasks).toHaveLength(1)
    expect(plan.tasks[0]?.englishQuery).toBe('汽车冲压件 Germany')
    expect(plan.tasks[0]?.resultLimit).toBe(60)
  })
})
