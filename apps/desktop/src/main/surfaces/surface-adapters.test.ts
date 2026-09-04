import { describe, expect, it } from 'vitest'
import { queryWithLocation } from './google-search-v1.js'
import { GoogleLensV1 } from './google-lens-v1.js'
import { createSurfaceRegistry } from './surface-registry.js'
import type { PageSnapshot } from './surface-adapter.js'

const google = snapshot('https://www.google.com/search?q=stamping', [
  { id: 'result-1', kind: 'search_result', text: 'Example Stamping GmbH | Contact', href: 'https://example.de/' },
])
const bing = snapshot('https://www.bing.com/search?q=stamping', [
  { id: 'result-1', kind: 'search_result', text: 'Example Stamping GmbH', href: 'https://example.de/' },
])
const googleMaps = snapshot('https://www.google.com/maps/search/stamping', [
  { id: 'place-1', kind: 'map_place', text: 'Example Stamping GmbH', href: 'https://example.de/', externalId: 'ChIJ-example', latitude: 48.78, longitude: 9.18 },
])
const bingMaps = snapshot('https://www.bing.com/maps?q=stamping', [
  { id: 'place-1', kind: 'map_place', text: 'Example Stamping GmbH', href: 'https://example.de/', latitude: 48.78, longitude: 9.18 },
])
const visual = snapshot('https://lens.google.com/uploadbyurl', [
  { id: 'image-1', kind: 'image_result', text: 'Example stamping supplier', href: 'https://example.de/' },
])

describe('search and map surface adapters', () => {
  const registry = createSurfaceRegistry()

  it.each([
    ['google_search', google, 'example.de'],
    ['bing_search', bing, 'example.de'],
    ['google_maps', googleMaps, 'ChIJ-example'],
    ['bing_maps', bingMaps, 'example.de'],
  ] as const)('extracts attributable candidates from %s', (surface, page, identity) => {
    const result = registry.get(surface).extractCandidates(page, task(surface))
    expect(JSON.stringify(result)).toContain(identity)
    expect(result[0]?.provenance.surface).toBe(surface)
  })

  it('records map radius qualification and stops on verification', () => {
    const adapter = registry.get('google_maps')
    const result = adapter.extractCandidates(googleMaps, task('google_maps'), {
      center: { latitude: 48.7758, longitude: 9.1829 }, radiusKm: 50,
    })
    expect(result[0]?.provenance).toMatchObject({ radiusKm: 50, distanceStatus: 'inside_radius' })
    expect(adapter.inspect(snapshot('https://www.google.com/sorry/index', [], 'Our systems have detected unusual traffic')))
      .toMatchObject({ kind: 'verification' })
  })

  it('attributes visual candidates to the confirmed plan image', () => {
    const imageTask = {
      ...task('google_search'),
      surface: 'google_lens' as const,
      imageAssetIds: ['10000000-0000-4000-8000-000000000009'],
    }
    const result = registry.get('google_lens').extractCandidates(visual, imageTask)
    expect(result[0]?.provenance).toMatchObject({
      surface: 'google_lens',
      imageAssetIds: imageTask.imageAssetIds,
    })
  })

  it('uses the Google Images source brand as candidate name and retains the result title', () => {
    const imageTask = {
      ...task('google_search'), surface: 'google_lens' as const, imageAssetIds: [],
    }
    const page = snapshot('https://www.google.com/search?q=fasteners&udm=2', [{
      id: 'image-brand', kind: 'image_result', text: 'Robust Special Metals',
      resultTitle: 'Stainless Steel Fasteners Manufacturer, Supplier in Germany',
      href: 'https://www.robustspecialmetals.example/stainless-steel-fasteners/',
      imageUrl: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:robust',
    }])
    const result = registry.get('google_lens').extractCandidates(page, imageTask)

    expect(result[0]).toMatchObject({
      name: 'Robust Special Metals',
      resultTitle: 'Stainless Steel Fasteners Manufacturer, Supplier in Germany',
      imageUrl: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:robust',
    })
  })

  it('waits for lazy-loaded thumbnails in keyword Google Images but keeps legacy Lens results', () => {
    const page = snapshot('https://www.google.com/search?q=fasteners&udm=2', [
      { id: 'loaded', kind: 'image_result', text: 'Loaded Fasteners', href: 'https://loaded.example/', imageUrl: 'https://encrypted-tbn0.gstatic.com/images?q=loaded' },
      { id: 'lazy', kind: 'image_result', text: 'Lazy Fasteners', href: 'https://lazy.example/' },
    ])
    const keywordTask = { ...task('google_search'), surface: 'google_lens' as const, resultLimit: 2, imageAssetIds: [] }
    const legacyTask = { ...keywordTask, imageAssetIds: ['10000000-0000-4000-8000-000000000009'] }

    expect(registry.get('google_lens').extractCandidates(page, keywordTask).map(({ name }) => name)).toEqual(['Loaded Fasteners'])
    expect(registry.get('google_lens').extractCandidates(page, legacyTask).map(({ name }) => name)).toEqual(['Loaded Fasteners', 'Lazy Fasteners'])

    const afterScroll = snapshot(page.url, [{
      id: 'lazy', kind: 'image_result', text: 'Lazy Fasteners', href: 'https://lazy.example/',
      imageUrl: 'https://encrypted-tbn0.gstatic.com/images?q=lazy',
    }])
    expect(registry.get('google_lens').extractCandidates(afterScroll, keywordTask).map(({ name }) => name)).toEqual(['Lazy Fasteners'])
  })

  it('opens keyword Google Images with udm=2 when no legacy Lens upload is attached', () => {
    const adapter = new GoogleLensV1()
    const url = adapter.startUrl({
      id: '10000000-0000-4000-8000-000000000009', surface: 'google_lens', englishQuery: 'stainless fasteners',
      resultLimit: 20, imageAssetIds: [], enabled: true, status: 'draft',
    }, {
      id: '10000000-0000-4000-8000-000000000008', originalInput: 'stainless fasteners', translatedIntent: 'stainless fasteners',
      companyRoles: ['distributor'], exclusions: [], location: { mode: 'area', country: 'Germany' }, targetCount: 20, images: [], tasks: [],
    })

    expect(url.pathname).toBe('/search')
    expect(url.searchParams.get('q')).toBe('stainless fasteners Germany')
    expect(url.searchParams.get('udm')).toBe('2')
  })
})

function task(surface: 'google_search' | 'bing_search' | 'google_maps' | 'bing_maps') {
  return {
    id: '10000000-0000-4000-8000-000000000001', surface,
    englishQuery: 'automotive stamping buyers', resultLimit: 50,
    imageAssetIds: [], enabled: true, status: 'draft' as const,
  }
}

function snapshot(url: string, elements: PageSnapshot['elements'], visibleText = 'Results'): PageSnapshot {
  return { url, title: 'Results', visibleText, elements }
}

describe('检索式拼接国家', () => {
  const plan = (country: string) => ({
    location: { mode: 'area' as const, country },
  } as unknown as Parameters<typeof queryWithLocation>[1])

  it('检索式里已经有国家时不再重复追加', () => {
    // 真机截图里出现过 "mosquito killer distributor us us"
    expect(queryWithLocation('mosquito killer distributor us', plan('US')))
      .toBe('mosquito killer distributor us')
  })

  it('没有国家时正常追加', () => {
    expect(queryWithLocation('mosquito killer distributor', plan('US')))
      .toBe('mosquito killer distributor US')
  })
})
