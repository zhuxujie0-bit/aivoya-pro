import { useMemo } from 'react'
import { cn } from '@/lib/utils'
import { computeRadarAxes, selectKnownPoints } from './productRadarGeometry'

/**
 * 六维评分：析微七维去掉「事实证据」之后的六维，事实证据单独做产品简介与定位。
 *
 * 键必须和评分接口 `/api/v1/product-insights/:productId/dimension-scores`
 * 返回的 `dimensions[].key` 一致——两边各起一套名字，接线时就得多一层映射，
 * 而那层映射迟早会漏掉某个维度。标签只在这里定义，接口返回的 label 不直接渲染。
 */
export const PRODUCT_RADAR_DIMENSIONS = [
  { key: 'advantages', label: '能力优势' },
  { key: 'benefits', label: '客户收益' },
  { key: 'roles', label: '适用角色' },
  { key: 'scenarios', label: '应用场景' },
  { key: 'limits', label: '限制条件' },
  { key: 'credibility', label: '可信度依据' },
] as const

export type ProductRadarDimensionKey = typeof PRODUCT_RADAR_DIMENSIONS[number]['key']

/**
 * 六维评分数据。0-100 是真实分数；null 表示该维度暂无数据。
 * 调用方绝不能用 0 代替 null——0 会被当成"这一项测出来很差"渲染，
 * 而 null 会被渲染成"待补充"的中性占位。
 */
export type ProductRadarScores = Partial<Record<ProductRadarDimensionKey, number | null>>

export interface ProductRadarChartProps {
  /**
   * undefined：六维评分整体尚未生成（后端接口未接入，或本次分析还没跑出结果）——展示空态。
   * 传对象后，六个维度键各自可以是分数或显式 null；未出现在对象里的键按 null 处理。
   */
  scores?: ProductRadarScores
  /** 边长（px）。列表卡用小尺寸 + 不显示标签，详情页可以更大并显示标签。 */
  size?: number
  /** 是否显示六个维度的中文标签（+ 缺失维度的"待补充"提示）。 */
  showLabels?: boolean
  className?: string
}

const RING_FRACTIONS = [0.25, 0.5, 0.75, 1] as const
const KEYS = PRODUCT_RADAR_DIMENSIONS.map((d) => d.key)

/** 六维评分雷达图：已知维度实线连接、pine-600 填充；缺失维度画灰色虚线引导轴 + "待补充"标签，不臆造分数。 */
export function ProductRadarChart({ scores, size = 96, showLabels = false, className }: ProductRadarChartProps) {
  const axes = useMemo(() => computeRadarAxes(KEYS, scores ?? {}), [scores])
  const hasAnyValue = axes.some((axis) => axis.value !== null)
  const center = size / 2
  const labelPad = showLabels ? Math.max(30, size * 0.28) : 6
  const radius = Math.max(8, center - labelPad)
  const toPoint = (nx: number, ny: number) => ({ x: center + nx * radius, y: center + ny * radius })
  const ringPoints = (fraction: number) => axes.map((axis) => {
    const p = toPoint(axis.outerX * fraction, axis.outerY * fraction)
    return `${p.x},${p.y}`
  }).join(' ')
  const labelAnchor = (x: number): 'start' | 'end' | 'middle' => (x > 0.15 ? 'start' : x < -0.15 ? 'end' : 'middle')
  const labelBaseline = (y: number): 'hanging' | 'auto' | 'middle' => (y > 0.15 ? 'hanging' : y < -0.15 ? 'auto' : 'middle')

  if (!scores || !hasAnyValue) {
    return (
      <div className={cn('inline-flex flex-col items-center gap-1', className)} style={{ width: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="六维评分暂无数据">
          {RING_FRACTIONS.map((fraction) => (
            <polygon key={fraction} points={ringPoints(fraction)} className="fill-none stroke-sand-200" strokeDasharray="2 3" />
          ))}
          {showLabels && axes.map((axis, index) => {
            const p = toPoint(axis.outerX * 1.28, axis.outerY * 1.28)
            return (
              <text
                key={axis.key}
                x={p.x}
                y={p.y}
                textAnchor={labelAnchor(axis.outerX)}
                dominantBaseline={labelBaseline(axis.outerY)}
                className="fill-sand-400 text-[9px]"
              >
                {PRODUCT_RADAR_DIMENSIONS[index].label}
              </text>
            )
          })}
        </svg>
        <span className="text-caption text-sand-400">暂无评分数据</span>
      </div>
    )
  }

  const known = selectKnownPoints(axes)
  const knownPath = known
    ? (() => {
      const pts = known.points.map((p) => toPoint(p.x, p.y))
      const [first, ...rest] = pts
      return `M ${first.x} ${first.y} ${rest.map((p) => `L ${p.x} ${p.y}`).join(' ')}${known.closed ? ' Z' : ''}`
    })()
    : null

  return (
    <div className={cn('inline-flex flex-col items-center gap-1', className)} style={{ width: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="六维评分雷达图">
        {RING_FRACTIONS.map((fraction) => (
          <polygon key={fraction} points={ringPoints(fraction)} className="fill-none stroke-chart-grid" />
        ))}
        {/* 缺失维度：圆心到外圈的灰色虚线引导轴——只标记"这根轴没有数据"，不代表任何具体数值。 */}
        {axes.filter((axis) => axis.value === null).map((axis) => {
          const outer = toPoint(axis.outerX, axis.outerY)
          return (
            <line
              key={axis.key}
              x1={center}
              y1={center}
              x2={outer.x}
              y2={outer.y}
              className="stroke-sand-300"
              strokeDasharray="3 3"
            />
          )
        })}
        {knownPath && (
          <path
            d={knownPath}
            className={known?.closed ? 'fill-pine-600/20 stroke-pine-600' : 'fill-none stroke-pine-600'}
            strokeWidth={showLabels ? 2 : 1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
        {axes.filter((axis) => axis.value !== null).map((axis) => {
          const p = toPoint(axis.x!, axis.y!)
          return <circle key={axis.key} cx={p.x} cy={p.y} r={showLabels ? 2.5 : 2} className="fill-pine-600" />
        })}
        {showLabels && axes.map((axis, index) => {
          const missing = axis.value === null
          const p = toPoint(axis.outerX * 1.28, axis.outerY * 1.28)
          return (
            <text
              key={axis.key}
              x={p.x}
              y={p.y}
              textAnchor={labelAnchor(axis.outerX)}
              dominantBaseline={labelBaseline(axis.outerY)}
              className={missing ? 'fill-sand-400 text-[9px]' : 'fill-sand-700 text-[9px] font-medium'}
            >
              {PRODUCT_RADAR_DIMENSIONS[index].label}
              {missing ? '（待补充）' : ''}
            </text>
          )
        })}
      </svg>
    </div>
  )
}
