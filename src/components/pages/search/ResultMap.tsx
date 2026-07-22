import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Minus, Plus, RotateCcw } from 'lucide-react'
import type { Customer } from '@/data/mock'
import { ORIGIN_NINGBO } from '@/data/mock'
import { WORLD_DOTS } from '@/data/worldDots'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  centroid,
  gridToMapPoint,
  mapPointForCustomer,
  markerOffset,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_WIDTH,
  zoomedViewBox,
} from './result-map-geo'

const ZOOM_LEVELS = [1, 1.45, 2.05, 2.75] as const

interface ResultMapProps {
  results: readonly Customer[]
}

interface ResultMapMarker {
  customer: Customer
  x: number
  y: number
  groupSize: number
}

/** 结果区小地图：世界点阵 + 目标客户分布 + 可缩放视窗 */
export function ResultMap({ results }: ResultMapProps) {
  const [hover, setHover] = useState<string | null>(null)
  const [zoomIndex, setZoomIndex] = useState(0)
  const zoom = ZOOM_LEVELS[zoomIndex]

  const markers = useMemo(() => {
    const byIso = new Map<string, Customer[]>()
    for (const customer of results) {
      const group = byIso.get(customer.countryIso) ?? []
      group.push(customer)
      byIso.set(customer.countryIso, group)
    }

    return results.map((customer): ResultMapMarker => {
      const group = byIso.get(customer.countryIso) ?? [customer]
      const base = mapPointForCustomer(customer)
      const offset = markerOffset(group.findIndex((item) => item.id === customer.id), group.length)
      return {
        customer,
        x: base.x + offset.x,
        y: base.y + offset.y,
        groupSize: group.length,
      }
    })
  }, [results])

  const activeCountries = useMemo(
    () => [...new Set(results.map((customer) => customer.countryIso))],
    [results],
  )
  const focusPoint = useMemo(() => centroid(markers), [markers])
  const viewBox = zoomedViewBox({ center: focusPoint, zoom })
  const origin = gridToMapPoint(ORIGIN_NINGBO.grid)
  const hoveredMarker = markers.find((marker) => marker.customer.id === hover)

  return (
    <div className="flex h-full flex-col">
      <div className="relative h-[360px] overflow-hidden rounded-md bg-white">
        <svg
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
          preserveAspectRatio="xMidYMid meet"
          className="h-full w-full transition-all duration-300 ease-out"
          role="img"
          aria-label="世界地图客户分布"
        >
          <rect x="0" y="0" width={WORLD_MAP_WIDTH} height={WORLD_MAP_HEIGHT} fill="#fff" />

          {WORLD_DOTS.map(([c, r]) => {
            const point = gridToMapPoint([c, r])
            return <circle key={`${c}-${r}`} cx={point.x} cy={point.y} r={2.2} fill="#D6CFC0" />
          })}

          {activeCountries.map((iso) => {
            const target = mapPointForCustomer({ countryIso: iso })
            return (
              <path
                key={`arc-${iso}`}
                d={arcPath(origin.x, origin.y, target.x, target.y)}
                fill="none"
                stroke="#7AAE97"
                strokeWidth={1}
                strokeDasharray="6 6"
                opacity={0.72}
              />
            )
          })}

          <path
            d={starPath(origin.x, origin.y, 7)}
            fill="#265947"
            stroke="#fff"
            strokeWidth={1.2}
          />

          {markers.map((marker, index) => (
            <motion.g
              key={marker.customer.id}
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1], delay: 0.08 * index }}
              className="cursor-pointer"
              onMouseEnter={() => setHover(marker.customer.id)}
              onMouseLeave={() => setHover(null)}
            >
              <circle cx={marker.x} cy={marker.y} r={4.4} fill="#D98E2B" opacity={0.55}>
                <animate attributeName="r" values="4.4;13" dur="2s" repeatCount="indefinite" />
                <animate attributeName="opacity" values="0.55;0" dur="2s" repeatCount="indefinite" />
              </circle>
              <circle cx={marker.x} cy={marker.y} r={4.8} fill="#D98E2B" stroke="#fff" strokeWidth={1.2} />
              {marker.groupSize > 1 && (
                <text
                  x={marker.x + 7}
                  y={marker.y - 6}
                  fill="#265947"
                  fontSize="10"
                  fontWeight="700"
                >
                  {marker.customer.scores.credibility}
                </text>
              )}
            </motion.g>
          ))}
        </svg>

        {hoveredMarker && (
          <div
            className="pointer-events-none absolute z-10 max-w-[230px] -translate-x-1/2 rounded-md bg-pine-950 px-2.5 py-1.5 text-caption text-white shadow-raised"
            style={{
              left: `${((hoveredMarker.x - viewBox.x) / viewBox.width) * 100}%`,
              top: `${((hoveredMarker.y - viewBox.y) / viewBox.height) * 100}%`,
              transform: 'translate(-50%, -120%)',
            }}
          >
            <p className="truncate font-medium">{hoveredMarker.customer.company}</p>
            <p className="whitespace-nowrap text-pine-300">
              {hoveredMarker.customer.countryIso} · {hoveredMarker.customer.country} · 匹配度 {hoveredMarker.customer.scores.credibility}
            </p>
          </div>
        )}

        <div className="absolute right-3 top-3 flex items-center gap-1 rounded-full border border-sand-200 bg-white/90 p-1 shadow-card backdrop-blur">
          <MapControl
            label="缩小地图"
            disabled={zoomIndex === 0}
            onClick={() => setZoomIndex((current) => Math.max(0, current - 1))}
          >
            <Minus size={14} />
          </MapControl>
          <span className="min-w-10 text-center font-mono text-[11px] text-sand-600">
            {Math.round(zoom * 100)}%
          </span>
          <MapControl
            label="放大地图"
            disabled={zoomIndex === ZOOM_LEVELS.length - 1}
            onClick={() => setZoomIndex((current) => Math.min(ZOOM_LEVELS.length - 1, current + 1))}
          >
            <Plus size={14} />
          </MapControl>
          <MapControl label="重置地图" disabled={zoomIndex === 0} onClick={() => setZoomIndex(0)}>
            <RotateCcw size={14} />
          </MapControl>
        </div>

        <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-3 rounded-full border border-sand-200 bg-white/90 px-3 py-1.5 text-caption text-sand-500 shadow-card backdrop-blur">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-sand-300" /> 陆地
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> 命中买家
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-[2px] bg-pine-600" /> 宁波 · 出发点
          </span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-sand-200 pt-3 text-caption text-sand-600">
        <span>地图命中 {results.length} 家 · 覆盖 {activeCountries.length || 0} 个目标市场</span>
        <span className="font-mono text-[10px] text-sand-500">+ / - 可缩放查看区域</span>
      </div>
    </div>
  )
}

function MapControl({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn('h-7 w-7 cursor-pointer text-sand-600 hover:bg-sand-100', disabled && 'cursor-not-allowed')}
    >
      {children}
    </Button>
  )
}

function starPath(cx: number, cy: number, r: number): string {
  const points: string[] = []
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? r : r * 0.45
    const angle = (Math.PI / 5) * i - Math.PI / 2
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(1)},${(cy + radius * Math.sin(angle)).toFixed(1)}`)
  }
  return `M${points.join('L')}Z`
}

function arcPath(x1: number, y1: number, x2: number, y2: number): string {
  const mx = (x1 + x2) / 2
  const my = Math.min(y1, y2) - Math.abs(x2 - x1) * 0.22 - 16
  return `M${x1},${y1} Q${mx},${my} ${x2},${y2}`
}
