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

  it('stops without commands when verification is detected', async () => {
    const browser = { navigate: vi.fn(), snapshot: vi.fn(async () => snapshot), execute: vi.fn(), allowDiscoveredUrl: vi.fn() }
    const registry = { get: () => ({
      id: 'google_search', version: 'test', startUrl: () => new URL('https://www.google.com/search?q=test'),
      inspect: () => ({ kind: 'verification' as const, reason: 'captcha' }),
      nextCommand: vi.fn(), extractCandidates: vi.fn(),
    }) }
    const runner = new SurfaceRunner(browser, registry, { delay: async () => undefined })

    await runner.run({ ...plan, tasks: [plan.tasks[0]!] })

    expect(runner.state()).toMatchObject({ status: 'needs_user', reason: 'captcha' })
    expect(browser.execute).not.toHaveBeenCalled()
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

  it('expands across grid cells until target is reached and drops outside-radius results', async () => {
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
      nextCommand: () => null,
      extractCandidates: () => {
        cell += 1
        return [
          { name: `near-${cell}`, websiteUrl: `https://near-${cell}.example/`, provenance: { surface: 'google_maps' as const, query: 'q', sourceUrl: '', sourceTitle: '', collectedAt: '', distanceStatus: 'inside_radius' as const } },
          { name: `far-${cell}`, websiteUrl: `https://far-${cell}.example/`, provenance: { surface: 'google_maps' as const, query: 'q', sourceUrl: '', sourceTitle: '', collectedAt: '', distanceStatus: 'outside_radius' as const } },
        ]
      },
    }
    const persisted: string[] = []
    const runner = new SurfaceRunner(browser, { get: () => adapter }, {
      onCandidates: (batch) => { persisted.push(...batch.map(({ name }) => name)) },
      delay: async () => undefined,
    })

    await runner.run(mapPlan)

    // 每格只贡献 1 家圈内企业，第二格凑满目标后即停止
    expect(seenCenters.length).toBe(2)
    expect(seenCenters[0]).toEqual({ latitude: 48.7758, longitude: 9.1829 })
    expect(seenCenters[1]).not.toEqual(seenCenters[0])
    // 圈外企业一律丢弃，不入库也不计数
    expect(persisted).toEqual(['near-1', 'near-2'])
    expect(runner.state()).toMatchObject({ status: 'completed', uniqueCandidateCount: 2 })
  })
})
