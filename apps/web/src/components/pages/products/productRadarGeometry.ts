/**
 * 六维评分雷达图的纯几何计算，和渲染分离，方便单测覆盖"部分维度缺失"的各种组合。
 *
 * 约定：单位圆坐标（半径 1，圆心 0,0），第 0 根轴在正上方，顺时针排布。
 * value 为 null 表示该维度暂无数据——绝不能当成 0 分参与连线/填充，
 * 否则会在视觉上把"没有数据"画成"这项很差"。
 */

export interface RadarAxisPoint {
  key: string
  /** 0-100（已裁剪到范围内）；null = 该维度暂无数据。 */
  value: number | null
  /** 该轴角度（弧度），0 弧度指向正上方，顺时针递增。 */
  angle: number
  /** 该轴在外圈（半径 1）处的单位圆坐标，缺失维度画虚线引导轴时也用它。 */
  outerX: number
  outerY: number
  /** 数据点坐标（半径 = value/100）；value 为 null 时不存在。 */
  x?: number
  y?: number
}

export function computeRadarAxes<K extends string>(
  keys: readonly K[],
  values: Partial<Record<K, number | null | undefined>>,
): RadarAxisPoint[] {
  const count = keys.length
  return keys.map((key, index) => {
    const angle = (index / count) * Math.PI * 2 - Math.PI / 2
    const outerX = Math.cos(angle)
    const outerY = Math.sin(angle)
    const raw = values[key]
    if (raw === undefined || raw === null) {
      return { key, value: null, angle, outerX, outerY }
    }
    const clamped = Math.max(0, Math.min(100, raw))
    const radius = clamped / 100
    return { key, value: clamped, angle, outerX, outerY, x: outerX * radius, y: outerY * radius }
  })
}

export interface KnownPointsPath {
  /** 按轴序排列的已知数据点（单位圆坐标）。 */
  points: readonly { key: string; x: number; y: number }[]
  /** 只有全部六个维度都有数据时才闭合成完整多边形；否则只是一条折线，不代表完整轮廓。 */
  closed: boolean
}

/** 少于 2 个已知点画不出线（0 个什么都没有，1 个只能画一个点），此时返回 null。 */
export function selectKnownPoints(axes: readonly RadarAxisPoint[]): KnownPointsPath | null {
  const known = axes.filter((axis): axis is RadarAxisPoint & { x: number; y: number } => axis.value !== null)
  if (known.length < 2) return null
  return {
    points: known.map((axis) => ({ key: axis.key, x: axis.x, y: axis.y })),
    closed: known.length === axes.length,
  }
}
