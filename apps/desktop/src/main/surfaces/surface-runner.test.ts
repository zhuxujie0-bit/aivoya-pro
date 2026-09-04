import type { SearchPlan } from '@aivoya/contracts'
import { describe, expect, it, vi } from 'vitest'
import type { PageSnapshot, SurfaceAdapter } from './surface-adapter.js'
import { SurfaceRunner } from './surface-runner.js'

const plan: SearchPlan = {
  id: '10000000-0000-4000-8000-000000000001',
  originalInput: '汽车冲压件', translatedIntent: 'automotive stamping',
  companyRoles: ['buyer'], exclusions: [], location: { mode: 'global' }, targetCount: 2, images: [],
  tasks: [
    { id: '10000000-0000-4000-8000-000000000002', surface: 'google_search', englishQuery: 'query one', resultLimit: 1, imageAssetIds: [], enabled: true, status: 'draft' },
    { id: '10000000-0000-4000-8000-000000000003', surface: 'bing_search', englishQuery: 'query two', resultLimit: 1, imageAssetIds: [], enabled: true, status: 'draft' },
  ],
}

describe('SurfaceRunner', () => {
  it('executes each query separately and stops at the global unique target', async () => {
    const browser = {
      navigate: vi.fn(),
      snapshot: vi.fn(async () => snapshot),
      execute: vi.fn(),
      allowDiscoveredUrl: vi.fn(),
    }
    const candidate = (name: string) => ({
      name, websiteUrl: `https://${name}.example/`,
      provenance: { surface: 'google_search' as const, query: name, sourceUrl: snapshot.url, sourceTitle: 'Results', collectedAt: new Date().toISOString() },
    })
    const adapter = (id: 'google_search' | 'bing_search'): SurfaceAdapter => ({
      id, version: 'test', startUrl: (task) => new URL(`https://www.${id === 'google_search' ? 'google.com' : 'bing.com'}/search?q=${task.englishQuery}`),
      inspect: () => ({ kind: 'ready' }), nextCommand: () => null,
      pageScript: () => `script:${id}`,
      extractCandidates: (_page, task) => [candidate(task.englishQuery)],
    })
    const registry = { get: (surface: 'google_search' | 'bing_search') => adapter(surface) }
    const onCandidates = vi.fn()
    const runner = new SurfaceRunner(browser, registry, { onCandidates, delay: async () => undefined })

    await runner.run(plan)

    expect(browser.navigate).toHaveBeenCalledTimes(2)
    expect(onCandidates).toHaveBeenCalledTimes(2)
    expect(runner.state()).toMatchObject({ status: 'completed', uniqueCandidateCount: 2 })
  })

  it('exposes completed task ids when paused during a later task', async () => {
    const browser = {
      navigate: vi.fn(), snapshot: vi.fn(async () => snapshot), execute: vi.fn(), allowDiscoveredUrl: vi.fn(),
    }
    const adapter = (id: 'google_search' | 'bing_search'): SurfaceAdapter => ({
      id, version: 'test', startUrl: () => new URL(`https://www.${id === 'google_search' ? 'google.com' : 'bing.com'}/search?q=test`),
      inspect: () => ({ kind: 'ready' }), nextCommand: () => null,
      pageScript: () => `script:${id}`, extractCandidates: () => [],
    })
    let delays = 0
    let pauseRunner = () => undefined
    const runner = new SurfaceRunner(browser, { get: (surface) => adapter(surface) }, {
      delay: async () => {
        delays += 1
        if (delays === 2) pauseRunner()
      },
    })
    pauseRunner = () => runner.pause()

    await runner.run(plan)

    expect(runner.state()).toMatchObject({
      status: 'idle',
      activeTaskId: plan.tasks[1]!.id,
      finishedTaskIds: [plan.tasks[0]!.id],
    })
  })

  it('stops without commands when verification is detected', async () => {
    const browser = { navigate: vi.fn(), snapshot: vi.fn(async () => snapshot), execute: vi.fn(), allowDiscoveredUrl: vi.fn() }
    const registry = { get: () => ({
      id: 'google_search', version: 'test', startUrl: () => new URL('https://www.google.com/search?q=test'),
      inspect: () => ({ kind: 'verification' as const, reason: 'captcha' }),
      pageScript: () => 'script:test',
      nextCommand: vi.fn(), extractCandidates: vi.fn(),
    }) }
    const runner = new SurfaceRunner(browser, registry, { delay: async () => undefined })

    await runner.run({ ...plan, tasks: [plan.tasks[0]!] })

    expect(runner.state()).toMatchObject({ status: 'needs_user', reason: 'captcha' })
    expect(browser.execute).not.toHaveBeenCalled()
  })

  it('persists discoveries before a later captcha interruption, so background enrichment can consume them', async () => {
    const browser = { navigate: vi.fn(), snapshot: vi.fn(), execute: vi.fn(), allowDiscoveredUrl: vi.fn() }
    const adapter: SurfaceAdapter = {
      id: 'google_search', version: 'test', startUrl: () => new URL('https://www.google.com/search?q=test'),
      pageScript: () => 'script:test',
      inspect: vi.fn()
        .mockReturnValueOnce({ kind: 'ready' })
        .mockReturnValueOnce({ kind: 'verification', reason: 'captcha' }),
      extractCandidates: () => [{ name: 'Acme', websiteUrl: 'https://acme.example/', provenance: { surface: 'google_search', query: 'q', sourceUrl: '', sourceTitle: '', collectedAt: '' } }],
      nextCommand: () => ({ kind: 'scroll', direction: 'down', pixels: 700 }),
    }
    browser.snapshot.mockResolvedValue(snapshot)
    const received: string[] = []
    const runner = new SurfaceRunner(browser, { get: () => adapter }, {
      onCandidates: (batch) => { received.push(...batch.map(({ name }) => name)) }, delay: async () => undefined,
    })

    await runner.run({ ...plan, targetCount: 2, tasks: [{ ...plan.tasks[0]!, resultLimit: 2 }] })

    expect(received).toEqual(['Acme'])
    expect(runner.state()).toMatchObject({ status: 'needs_user', uniqueCandidateCount: 1, reason: 'captcha' })
  })
})

