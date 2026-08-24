import { describe, expect, it } from 'vitest'
import type { Customer } from '@/data/mock'
import {
  clusterCustomersByMarket,
  defaultZoomIndexForMarketCount,
  gridToMapPoint,
  mapPointForSearchRegion,
  mapPointForCustomer,
  positionClustersForSearchRegion,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_WIDTH,
  zoomedViewBox,
} from './result-map-geo'

describe('result map geometry', () => {
  it('places US buyer results inside the world map instead of outside-list fallback space', () => {
    const point = mapPointForCustomer({ countryIso: 'US' })
    if (!point) throw new Error('Expected US to have a map point')

    expect(point.x).toBeGreaterThan(0)
    expect(point.x).toBeLessThan(WORLD_MAP_WIDTH)
    expect(point.y).toBeGreaterThan(0)
    expect(point.y).toBeLessThan(WORLD_MAP_HEIGHT)
  })

  it('keeps a zoomed map viewport within the world map bounds', () => {
    const center = mapPointForCustomer({ countryIso: 'US' })
    if (!center) throw new Error('Expected US to have a map point')
    const viewBox = zoomedViewBox({
      center,
      zoom: 2,
    })

    expect(viewBox.width).toBe(WORLD_MAP_WIDTH / 2)
    expect(viewBox.height).toBe(WORLD_MAP_HEIGHT / 2)
    expect(viewBox.x).toBeGreaterThanOrEqual(0)
    expect(viewBox.y).toBeGreaterThanOrEqual(0)
    expect(viewBox.x + viewBox.width).toBeLessThanOrEqual(WORLD_MAP_WIDTH)
    expect(viewBox.y + viewBox.height).toBeLessThanOrEqual(WORLD_MAP_HEIGHT)
  })

  it('collapses customers in one market into one countable map cluster', () => {
    const clusters = clusterCustomersByMarket([
      { id: 'us-1', countryIso: 'US' },
      { id: 'us-2', countryIso: 'US' },
      { id: 'de-1', countryIso: 'DE' },
    ] as Customer[])

    expect(clusters.map((cluster) => ({ countryIso: cluster.countryIso, count: cluster.count }))).toEqual([
      { countryIso: 'US', count: 2 },
      { countryIso: 'DE', count: 1 },
    ])
  })

  it('does not place unknown-country V2 results at the United States fallback marker', () => {
    expect(mapPointForCustomer({ countryIso: '--' })).toBeUndefined()
    expect(clusterCustomersByMarket([{ id: 'unknown-1', countryIso: '--' }] as Customer[])).toEqual([])
  })

  it('opens a single-market result set at market zoom instead of the whole world', () => {
    expect(defaultZoomIndexForMarketCount(1)).toBe(2)
    expect(defaultZoomIndexForMarketCount(2)).toBe(0)
  })

  it('uses the selected Chicago region as the market focus point', () => {
    expect(mapPointForSearchRegion('United States · Illinois · Chicago')).toEqual(gridToMapPoint([22, 10]))
  })

  it('places a single-market cluster at the selected city', () => {
    const clusters = clusterCustomersByMarket([
      { id: 'us-1', countryIso: 'US' },
      { id: 'us-2', countryIso: 'US' },
    ] as Customer[])

    expect(positionClustersForSearchRegion(clusters, 'United States · Illinois · Chicago')).toMatchObject([
      { countryIso: 'US', count: 2, point: gridToMapPoint([22, 10]) },
    ])
  })
})
