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

const MARKET_GRID_BY_ISO = new Map(MARKETS.map((market) => [market.iso, market.grid]))

export function gridToMapPoint(grid: readonly [number, number]): MapPoint {
  return {
    x: (grid[0] + 0.5) * CELL_WIDTH,
    y: (grid[1] + 0.5) * CELL_HEIGHT,
  }
}

export function mapPointForCustomer(customer: Pick<Customer, 'countryIso'>): MapPoint {
  const grid = MARKET_GRID_BY_ISO.get(customer.countryIso) ?? MARKET_GRID_BY_ISO.get('US') ?? ORIGIN_NINGBO.grid
  return gridToMapPoint(grid)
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