const snapshot: PageSnapshot = {
  url: 'https://www.google.com/search?q=test', title: 'Results', visibleText: 'Results', elements: [],
}

describe('SurfaceRunner map grid', () => {
  const mapPlan: SearchPlan = {
    ...plan,
    location: { mode: 'radius', center: { latitude: 48.7758, longitude: 9.1829 }, radiusKm: 50 },
    targetCount: 2,
    tasks: [
      { id: '10000000-0000-4000-8000-000000000004', surface: 'google_maps', englishQuery: 'auto parts', resultLimit: 10, imageAssetIds: [], enabled: true, status: 'draft' },
    ],
  }

  it('以选点为中心逐格扩展，直到凑满目标数量', async () => {
    const seenCenters: Array<{ latitude: number; longitude: number } | undefined> = []
    const browser = { navigate: vi.fn(), snapshot: vi.fn(async () => snapshot), execute: vi.fn(), allowDiscoveredUrl: vi.fn() }
    let cell = 0
    const adapter: SurfaceAdapter = {
      id: 'google_maps', version: 'test',
      startUrl: (_task, cellPlan) => {
        const center = cellPlan.location.mode === 'radius' ? cellPlan.location.center : undefined
        seenCenters.push(center)
        return new URL('https://www.google.com/maps/search/auto+parts')
      },
      inspect: () => ({ kind: 'ready' }),
      pageScript: () => 'script:google_maps',
      nextCommand: () => null,
      // 每格只产出 1 家，凑满 targetCount=2 需要走两格
      extractCandidates: () => {
        cell += 1
        return [
          { name: `shop-${cell}`, websiteUrl: `https://shop-${cell}.example/`, provenance: { surface: 'google_maps' as const, query: 'q', sourceUrl: '', sourceTitle: '', collectedAt: '', distanceStatus: 'inside_radius' as const } },
        ]
      },
    }
    const persisted: string[] = []
    const runner = new SurfaceRunner(browser, { get: () => adapter }, {
      onCandidates: (batch) => { persisted.push(...batch.map(({ name }) => name)) },
      delay: async () => undefined,
    })

    await runner.run(mapPlan)

    // 第一格的格心就是用户选点，第二格是邻域偏移
    expect(seenCenters.length).toBe(2)
    expect(seenCenters[0]).toEqual({ latitude: 48.7758, longitude: 9.1829 })
    expect(seenCenters[1]).not.toEqual(seenCenters[0])
    expect(persisted).toEqual(['shop-1', 'shop-2'])
    expect(runner.state()).toMatchObject({ status: 'completed', uniqueCandidateCount: 2 })
  })

  it('目标数量按实际入库行数算，不被去重合并虚高', async () => {
    // 真实现象：连锁品牌各门店共用一个企业官网，入库时被合并成一条，
    // 但 runner 按“认到的身份”计数，界面显示「18/20 家」而列表只有 14 条。
    const browser = {
      navigate: vi.fn(), snapshot: vi.fn(async () => snapshot),
      execute: vi.fn(), allowDiscoveredUrl: vi.fn(),
    }
    let seen = 0
    const adapter: SurfaceAdapter = {
      id: 'google_maps', version: 'test',
      startUrl: () => new URL('https://www.google.com/maps/search/x'),
      inspect: () => ({ kind: 'ready' }), pageScript: () => 'script', nextCommand: () => null,
      extractCandidates: () => {
        seen += 1
        return [{
          name: `branch-${seen}`, websiteUrl: 'https://chain.example/',
          provenance: { surface: 'google_maps' as const, query: 'q', sourceUrl: '', sourceTitle: '', collectedAt: '' },
        }]
      },
    }
    // 模拟仓储：同一个官网只留一行
    const rows = new Set<string>()
    const runner = new SurfaceRunner(browser, { get: () => adapter }, {
      onCandidates: (batch) => { for (const c of batch) rows.add(c.websiteUrl ?? c.name) },
      persistedCount: () => rows.size,
      delay: async () => undefined,
    })

    await runner.run({ ...mapPlan, targetCount: 2, tasks: [mapPlan.tasks[0]!] })

    // 入库始终只有 1 行，所以永远到不了目标 2 —— 但计数必须诚实地报 1，不能报 N
    expect(runner.state().uniqueCandidateCount).toBe(1)
  })

  it('半径外的商家照样入库，只是带上距中心多远', async () => {
    // 真实场景：弗吉尼亚农村选点、半径 50km、要 100 家。
    // 曾经把圈外的直接丢掉，13 条里丢 10 条，目标永远凑不齐。
    const browser = {
      navigate: vi.fn(), snapshot: vi.fn(async () => snapshot),
      execute: vi.fn(), allowDiscoveredUrl: vi.fn(),
    }
    const adapter: SurfaceAdapter = {
      id: 'google_maps', version: 'test',
      startUrl: () => new URL('https://www.google.com/maps/search/x'),
      inspect: () => ({ kind: 'ready' }), pageScript: () => 'script', nextCommand: () => null,
      extractCandidates: () => [
        { name: 'inside', websiteUrl: 'https://inside.example/', provenance: { surface: 'google_maps' as const, query: 'q', sourceUrl: '', sourceTitle: '', collectedAt: '', distanceStatus: 'inside_radius' as const, distanceKm: 20 } },
        { name: 'outside', websiteUrl: 'https://outside.example/', provenance: { surface: 'google_maps' as const, query: 'q', sourceUrl: '', sourceTitle: '', collectedAt: '', distanceStatus: 'outside_radius' as const, distanceKm: 168 } },
      ],
    }
    const persisted: string[] = []
    const runner = new SurfaceRunner(browser, { get: () => adapter }, {
      onCandidates: (batch) => { persisted.push(...batch.map(({ name }) => name)) },
      delay: async () => undefined,
    })

    await runner.run({ ...mapPlan, targetCount: 2, tasks: [mapPlan.tasks[0]!] })

    expect(persisted).toEqual(['inside', 'outside'])
    expect(runner.state()).toMatchObject({ status: 'completed', uniqueCandidateCount: 2 })
  })
})

