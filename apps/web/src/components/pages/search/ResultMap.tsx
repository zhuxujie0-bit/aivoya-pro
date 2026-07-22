import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { MapPin } from 'lucide-react'
import type { Customer } from '@/data/mock'
import { WORLD_DOTS } from '@/data/worldDots'
import { RESULT_PROFILES } from './data'

/* 欧洲区域放大裁剪（97×38 点阵网格，search.md Section 4） */
const CROP_C0 = 42
const CROP_C1 = 64
const CROP_R0 = 2
const CROP_R1 = 18
const CELL = 18
const VW = (CROP_C1 - CROP_C0 + 1) * CELL
const VH = (CROP_R1 - CROP_R0 + 1) * CELL

const px = (c: number) => (c - CROP_C0 + 0.5) * CELL
const py = (r: number) => (r - CROP_R0 + 0.5) * CELL

interface ResultMapProps {
  results: readonly Customer[]
}

/** 结果区小地图（search.md Section 4：欧洲放大视图 + 动点标注结果公司） */
export function ResultMap({ results }: ResultMapProps) {
  const [hover, setHover] = useState<string | null>(null)

  const dots = useMemo(
    () => WORLD_DOTS.filter(([c, r]) => c >= CROP_C0 && c <= CROP_C1 && r >= CROP_R0 && r <= CROP_R1),
    [],
  )
  const inEurope = results.filter((c) => RESULT_PROFILES[c.id]?.europeGrid)
  const outside = results.filter((c) => !RESULT_PROFILES[c.id]?.europeGrid)

  return (
    <div className="flex h-full flex-col">
      <div className="relative flex-1">
        <svg viewBox={`0 0 ${VW} ${VH}`} className="block h-auto w-full" role="img" aria-label="欧洲结果分布地图">
          {/* 陆地点阵 */}
          {dots.map(([c, r]) => (
            <circle key={`${c}-${r}`} cx={px(c)} cy={py(r)} r={2.2} fill="#D6CFC0" />
          ))}
          {/* 结果公司动点 */}
          {inEurope.map((c, i) => {
            const grid = RESULT_PROFILES[c.id].europeGrid
            if (!grid) return null
            const x = px(grid[0])
            const y = py(grid[1])
            return (
              <motion.g
                key={c.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1], delay: 0.4 + 0.12 * i }}
                className="cursor-pointer"
                onMouseEnter={() => setHover(c.id)}
                onMouseLeave={() => setHover(null)}
              >
                <circle cx={x} cy={y} r={4} fill="#D98E2B" opacity={0.55}>
                  <animate attributeName="r" values="4;13" dur="2s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.55;0" dur="2s" repeatCount="indefinite" />
                </circle>
                <circle cx={x} cy={y} r={4.5} fill="#D98E2B" stroke="#fff" strokeWidth={1.2} />
              </motion.g>
            )
          })}
        </svg>

        {/* hover tooltip */}
        {hover &&
          (() => {
            const c = inEurope.find((x) => x.id === hover)
            const grid = c ? RESULT_PROFILES[c.id].europeGrid : null
            if (!c || !grid) return null
            return (
              <div
                className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-md bg-pine-950 px-2.5 py-1.5 text-caption text-white shadow-raised"
                style={{
                  left: `${((grid[0] - CROP_C0 + 0.5) / (CROP_C1 - CROP_C0 + 1)) * 100}%`,
                  top: `${((grid[1] - CROP_R0 + 0.5) / (CROP_R1 - CROP_R0 + 1)) * 100}%`,
                  transform: 'translate(-50%, -130%)',
                }}
              >
                <p className="whitespace-nowrap font-medium">{c.company}</p>
                <p className="whitespace-nowrap text-pine-300">
                  {c.countryIso} · {c.country} · 匹配度 {c.scores.credibility}
                </p>
              </div>
            )
          })()}
      </div>

      {/* 欧洲以外结果 */}
      {outside.length > 0 && (
        <div className="mt-3 border-t border-sand-200 pt-3">
          <p className="mb-1.5 text-caption text-sand-500">欧洲以外 {outside.length} 家</p>
          <ul className="space-y-1">
            {outside.map((c) => (
              <li key={c.id} className="flex items-center gap-1.5 text-caption text-sand-700">
                <MapPin size={11} className="shrink-0 text-amber-500" />
                <span className="min-w-0 flex-1 truncate">{c.company}</span>
                <span className="shrink-0 font-mono text-[10px] text-sand-500">{c.countryIso}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
