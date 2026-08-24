import type { Customer } from '@/data/mock'
import { MARKETS, ORIGIN_NINGBO } from '@/data/mock'
import { WORLD_DOTS_COLS, WORLD_DOTS_ROWS } from '@/data/worldDots'

export const WORLD_MAP_WIDTH = 970
export const WORLD_MAP_HEIGHT = 380

const CELL_WIDTH = WORLD_MAP_WIDTH / WORLD_DOTS_COLS
const CELL_HEIGHT = WORLD_MAP_HEIGHT / WORLD_DOTS_ROWS

export interface MapPoint {
  x: number
  y: number
}

export interface MapViewBox {
  x: number
  y: number
  width: number
  height: number
}

export interface MarketCluster {
  countryIso: string
  count: number
  point: MapPoint
}

const MARKET_GRID_BY_ISO = new Map(MARKETS.map((market) => [market.iso, market.grid]))
const SEARCH_REGION_GRID: Array<{ pattern: RegExp; grid: readonly [number, number] }> = [
  { pattern: /\bchicago\b/i, grid: [22, 10] },
  { pattern: /\btoronto\b/i, grid: [21, 9] },
  { pattern: /\bvancouver\b/i, grid: [18, 9] },
  { pattern: /\bdallas\b/i, grid: [19, 13] },
  { pattern: /\blos angeles\b/i, grid: [17, 13] },
  { pattern: /\bhouston\b/i, grid: [20, 14] },
  { pattern: /\bmiami\b/i, grid: [24, 16] },
  { pattern: /\bnew york\b/i, grid: [24, 10] },
]

export function gridToMapPoint(grid: readonly [number, number]): MapPoint {
  return {
    x: (grid[0] + 0.5) * CELL_WIDTH,
    y: (grid[1] + 0.5) * CELL_HEIGHT,
  }
}

export function mapPointForCustomer(customer: Pick<Customer, 'countryIso'>): MapPoint | undefined {
  const grid = MARKET_GRID_BY_ISO.get(customer.countryIso)
  return grid ? gridToMapPoint(grid) : undefined
}

export function mapPointForSearchRegion(region: string | undefined): MapPoint | undefined {
  const match = SEARCH_REGION_GRID.find(({ pattern }) => region && pattern.test(region))
  return match ? gridToMapPoint(match.grid) : undefined
}

export function markerOffset(index: number, total: number): MapPoint {
  if (total <= 1) return { x: 0, y: 0 }
  const radius = Math.min(28, 10 + total * 3)
  const angle = (Math.PI * 2 * index) / total - Math.PI / 2
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
  }
}

export function clusterCustomersByMarket(customers: readonly Pick<Customer, 'countryIso'>[]): MarketCluster[] {
  const counts = new Map<string, number>()
  for (const customer of customers) {
    if (!MARKET_GRID_BY_ISO.has(customer.countryIso)) continue
    counts.set(customer.countryIso, (counts.get(customer.countryIso) ?? 0) + 1)
  }
  return [...counts.entries()].flatMap(([countryIso, count]) => {
    const point = mapPointForCustomer({ countryIso })
    return point ? [{ countryIso, count, point }] : []
  })
}

export function positionClustersForSearchRegion(
  clusters: readonly MarketCluster[],
  region: string | undefined,
): MarketCluster[] {
  const regionPoint = mapPointForSearchRegion(region)
  if (!regionPoint || clusters.length !== 1) return [...clusters]
  return [{ ...clusters[0], point: regionPoint }]
}

export function defaultZoomIndexForMarketCount(marketCount: number): number {
  return marketCount === 1 ? 2 : 0
}

export function centroid(points: readonly MapPoint[]): MapPoint {
  if (points.length === 0) return gridToMapPoint(MARKET_GRID_BY_ISO.get('US') ?? ORIGIN_NINGBO.grid)
  return points.reduce(
    (sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length }),
    { x: 0, y: 0 },
  )
}

export function zoomedViewBox(input: { center: MapPoint; zoom: number }): MapViewBox {
  const zoom = Math.max(1, input.zoom)
  const width = WORLD_MAP_WIDTH / zoom
  const height = WORLD_MAP_HEIGHT / zoom
  return {
    x: clamp(input.center.x - width / 2, 0, WORLD_MAP_WIDTH - width),
    y: clamp(input.center.y - height / 2, 0, WORLD_MAP_HEIGHT - height),
    width,
    height,
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}
