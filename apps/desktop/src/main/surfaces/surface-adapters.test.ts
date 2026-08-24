import { describe, expect, it } from 'vitest'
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
