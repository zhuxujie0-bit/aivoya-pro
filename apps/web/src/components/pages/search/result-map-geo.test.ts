import { describe, expect, it } from 'vitest'
import { mapPointForCustomer, WORLD_MAP_HEIGHT, WORLD_MAP_WIDTH, zoomedViewBox } from './result-map-geo'

describe('result map geometry', () => {
  it('places US buyer results inside the world map instead of outside-list fallback space', () => {
    const point = mapPointForCustomer({ countryIso: 'US' })

    expect(point.x).toBeGreaterThan(0)
    expect(point.x).toBeLessThan(WORLD_MAP_WIDTH)
    expect(point.y).toBeGreaterThan(0)
    expect(point.y).toBeLessThan(WORLD_MAP_HEIGHT)
  })

  it('keeps a zoomed map viewport within the world map bounds', () => {
    const viewBox = zoomedViewBox({
      center: mapPointForCustomer({ countryIso: 'US' }),
      zoom: 2,
    })

    expect(viewBox.width).toBe(WORLD_MAP_WIDTH / 2)
    expect(viewBox.height).toBe(WORLD_MAP_HEIGHT / 2)
    expect(viewBox.x).toBeGreaterThanOrEqual(0)
    expect(viewBox.y).toBeGreaterThanOrEqual(0)
    expect(viewBox.x + viewBox.width).toBeLessThanOrEqual(WORLD_MAP_WIDTH)
    expect(viewBox.y + viewBox.height).toBeLessThanOrEqual(WORLD_MAP_HEIGHT)
  })
})
