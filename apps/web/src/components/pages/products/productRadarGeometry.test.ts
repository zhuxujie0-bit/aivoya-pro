import { describe, expect, it } from 'vitest'
import { computeRadarAxes, selectKnownPoints } from './productRadarGeometry'

const KEYS = ['a', 'b', 'c', 'd', 'e', 'f'] as const

describe('computeRadarAxes', () => {
  it('第 0 根轴指向正上方（outerX≈0, outerY≈-1），六轴均匀分布 60°', () => {
    const axes = computeRadarAxes(KEYS, {})
    expect(axes[0].outerX).toBeCloseTo(0)
    expect(axes[0].outerY).toBeCloseTo(-1)
    // 第 1 根轴顺时针 60°
    expect(axes[1].angle - axes[0].angle).toBeCloseTo(Math.PI / 3)
  })

  it('缺失/未传的维度 value 为 null，且不产生数据点坐标', () => {
    const axes = computeRadarAxes(KEYS, { a: 80 })
    expect(axes[0].value).toBe(80)
    expect(axes[0].x).toBeDefined()
    expect(axes[1].value).toBeNull()
    expect(axes[1].x).toBeUndefined()
  })

  it('显式 null 与未传效果一致，都不当作 0 分处理', () => {
    const axes = computeRadarAxes(KEYS, { a: null, b: undefined })
    expect(axes[0].value).toBeNull()
    expect(axes[1].value).toBeNull()
  })

  it('分数裁剪到 0-100 范围内', () => {
    const axes = computeRadarAxes(KEYS, { a: 150, b: -20 })
    expect(axes[0].value).toBe(100)
    expect(axes[1].value).toBe(0)
  })
})

describe('selectKnownPoints', () => {
  it('全部维度都无数据时返回 null', () => {
    const axes = computeRadarAxes(KEYS, {})
    expect(selectKnownPoints(axes)).toBeNull()
  })

  it('只有 1 个已知点时返回 null（连不成线，只能画点）', () => {
    const axes = computeRadarAxes(KEYS, { a: 60 })
    expect(selectKnownPoints(axes)).toBeNull()
  })

  it('部分维度有数据时返回未闭合的折线，且只包含已知点', () => {
    const axes = computeRadarAxes(KEYS, { a: 60, c: 40, f: 90 })
    const result = selectKnownPoints(axes)
    expect(result).not.toBeNull()
    expect(result!.closed).toBe(false)
    expect(result!.points.map((p) => p.key)).toEqual(['a', 'c', 'f'])
  })

  it('六个维度全部有数据时闭合成完整多边形', () => {
    const axes = computeRadarAxes(KEYS, { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 })
    const result = selectKnownPoints(axes)
    expect(result!.closed).toBe(true)
    expect(result!.points).toHaveLength(6)
  })
})
