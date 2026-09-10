import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'
import { cn } from '@/lib/utils'
import { computeRadarAxes, selectKnownPoints, type RadarAxisPoint } from './productRadarGeometry'

/**
 * 六维评分：析微七维去掉「事实证据」之后的六维，事实证据单独做产品简介与定位。
 *
 * 键必须和评分接口 `/api/v1/product-insights/:productId/dimension-scores`
 * 返回的 `dimensions[].key` 一致——两边各起一套名字，接线时就得多一层映射，
 * 而那层映射迟早会漏掉某个维度。标签只在这里定义，接口返回的 label 不直接渲染。
 */
export const PRODUCT_RADAR_DIMENSIONS = [
  // These legacy labels are part of the exported dimension metadata; rendered labels resolve localized keys below.
  { key: 'advantages', label: originalText('能力优势') },
  { key: 'benefits', label: originalText('客户收益') },
  { key: 'roles', label: originalText('适用角色') },
  { key: 'scenarios', label: originalText('应用场景') },
  { key: 'limits', label: originalText('限制条件') },
  { key: 'credibility', label: originalText('可信度依据') },
] as const

export type ProductRadarDimensionKey = typeof PRODUCT_RADAR_DIMENSIONS[number]['key']

/**
 * 六维评分数据。0-100 是真实分数；null 表示该维度暂无数据。
 * 调用方绝不能用 0 代替 null——0 会被当成"这一项测出来很差"画到轮廓里，
 * 而 null 会被画成一根灰色虚线引导轴，不参与连线也不参与填充。
 */
export type ProductRadarScores = Partial<Record<ProductRadarDimensionKey, number | null>>

export interface ProductRadarChartProps {
  /**
   * undefined：六维评分整体尚未生成（后端接口未接入，或本次分析还没跑出结果）——展示空态。
   * 传对象后，六个维度键各自可以是分数或显式 null；未出现在对象里的键按 null 处理。
   */
  scores?: ProductRadarScores
  /**
   * 雷达图本体的边长（px）——网格外圈就画在这个方框里。
   * showLabels 时 SVG 会在方框四周额外留出标签栏位，实际占位比 size 宽，
   * 标签因此不再被 SVG 视口裁掉；不显示标签时占位就等于 size。
   */
  size?: number
  /** 是否显示六个维度的中文标签。 */
  showLabels?: boolean
  /**
   * 资料还在解析中。空态此前只有两种可能——"有分"和"没分"，于是刚上传、还没解析完的
   * 产品必然落进「暂无评分数据」，那句话在陈述一个不成立的状态：分不是没有，是还没算。
   */
  parsing?: boolean
  className?: string
}

const RING_FRACTIONS = [0.25, 0.5, 0.75, 1] as const
const KEYS = PRODUCT_RADAR_DIMENSIONS.map((d) => d.key)
/** 标签字号（px）。改这里要同步下面 text-[11px] 的 Tailwind 类名——类名必须是字面量，没法从常量拼。 */
const LABEL_FONT_PX = 11
/**
 * 标签向外撑开的留白：SVG 里量不到文本宽度，只能按"最长标签 × 中文字宽（≈ 字号）"保守估。
 * 左右两侧的标签是 start/end 对齐的，整段文字都朝外伸，所以横向要留满一整个标签宽。
 */
/** 上下两个标签只有一行字，纵向留一行行高即可。 */
const LABEL_MARGIN_Y = LABEL_FONT_PX + 7

