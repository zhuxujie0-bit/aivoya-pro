import { useMemo } from 'react'
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer } from 'recharts'
import { DIMENSIONS, DIMENSION_SCORES, type DimensionKey } from './data'

interface MiniRadarProps {
  productId: string
  /** 边长（px），列表卡用 72，详情页可更大 */
  size?: number
  /** 是否显示轴标签（mini 形态隐藏） */
  showLabels?: boolean
  /** 显式七维完成度（析微分析产品无 demo 数据时传入） */
  scores?: Record<DimensionKey, number>
  className?: string
}

/** 七维完成度雷达（design.md §8：pine-600 线 + 20% 填充，网格 sand-200） */
export function MiniRadar({ productId, size = 72, showLabels = false, scores: scoresProp, className }: MiniRadarProps) {
  const scores = scoresProp ?? DIMENSION_SCORES[productId] ?? DIMENSION_SCORES.gear
  const data = useMemo(
    () =>
      DIMENSIONS.map((d) => ({
        dim: d.label,
        value: scores[d.key as DimensionKey] ?? 0,
      })),
    [scores],
  )

  return (
    <div className={className} style={{ width: size, height: size }}>
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={data} cx="50%" cy="50%" outerRadius={showLabels ? '62%' : '72%'}>
          <PolarGrid stroke="#E8E3D6" gridType="polygon" />
          <PolarAngleAxis
            dataKey="dim"
            tick={showLabels ? { fill: '#948B77', fontSize: 12 } : false}
            tickLine={false}
            axisLine={false}
          />
          <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
          <Radar
            dataKey="value"
            stroke="#265947"
            strokeWidth={showLabels ? 2 : 1.5}
            fill="#265947"
            fillOpacity={0.2}
            isAnimationActive
            animationDuration={800}
            animationEasing="ease-out"
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  )
}
