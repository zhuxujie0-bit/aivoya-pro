import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Globe2, Minus, Plus, RotateCcw } from 'lucide-react'
import type { Customer } from '@/data/mock'
import { WORLD_DOTS } from '@/data/worldDots'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import {
  centroid,
  clusterCustomersByMarket,
  defaultZoomIndexForMarketCount,
  gridToMapPoint,
  mapPointForSearchRegion,
  positionClustersForSearchRegion,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_WIDTH,
  zoomedViewBox,
} from './result-map-geo'

const ZOOM_LEVELS = [1, 1.45, 2.05, 2.75] as const

interface ResultMapProps {
  results: readonly Customer[]
  marketLabel?: string
  countryLabels?: ReadonlyMap<string, string>
}

interface MapViewState {
  marketKey: string
  zoomIndex: number
  globalOverview: boolean
}

/** 结果区小地图：世界点阵 + 目标客户分布 + 可缩放视窗 */
export function ResultMap({ results, marketLabel, countryLabels }: ResultMapProps) {
  const { t } = useLanguage()
  const [hover, setHover] = useState<string | null>(null)
  const [mapView, setMapView] = useState<MapViewState>({ marketKey: '', zoomIndex: 0, globalOverview: false })
  const clusters = useMemo(() => clusterCustomersByMarket(results), [results])
  const positionedClusters = useMemo(
    () => positionClustersForSearchRegion(clusters, marketLabel),
    [clusters, marketLabel],
  )
  const activeCountries = positionedClusters.map((cluster) => cluster.countryIso)
  const defaultZoomIndex = defaultZoomIndexForMarketCount(clusters.length)
  const marketKey = `${marketLabel ?? ''}:${positionedClusters.map((cluster) => `${cluster.countryIso}:${cluster.count}`).join(',')}`
  const currentMapView = mapView.marketKey === marketKey
    ? mapView
    : { marketKey, zoomIndex: defaultZoomIndex, globalOverview: false }
  const { zoomIndex, globalOverview } = currentMapView
  const effectiveZoomIndex = globalOverview ? 0 : Math.max(zoomIndex, defaultZoomIndex)
  const zoom = ZOOM_LEVELS[effectiveZoomIndex]
  const focusPoint = useMemo(
    () => mapPointForSearchRegion(marketLabel) ?? centroid(positionedClusters.map((cluster) => cluster.point)),
    [marketLabel, positionedClusters],
  )
  const viewBox = zoomedViewBox({ center: focusPoint, zoom })
  const hoveredCluster = positionedClusters.find((cluster) => cluster.countryIso === hover)
  const focusedMarket = defaultZoomIndex > 0 && !globalOverview

  const updateMapView = (update: (current: MapViewState) => MapViewState) => {
    setMapView((current) => update(current.marketKey === marketKey
      ? current
      : { marketKey, zoomIndex: defaultZoomIndex, globalOverview: false }))
  }

  const showMarketFocus = () => {
    updateMapView((current) => ({ ...current, globalOverview: false, zoomIndex: defaultZoomIndex }))
  }

  return (
    <div className="flex h-full flex-col">
      <div className="relative h-[360px] overflow-hidden rounded-md bg-white">
        <svg
          viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
          preserveAspectRatio="xMidYMid meet"
          className="h-full w-full transition-all duration-300 ease-out"
          role="img"
          aria-label={t('search.worldMapCustomerDistribution')}
        >
          <rect x="0" y="0" width={WORLD_MAP_WIDTH} height={WORLD_MAP_HEIGHT} fill="#fff" />

          {WORLD_DOTS.map(([c, r]) => {
            const point = gridToMapPoint([c, r])
            return <circle key={`${c}-${r}`} cx={point.x} cy={point.y} r={2.2} fill="#D6CFC0" />
          })}

          {positionedClusters.map((cluster, index) => {
            // sqrt 缩放让气泡面积≈线索数，封顶 20 避免密集国家吞掉整张图；
            // 起始半径压到 7，让相邻国家（如欧洲多国同时命中）不至于严重重叠。
            const radius = Math.min(20, 7 + Math.sqrt(cluster.count) * 1.8)
            return (
            <motion.g
              key={cluster.countryIso}
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1], delay: 0.08 * index }}
              className="cursor-pointer"
              onMouseEnter={() => setHover(cluster.countryIso)}
              onMouseLeave={() => setHover(null)}
            >
              <circle cx={cluster.point.x} cy={cluster.point.y} r={radius} fill="#D98E2B" opacity={0.16}>
                <animate attributeName="r" values={`${radius};${radius + 7}`} dur="2s" repeatCount="indefinite" />
                <animate attributeName="opacity" values="0.55;0" dur="2s" repeatCount="indefinite" />
              </circle>
              <circle cx={cluster.point.x} cy={cluster.point.y} r={radius} fill="#D98E2B" stroke="#fff" strokeWidth={2} />
              <text x={cluster.point.x} y={cluster.point.y + 4} textAnchor="middle" fill="#fff" fontSize="12" fontWeight="700">
                {cluster.count}
              </text>
            </motion.g>
            )
          })}
        </svg>

        {hoveredCluster && (
          <div
            className="pointer-events-none absolute z-10 max-w-[230px] -translate-x-1/2 rounded-md bg-pine-950 px-2.5 py-1.5 text-caption text-white shadow-raised"
            style={{
              left: `${((hoveredCluster.point.x - viewBox.x) / viewBox.width) * 100}%`,
              top: `${((hoveredCluster.point.y - viewBox.y) / viewBox.height) * 100}%`,
              transform: 'translate(-50%, -120%)',
            }}
          >
            <p className="truncate font-medium">
              {focusedMarket && marketLabel
                ? marketLabel
                : countryLabels?.get(hoveredCluster.countryIso)
                  ?? results.find((result) => result.countryIso === hoveredCluster.countryIso)?.country}
            </p>
            <p className="whitespace-nowrap text-pine-300">
              {t(hoveredCluster.count === 1 ? 'search.uniqueCompanyCountOne' : 'search.uniqueCompanyCountMany', {
                country: hoveredCluster.countryIso,
                count: hoveredCluster.count,
              })}
            </p>
          </div>
        )}

        <div className="absolute right-3 top-3 flex items-center gap-1 rounded-full border border-sand-200 bg-white/90 p-1 shadow-card backdrop-blur">
          <MapControl
            label={t('search.zoomOutMap')}
            disabled={effectiveZoomIndex === 0}
            onClick={() => {
              if (focusedMarket) updateMapView((current) => ({ ...current, globalOverview: true }))
              else updateMapView((current) => ({ ...current, zoomIndex: Math.max(0, current.zoomIndex - 1) }))
            }}
          >
            <Minus size={14} />
          </MapControl>
          <span className="min-w-10 text-center font-mono text-[11px] text-sand-600">
            {Math.round(zoom * 100)}%
          </span>
          <MapControl
            label={t('search.zoomInMap')}
            disabled={effectiveZoomIndex === ZOOM_LEVELS.length - 1}
            onClick={() => {
              updateMapView((current) => ({
                ...current,
                globalOverview: false,
                zoomIndex: Math.min(ZOOM_LEVELS.length - 1, effectiveZoomIndex + 1),
              }))
            }}
          >
            <Plus size={14} />
          </MapControl>
          <MapControl label={t('search.resetMap')} disabled={focusedMarket && effectiveZoomIndex === defaultZoomIndex} onClick={showMarketFocus}>
            <RotateCcw size={14} />
          </MapControl>
        </div>

        <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-3 rounded-full border border-sand-200 bg-white/90 px-3 py-1.5 text-caption text-sand-500 shadow-card backdrop-blur">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-sand-300" /> {t('search.land')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> {t('search.matchedBuyers')}
          </span>
          {defaultZoomIndex > 0 && <button type="button" onClick={() => globalOverview ? showMarketFocus() : updateMapView((current) => ({ ...current, globalOverview: true }))} className="inline-flex cursor-pointer items-center gap-1 text-pine-700 hover:text-pine-900">
            <Globe2 size={12} /> {globalOverview ? t('search.focusTargetMarket') : t('search.viewGlobalCoverage')}
          </button>}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-sand-200 pt-3 text-caption text-sand-600">
        <span>{marketLabel && focusedMarket
          ? t(results.length === 1 ? 'search.marketUniqueCompanyOne' : 'search.marketUniqueCompanyMany', { market: marketLabel, count: results.length })
          : t('search.mapCoverage', { companies: results.length, markets: activeCountries.length || 0 })}</span>
        <span className="font-mono text-[10px] text-sand-500">{focusedMarket ? t('search.targetMarketFocused') : t('search.mapZoomHint')}</span>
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
