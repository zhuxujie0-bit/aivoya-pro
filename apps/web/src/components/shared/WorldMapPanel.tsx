import { useState } from 'react'
import { Globe } from 'lucide-react'
import { EmptyState } from '@/components/shared/EmptyState'
import { fmtNum } from '@/data/mock'
import { WORLD_DOTS, WORLD_DOTS_COLS, WORLD_DOTS_ROWS } from '@/data/worldDots'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import { countryDisplayName, normalizeCountryIdentity } from '@/lib/country-normalization'

const VW = 970
const VH = 380
const CW = VW / WORLD_DOTS_COLS
const CH = VH / WORLD_DOTS_ROWS

const gx = (c: number) => (c + 0.5) * CW
const gy = (r: number) => (r + 0.5) * CH
const MARKET_GRID_BY_ISO: Record<string, readonly [number, number]> = {
  DE: [48, 8], US: [20, 12], MX: [18, 16], PL: [50, 8], AE: [60, 16], VN: [74, 19], BR: [31, 27],
}

interface WorldMapPanelProps {
  markets: readonly WorldMarket[]
  loading?: boolean
  error?: string | null
  /** 右侧 Top 市场列表 */
  showList?: boolean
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
 * 同一国家在生产数据里可能以多条记录出现（如「美国」「United States」「USA」三种写法各一条）。
 * 按 country-normalization 的规范身份合并（找不到规范身份时退回原始 iso），customers/monthlyNew
 * 求和，避免 Top 市场列表出现重复国家（收敛改造 2026-09-14）。
 */
function dedupeMarketsByCountry(markets: readonly WorldMarket[]): WorldMarket[] {
  const merged = new Map<string, WorldMarket>()
  for (const m of markets) {
    const identity = normalizeCountryIdentity(m.country) ?? normalizeCountryIdentity(m.iso)
    const key = identity?.iso ?? m.iso
    const existing = merged.get(key)
    merged.set(key, existing
      ? { ...existing, customers: existing.customers + m.customers, monthlyNew: existing.monthlyNew + m.monthlyNew }
      : { ...m, iso: key })
  }
  return [...merged.values()]
}

/**
 * 世界地图客户分布（design.md §7.7）：SVG 点阵（陆地 sand-300）+ 目标市场 amber 脉冲动点
 * + 右侧 Top 市场列表。租户所在地未由当前会话提供，不画出发点或连线。
 */
export function WorldMapPanel({ markets, loading = false, error, showList = true, fallbackImage = false, className }: WorldMapPanelProps) {
  const { locale, t } = useLanguage()
  const [hover, setHover] = useState<WorldMarket | null>(null)
  const deduped = dedupeMarketsByCountry(markets)
  const sorted = [...deduped].sort((a, b) => b.customers - a.customers)
  const maxCustomers = sorted[0]?.customers ?? 1

  if (loading) return <div className={cn('h-[380px] animate-pulse rounded-md bg-sand-100', className)} aria-label={t('shared.marketDataLoading')} />
  if (error || sorted.length === 0) {
    return <EmptyState icon={Globe} title={t('shared.noMarketDistribution')} description={error ?? t('shared.noRecognizedLeadCountries')} className={cn('h-[380px] py-8', className)} />
  }

  return (
    <div className={cn('flex gap-5', className)}>
      {/* 地图区 */}
      <div className="relative min-w-0 flex-1">
        {fallbackImage ? (
          <img src="./empty-map.png" alt={t('shared.worldCustomerDistribution')} className="h-auto w-full" />
        ) : (
          <svg viewBox={`0 0 ${VW} ${VH}`} className="block h-auto w-full" role="img" aria-label={t('shared.worldCustomerDistribution')}>
            {/* 陆地点阵 */}
            {WORLD_DOTS.map(([c, r]) => (
              <circle key={`${c}-${r}`} cx={gx(c)} cy={gy(r)} r={2.3} fill="#D6CFC0" />
            ))}
            {/* 市场脉冲动点 */}
            {sorted.map((m) => {
              const grid = marketGrid(m.iso)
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
          </svg>
        )}
        {/* hover tooltip */}
        {hover && (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-md bg-pine-950 px-2.5 py-1.5 text-caption text-white shadow-raised"
            style={{
              left: `${(((marketGrid(hover.iso)?.[0] ?? 0) + 0.5) / WORLD_DOTS_COLS) * 100}%`,
              top: `${(((marketGrid(hover.iso)?.[1] ?? 0) + 0.5) / WORLD_DOTS_ROWS) * 100}%`,
              transform: 'translate(-50%, -120%)',
            }}
          >
            <p className="font-medium">{countryDisplayName(hover.iso, locale)}</p>
            <p className="text-pine-300">
              {t(hover.customers === 1 ? 'shared.oneCustomerThisMonth' : 'shared.customerCountThisMonth', {
                customers: fmtNum(hover.customers),
                monthlyNew: hover.monthlyNew,
              })}
            </p>
          </div>
        )}
        {/* 图例 */}
        <div className="mt-2 flex items-center gap-4 text-caption text-sand-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-sand-300" /> {t('shared.land')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> {t('shared.targetMarket')}
          </span>
        </div>
      </div>

      {/* 右侧 Top 市场列表 */}
      {showList && (
        <div className="w-[228px] shrink-0">
          <p className="mb-2 text-caption font-medium text-sand-600">{t('shared.topMarkets')}</p>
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
                <span className="min-w-0 flex-1 truncate text-body-sm text-sand-800">{countryDisplayName(m.iso, locale)}</span>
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

function marketGrid(iso: string): readonly [number, number] | undefined {
  return Object.hasOwn(MARKET_GRID_BY_ISO, iso) ? MARKET_GRID_BY_ISO[iso] : undefined
}
