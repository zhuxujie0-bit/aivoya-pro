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

/**
 * 额外国家的近似点阵坐标（97×38 网格，与 MARKETS.grid / worldDots 同源）。
 * 由经纬度线性映射到网格：col ≈ 20 + (lon+98)*0.259，row ≈ 8 + (51-lat)*0.333，
 * 再对照 worldDots 微调，使气泡落在陆地点上。MARKETS 已覆盖的国家不重复列出。
 */
const EXTRA_GRID_BY_ISO: ReadonlyArray<readonly [string, readonly [number, number]]> = [
  // North America
  ['CA', [21, 6]],
  // Europe
  ['GB', [45, 7]],
  ['FR', [46, 9]],
  ['IT', [49, 11]],
  ['ES', [44, 12]],
  ['NL', [47, 8]],
  ['BE', [47, 8]],
  ['CH', [47, 10]],
  ['SE', [49, 4]],
  ['AT', [49, 9]],
  ['CZ', [49, 8]],
  ['PT', [43, 12]],
  ['GR', [51, 12]],
  ['RU', [69, 5]],
  ['TR', [54, 12]],
  // Middle East / Africa
  ['SA', [57, 17]],
  ['EG', [53, 16]],
  ['ZA', [52, 34]],
  ['NG', [47, 22]],
  // South / Southeast / East Asia
  ['CN', [72, 12]],
  ['IN', [66, 18]],
  ['PK', [63, 15]],
  ['BD', [69, 17]],
  ['JP', [81, 13]],
  ['KR', [78, 13]],
  ['TW', [77, 17]],
  ['HK', [75, 18]],
  ['TH', [72, 20]],
  ['ID', [75, 26]],
  ['MY', [72, 24]],
  ['SG', [72, 25]],
  ['PH', [77, 21]],
  // Oceania
  ['AU', [80, 32]],
  ['NZ', [91, 35]],
  // South America
  ['AR', [29, 36]],
  ['CL', [27, 35]],
  ['CO', [26, 24]],
]

// MARKETS.grid 优先（保留原有精确坐标），再叠加扩展国家坐标。
const MARKET_GRID_BY_ISO = new Map<string, readonly [number, number]>([
  ...EXTRA_GRID_BY_ISO,
  ...MARKETS.map((market) => [market.iso, market.grid] as const),
])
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