/** 六维评分雷达图：已知维度实线连接、pine-600 填充；缺失维度画灰色虚线引导轴 + 灰色标签，不臆造分数。 */
export function ProductRadarChart({ scores, size = 96, showLabels = false, parsing = false, className }: ProductRadarChartProps) {
  const { t } = useLanguage()
  const dimensions = PRODUCT_RADAR_DIMENSIONS.map((dimension) => ({
    ...dimension,
    label: t(`products.dimension.${dimension.key}`),
  }))
  const axes = useMemo(() => computeRadarAxes(KEYS, scores ?? {}), [scores])
  const hasAnyValue = axes.some((axis) => axis.value !== null)
  // 图上只有形状，读不出具体分数。悬停（或键盘聚焦）时才显示，平时保持原样。
  const [hovered, setHovered] = useState<string | null>(null)
  const center = size / 2
  const marginX = showLabels ? Math.max(...dimensions.map((dimension) => dimension.label.length)) * LABEL_FONT_PX : 0
  const marginY = showLabels ? LABEL_MARGIN_Y : 0
  const svgWidth = size + marginX * 2
  const svgHeight = size + marginY * 2
  const viewBox = `${-marginX} ${-marginY} ${svgWidth} ${svgHeight}`
  const labelPad = showLabels ? Math.max(12, size * 0.1) : 6
  const radius = Math.max(8, center - labelPad)
  const toPoint = (nx: number, ny: number) => ({ x: center + nx * radius, y: center + ny * radius })
  /*
    0 分的点半径为 0，画出来就在圆心；多个 0 分维度全部重合成一个点，折线退化成一根
    从圆心射出的线段——读者看到的是"这些维度不存在"，而不是"这些维度是 0"。
    所以把数据点推到一个最小可见半径上：形状仍然明显塌陷，但每根轴都还看得见自己的点。
    只影响画法，computeRadarAxes 里的 value 不动，悬停读数仍然是真实的 0。
  */
  const MIN_VISIBLE_FRACTION = 0.06
  const liftFromCenter = (nx: number, ny: number, axis: RadarAxisPoint) => {
    const magnitude = Math.hypot(nx, ny)
    if (magnitude >= MIN_VISIBLE_FRACTION) return { nx, ny }
    return { nx: axis.outerX * MIN_VISIBLE_FRACTION, ny: axis.outerY * MIN_VISIBLE_FRACTION }
  }
  const ringPoints = (fraction: number) => axes.map((axis) => {
    const p = toPoint(axis.outerX * fraction, axis.outerY * fraction)
    return `${p.x},${p.y}`
  }).join(' ')
  const labelAnchor = (x: number): 'start' | 'end' | 'middle' => (x > 0.15 ? 'start' : x < -0.15 ? 'end' : 'middle')
  const labelBaseline = (y: number): 'hanging' | 'auto' | 'middle' => (y > 0.15 ? 'hanging' : y < -0.15 ? 'auto' : 'middle')

  if (!scores || !hasAnyValue) {
    return (
      <div className={cn('inline-flex flex-col items-center gap-1', className)} style={{ width: svgWidth }}>
        <svg width={svgWidth} height={svgHeight} viewBox={viewBox} role="img" aria-label={t('products.radarNoDataAria')}>
          {RING_FRACTIONS.map((fraction) => (
            // sand-200 + 0.5px 默认线宽在浅底上几乎看不见，整张图像没渲染出来。
            // 空态仍然要看得出是一张雷达图，只是没有数据。
            <polygon key={fraction} points={ringPoints(fraction)} className="fill-none stroke-sand-300" strokeWidth={1.2} strokeDasharray="3 3" />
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
                className="fill-sand-500 text-[11px]"
              >
                {dimensions[index].label}
              </text>
            )
          })}
        </svg>
        <span className="text-caption text-sand-400">{t(parsing ? 'products.scoresPending' : 'products.noScoreData')}</span>
      </div>
    )
  }

  const known = selectKnownPoints(axes)
  const axisByKey = new Map(axes.map((axis) => [axis.key, axis]))
  const knownPath = known
    ? (() => {
      const pts = known.points.map((p) => {
        const axis = axisByKey.get(p.key)
        const lifted = axis ? liftFromCenter(p.x, p.y, axis) : { nx: p.x, ny: p.y }
        return toPoint(lifted.nx, lifted.ny)
      })
      const [first, ...rest] = pts
      return `M ${first.x} ${first.y} ${rest.map((p) => `L ${p.x} ${p.y}`).join(' ')}${known.closed ? ' Z' : ''}`
    })()
    : null

  return (
    <div className={cn('inline-flex flex-col items-center gap-1', className)} style={{ width: svgWidth }}>
      <svg width={svgWidth} height={svgHeight} viewBox={viewBox} role="img" aria-label={t('products.radarChartAria')}>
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
        {/*
          入场动画：pathLength 0→1 把轮廓顺着轴序描出来，填充跟着淡入。数据是异步到的
          （scores 从 undefined 变成对象时组件会从空态分支切到这里重新挂载），所以动画正好
          在评分落地那一刻播一次，而不是页面一打开就空转。
        */}
        {knownPath && (
          <motion.path
            d={knownPath}
            className={known?.closed ? 'fill-pine-600/30 stroke-pine-600' : 'fill-none stroke-pine-600'}
            strokeWidth={showLabels ? 2 : 1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
          />
        )}
        {axes.filter((axis) => axis.value !== null).map((axis, index) => {
          const p = toPoint(axis.x!, axis.y!)
          return (
            <motion.circle
              key={axis.key}
              cx={p.x}
              cy={p.y}
              r={showLabels ? 2.5 : 2}
              className="fill-pine-600"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3, delay: 0.35 + index * 0.05 }}
            />
          )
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
              className={missing ? 'fill-sand-400 text-[11px]' : 'fill-sand-700 text-[11px] font-medium'}
            >
              {/*
                缺失维度只靠灰色标签 + 灰色虚线引导轴表达，不再缀"（待补充）"：
                大部分产品六维里只有一两维有数据，四个"待补充"排在图周围只是把残缺喊得更响。
              */}
              {dimensions[index].label}
            </text>
          )
        })}
        {/*
          命中区：透明的大圆，落在数据点上（缺失维度落在轴末端），只负责接收指针与键盘
          焦点。半径比可见圆点大得多，否则 2.5px 的点根本瞄不准。
        */}
        {axes.map((axis, index) => {
          const anchor = axis.value === null
            ? toPoint(axis.outerX, axis.outerY)
            : toPoint(axis.x!, axis.y!)
          const readout = axis.value === null
            ? t('products.radarDimensionNoScore', { label: dimensions[index].label })
            : t('products.radarDimensionScore', { label: dimensions[index].label, score: axis.value })
          // 读数只走 aria-label，不额外挂 <title>：那会让同一句话常驻 DOM，
          // 「平时不显示分值」就成了假的。
          return (
            <circle
              key={`hit-${axis.key}`}
              cx={anchor.x}
              cy={anchor.y}
              r={Math.max(10, size * 0.11)}
              fill="transparent"
              tabIndex={0}
              role="img"
              aria-label={readout}
              className="cursor-pointer outline-none"
              onMouseEnter={() => setHovered(axis.key)}
              onMouseLeave={() => setHovered((current) => (current === axis.key ? null : current))}
              onFocus={() => setHovered(axis.key)}
              onBlur={() => setHovered((current) => (current === axis.key ? null : current))}
            />
          )
        })}
        {hovered !== null && (() => {
          const index = axes.findIndex((axis) => axis.key === hovered)
          if (index < 0) return null
          const axis = axes[index]!
          const anchor = axis.value === null
            ? toPoint(axis.outerX, axis.outerY)
            : toPoint(axis.x!, axis.y!)
          const readout = axis.value === null
            ? t('products.radarDimensionNoScore', { label: dimensions[index].label })
            : t('products.radarDimensionScore', { label: dimensions[index].label, score: axis.value })
          // 气泡朝圆心一侧展开：贴着外圈的点如果朝外弹，会被 viewBox 裁掉。
          const inward = axis.outerX > 0.15 ? -1 : axis.outerX < -0.15 ? 1 : 0
          const width = readout.length * 7.4 + 12
          const x = anchor.x + inward * (width / 2 + 6) - width / 2
          const y = anchor.y - (axis.outerY > 0.15 ? -8 : 22)
          return (
            <g pointerEvents="none">
              <rect x={x} y={y} width={width} height={18} rx={4} className="fill-sand-900/90" />
              <text
                x={x + width / 2}
                y={y + 9}
                textAnchor="middle"
                dominantBaseline="middle"
                className="fill-white text-[10px]"
              >
                {readout}
              </text>
            </g>
          )
        })()}
      </svg>
    </div>
  )
}
