import { useState } from 'react'
import { Globe } from 'lucide-react'
import { EmptyState } from '@/components/shared/EmptyState'
import { fmtNum } from '@/data/mock'
import { WORLD_DOTS, WORLD_DOTS_COLS, WORLD_DOTS_ROWS } from '@/data/worldDots'
import { cn } from '@/lib/utils'

const VW = 970
const VH = 380
const CW = VW / WORLD_DOTS_COLS
const CH = VH / WORLD_DOTS_ROWS

const gx = (c: number) => (c + 0.5) * CW
const gy = (r: number) => (r + 0.5) * CH
const ORIGIN_NINGBO = { name: '宁波', grid: [78, 14] as const }
const MARKET_GRID_BY_ISO: Record<string, readonly [number, number]> = {
  DE: [48, 8], US: [20, 12], MX: [18, 16], PL: [50, 8], AE: [60, 16], VN: [74, 19], BR: [31, 27],
}

/** 五角星 path（宁波出发点标记） */
function starPath(cx: number, cy: number, r: number): string {
  const pts: string[] = []
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45
    const a = (Math.PI / 5) * i - Math.PI / 2
    pts.push(`${(cx + rad * Math.cos(a)).toFixed(1)},${(cy + rad * Math.sin(a)).toFixed(1)}`)
  }
  return `M${pts.join('L')}Z`
}

/** 市场间弧线（宁波 → 各市场，向上弯曲的二次贝塞尔） */
function arcPath(x1: number, y1: number, x2: number, y2: number): string {
  const mx = (x1 + x2) / 2
  const my = Math.min(y1, y2) - Math.abs(x2 - x1) * 0.22 - 16
  return `M${x1},${y1} Q${mx},${my} ${x2},${y2}`
}

interface WorldMapPanelProps {
  markets: readonly WorldMarket[]
  loading?: boolean
  error?: string | null
  /** 右侧 Top 市场列表 */
  showList?: boolean
  /** 宁波 → 各市场浅弧虚线（dash 流动） */
  showArcs?: boolean
  /** 兜底静态底图（empty-map.png）替代 SVG 点阵 */
  fallbackImage?: boolean
  className?: string
}

export interface WorldMarket {
  country: string
  iso: string
  customers: number
  monthlyNew: number
}

/**
 * 世界地图客户分布（design.md §7.7）：SVG 点阵（陆地 sand-300）+ 目标市场 amber 脉冲动点
 * + 宁波出发点 pine-600 星标 + 右侧 Top 市场列表。
 */