describe('SurfaceRunner navigation retry', () => {
  const retryPlan: SearchPlan = {
    ...plan,
    targetCount: 1,
    tasks: [{ ...plan.tasks[0]!, resultLimit: 1 }],
  }
  const adapter: SurfaceAdapter = {
    id: 'google_search', version: 'test',
    startUrl: () => new URL('https://www.google.com/search?q=retry'),
    pageScript: () => 'script:retry', inspect: () => ({ kind: 'ready' }), nextCommand: () => null,
    extractCandidates: () => [{
      name: 'Recovered Company', websiteUrl: 'https://recovered.example/',
      provenance: { surface: 'google_search', query: 'retry', sourceUrl: snapshot.url, sourceTitle: 'Results', collectedAt: new Date().toISOString() },
    }],
  }

  it('recovers when a transient ERR_FAILED succeeds on the third attempt', async () => {
    const browser = {
      navigate: vi.fn()
        .mockRejectedValueOnce(new Error("ERR_FAILED (-2) loading 'https://www.google.com/search?q=retry'"))
        .mockRejectedValueOnce(new Error('ERR_CONNECTION_RESET'))
        .mockResolvedValue(undefined),
      snapshot: vi.fn(async () => snapshot), execute: vi.fn(), allowDiscoveredUrl: vi.fn(),
    }
    const delays: number[] = []
    const runner = new SurfaceRunner(browser, { get: () => adapter }, {
      delay: async (milliseconds) => { delays.push(milliseconds) },
    })

    await runner.run(retryPlan)

    expect(browser.navigate).toHaveBeenCalledTimes(3)
    expect(delays.slice(0, 2)).toEqual([1_000, 2_000])
    expect(runner.state()).toMatchObject({ status: 'completed', uniqueCandidateCount: 1 })
  })

  it('stops after three transient failures and preserves the original error', async () => {
    const browser = {
      navigate: vi.fn(async () => { throw new Error("ERR_FAILED (-2) loading 'https://www.google.com/search?q=retry'") }),
      snapshot: vi.fn(async () => snapshot), execute: vi.fn(), allowDiscoveredUrl: vi.fn(),
    }
    const runner = new SurfaceRunner(browser, { get: () => adapter }, { delay: async () => undefined })

    await expect(runner.run(retryPlan)).rejects.toThrow(/NAVIGATION_FAILED after 3 attempts.*ERR_FAILED/u)

    expect(browser.navigate).toHaveBeenCalledTimes(3)
    expect(runner.state()).toMatchObject({ status: 'failed' })
    expect(runner.state().reason).toMatch(/ERR_FAILED/u)
  })

  it('never retries policy failures or ERR_ABORTED', async () => {
    for (const message of ['BROWSER_NAVIGATION_FORBIDDEN', 'ERR_ABORTED (-3)']) {
      const browser = {
        navigate: vi.fn(async () => { throw new Error(message) }),
        snapshot: vi.fn(async () => snapshot), execute: vi.fn(), allowDiscoveredUrl: vi.fn(),
      }
      const runner = new SurfaceRunner(browser, { get: () => adapter }, { delay: async () => undefined })

      await expect(runner.run(retryPlan)).rejects.toThrow(message)
      expect(browser.navigate).toHaveBeenCalledOnce()
    }
  })

  it('does not continue retrying when paused during the retry delay', async () => {
    const browser = {
      navigate: vi.fn(async () => { throw new Error('ERR_FAILED (-2)') }),
      snapshot: vi.fn(async () => snapshot), execute: vi.fn(), allowDiscoveredUrl: vi.fn(),
    }
    const pauseDuringDelay = vi.fn()
    const runner = new SurfaceRunner(browser, { get: () => adapter }, {
      delay: async () => { pauseDuringDelay() },
    })
    pauseDuringDelay.mockImplementation(() => runner.pause())

    await runner.run(retryPlan)

    expect(browser.navigate).toHaveBeenCalledOnce()
    expect(runner.state().status).toBe('idle')
  })
})