export function WorldMapPanel({ markets, loading = false, error, showList = true, showArcs = true, fallbackImage = false, className }: WorldMapPanelProps) {
  const [hover, setHover] = useState<WorldMarket | null>(null)
  const sorted = [...markets].sort((a, b) => b.customers - a.customers)
  const maxCustomers = sorted[0]?.customers ?? 1

  if (loading) return <div className={cn('h-[380px] animate-pulse rounded-md bg-sand-100', className)} aria-label="市场数据加载中" />
  if (error || sorted.length === 0) {
    return <EmptyState icon={Globe} title="暂无市场分布" description={error ?? '线索还没有关联到可识别的国家。'} className={cn('h-[380px] py-8', className)} />
  }

  return (
    <div className={cn('flex gap-5', className)}>
      {/* 地图区 */}
      <div className="relative min-w-0 flex-1">
        {fallbackImage ? (
          <img src="./empty-map.png" alt="世界地图客户分布" className="h-auto w-full" />
        ) : (
          <svg viewBox={`0 0 ${VW} ${VH}`} className="block h-auto w-full" role="img" aria-label="世界地图客户分布">
            {/* 陆地点阵 */}
            {WORLD_DOTS.map(([c, r]) => (
              <circle key={`${c}-${r}`} cx={gx(c)} cy={gy(r)} r={2.3} fill="#D6CFC0" />
            ))}
            {/* 宁波 → 市场弧线（dash 流动 3s 由 animate-dash 近似，design §7.7） */}
            {showArcs &&
              sorted.map((m) => {
                const grid = MARKET_GRID_BY_ISO[m.iso]
                if (!grid) return null
                return (
                <path
                  key={`arc-${m.iso}`}
                  d={arcPath(gx(ORIGIN_NINGBO.grid[0]), gy(ORIGIN_NINGBO.grid[1]), gx(grid[0]), gy(grid[1]))}
                  fill="none"
                  stroke="#7AAE97"
                  strokeWidth={1}
                  strokeDasharray="6 6"
                  className="animate-dash"
                  opacity={0.7}
                />
                )
              })}
            {/* 市场脉冲动点 */}
            {sorted.map((m) => {
              const grid = MARKET_GRID_BY_ISO[m.iso]
              if (!grid) return null
              const x = gx(grid[0])
              const y = gy(grid[1])
              return (
                <g
                  key={m.iso}
                  className="cursor-pointer"
                  onMouseEnter={() => setHover(m)}
                  onMouseLeave={() => setHover(null)}
                >
                  <circle cx={x} cy={y} r={4} fill="#D98E2B" opacity={0.55}>
                    <animate attributeName="r" values="4;13" dur="2s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.55;0" dur="2s" repeatCount="indefinite" />
                  </circle>
                  <circle cx={x} cy={y} r={4} fill="#D98E2B" stroke="#fff" strokeWidth={1.2} />
                </g>
              )
            })}
            {/* 宁波出发点 */}
            <path
              d={starPath(gx(ORIGIN_NINGBO.grid[0]), gy(ORIGIN_NINGBO.grid[1]), 7)}
              fill="#265947"
              stroke="#fff"
              strokeWidth={1.2}
            />
          </svg>
        )}
        {/* hover tooltip */}
        {hover && (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-md bg-pine-950 px-2.5 py-1.5 text-caption text-white shadow-raised"
            style={{
              left: `${(((MARKET_GRID_BY_ISO[hover.iso]?.[0] ?? 0) + 0.5) / WORLD_DOTS_COLS) * 100}%`,
              top: `${(((MARKET_GRID_BY_ISO[hover.iso]?.[1] ?? 0) + 0.5) / WORLD_DOTS_ROWS) * 100}%`,
              transform: 'translate(-50%, -120%)',
            }}
          >
            <p className="font-medium">{hover.country}</p>
            <p className="text-pine-300">客户 {fmtNum(hover.customers)} · 本月 +{hover.monthlyNew}</p>
          </div>
        )}
        {/* 图例 */}
        <div className="mt-2 flex items-center gap-4 text-caption text-sand-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-sand-300" /> 陆地
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> 目标市场
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-[2px] bg-pine-600" /> 宁波 · 出发点
          </span>
        </div>
      </div>

      {/* 右侧 Top 市场列表 */}
      {showList && (
        <div className="w-[228px] shrink-0">
          <p className="mb-2 text-caption font-medium text-sand-600">Top 市场</p>
          <ul className="flex flex-col">
            {sorted.map((m, i) => (
              <li
                key={m.iso}
                className="flex items-center gap-2.5 border-b border-sand-200 py-2 last:border-0"
              >
                <span className="w-6 text-caption text-sand-400">{String(i + 1).padStart(2, '0')}</span>
                <span className="rounded bg-sand-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-sand-600">
                  {m.iso}
                </span>
                <span className="min-w-0 flex-1 truncate text-body-sm text-sand-800">{m.country}</span>
                <span className="flex flex-col items-end">
                  <span className="font-mono text-body-sm font-medium text-sand-900">{fmtNum(m.customers)}</span>
                  <span className="text-[10px] text-success">+{m.monthlyNew}</span>
                </span>
                <span className="h-1 w-10 overflow-hidden rounded-full bg-sand-200">
                  <span
                    className="block h-full rounded-full bg-pine-600"
                    style={{ width: `${(m.customers / maxCustomers) * 100}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
