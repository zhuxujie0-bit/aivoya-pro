// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ProductRadarChart } from './ProductRadarChart'

afterEach(() => {
  cleanup()
})

const ALL_SCORES = {
  advantages: 80, benefits: 60, roles: 70, scenarios: 50, limits: 40, credibility: 90,
} as const

/** 标签字号，和组件里的 text-[11px] 对应；用来在测试里估算中文标签的横向占位。 */
const LABEL_FONT_PX = 11

describe('ProductRadarChart', () => {
  it('scores 为 undefined 时展示空态文案，不画任何数据折线', () => {
    const { container } = render(<ProductRadarChart />)
    expect(screen.getByText('暂无评分数据')).toBeTruthy()
    expect(container.querySelector('path')).toBeNull()
  })

  it('六个维度都是 null 时等同于空态', () => {
    const { container } = render(<ProductRadarChart scores={{
      advantages: null, benefits: null, roles: null, scenarios: null, limits: null, credibility: null,
    }} />)
    expect(screen.getByText('暂无评分数据')).toBeTruthy()
    expect(container.querySelector('path')).toBeNull()
  })

  it('部分维度有数据时画折线但不闭合，并且缺失维度有虚线引导轴', () => {
    const { container } = render(
      <ProductRadarChart showLabels scores={{ advantages: 80, benefits: 60 }} />,
    )
    expect(screen.queryByText('暂无评分数据')).toBeNull()
    const path = container.querySelector('path')
    expect(path).not.toBeNull()
    expect(path!.getAttribute('d')).not.toMatch(/Z$/)
    // 4 个未知维度 -> 4 条虚线引导轴
    const dashedLines = container.querySelectorAll('line[stroke-dasharray]')
    expect(dashedLines).toHaveLength(4)
  })

  it('缺失维度只用灰色标签表达，标签本身不缀「待补充」', () => {
    render(<ProductRadarChart showLabels scores={{ advantages: 80, benefits: 60 }} />)
    // 大多数产品六维里只有一两维有数据，四个「待补充」排在图周围只会把残缺喊得更响；
    // 灰色标签 + 灰色虚线引导轴已经把"这维没数据"说清楚了。
    const missing = screen.getByText('适用角色')
    expect(missing.textContent).toBe('适用角色')
    expect(missing.getAttribute('class')).toContain('fill-sand-400')
    expect(screen.queryByText(/待补充/)).toBeNull()
  })

  it('六个维度都有数据时闭合成完整多边形，并且填充够实、立得住形状', () => {
    const { container } = render(<ProductRadarChart showLabels scores={ALL_SCORES} />)
    const path = container.querySelector('path')
    expect(path!.getAttribute('d')).toMatch(/Z$/)
    expect(path!.getAttribute('class')).toContain('fill-pine-600/30')
    expect(screen.queryByText(/待补充/)).toBeNull()
  })

  it('六个维度标签都用 11px，小尺寸卡片上也读得出', () => {
    render(<ProductRadarChart showLabels size={128} scores={{ advantages: 80 }} />)
    for (const label of ['能力优势', '客户收益', '适用角色', '应用场景', '限制条件', '可信度依据']) {
      expect(screen.getByText(label).getAttribute('class')).toContain('text-[11px]')
    }
  })

  it('轮廓有入场动画：初始帧是收起的（pathLength 0），不是直接画满', () => {
    const { container } = render(<ProductRadarChart showLabels size={128} scores={ALL_SCORES} />)
    const path = container.querySelector('path')!
    // framer-motion 的 pathLength 动画会在初始帧写下 stroke-dasharray（"已画长度 总长度"），
    // 静态 <path> 不会有这两个属性。
    expect(path.getAttribute('pathLength')).toBe('1')
    expect(path.getAttribute('stroke-dasharray')).toBe('0 1')
  })

  it('showLabels 时 SVG 视口向四周扩出标签栏位，最外侧标签不会被裁掉', () => {
    const { container } = render(<ProductRadarChart showLabels size={128} scores={ALL_SCORES} />)
    const svg = container.querySelector('svg')!
    const [minX, minY, width, height] = svg.getAttribute('viewBox')!.split(' ').map(Number)
    const texts = [...container.querySelectorAll('text')]
    expect(texts).toHaveLength(6)
    for (const text of texts) {
      const x = Number(text.getAttribute('x'))
      const y = Number(text.getAttribute('y'))
      // jsdom 量不到文本尺寸，按中文字宽 ≈ 字号估算，和组件里留白的算法用同一套口径。
      const textWidth = text.textContent!.length * LABEL_FONT_PX
      const anchor = text.getAttribute('text-anchor')
      const left = anchor === 'end' ? x - textWidth : anchor === 'middle' ? x - textWidth / 2 : x
      const right = anchor === 'start' ? x + textWidth : anchor === 'middle' ? x + textWidth / 2 : x
      const top = text.getAttribute('dominant-baseline') === 'hanging' ? y : y - LABEL_FONT_PX
      const bottom = text.getAttribute('dominant-baseline') === 'hanging' ? y + LABEL_FONT_PX : y
      expect(left).toBeGreaterThanOrEqual(minX)
      expect(right).toBeLessThanOrEqual(minX + width)
      expect(top).toBeGreaterThanOrEqual(minY)
      expect(bottom).toBeLessThanOrEqual(minY + height)
    }
  })

  describe('悬停读数', () => {
    it('平时不显示任何分值，悬停到某一维才显示那一维的分数', () => {
      // 图上只有形状，读不出具体分数；但常驻数字会把这张小图挤成表格。
      render(<ProductRadarChart scores={ALL_SCORES} showLabels size={220} />)
      expect(screen.queryByText('能力优势 80 分')).toBeNull()

      const hit = screen.getByLabelText('能力优势 80 分')
      fireEvent.mouseEnter(hit)
      expect(screen.getByText('能力优势 80 分')).toBeTruthy()

      fireEvent.mouseLeave(hit)
      expect(screen.queryByText('能力优势 80 分')).toBeNull()
    })

    it('缺数据的维度也可悬停，明说暂无数据而不是显示 0', () => {
      render(<ProductRadarChart scores={{ ...ALL_SCORES, roles: null }} showLabels size={220} />)
      const hit = screen.getByLabelText('适用角色 · 暂无数据')
      fireEvent.mouseEnter(hit)
      expect(screen.getByText('适用角色 · 暂无数据')).toBeTruthy()
      expect(screen.queryByText('适用角色 0 分')).toBeNull()
    })

    it('键盘聚焦与悬停等价，不靠鼠标也读得到', () => {
      render(<ProductRadarChart scores={ALL_SCORES} showLabels size={220} />)
      const hit = screen.getByLabelText('客户收益 60 分')
      fireEvent.focus(hit)
      expect(screen.getByText('客户收益 60 分')).toBeTruthy()
      fireEvent.blur(hit)
      expect(screen.queryByText('客户收益 60 分')).toBeNull()
    })
  })
})

describe('零分与解析中', () => {
  it('把 0 分画在一个看得见的位置，而不是塌进圆心', () => {
    // 0 分的点半径为 0，多个 0 分维度会重合成一个点，看起来像"这些维度不存在"。
    const { container } = render(
      <ProductRadarChart size={200} scores={{ advantages: 0, benefits: 0, roles: 0, scenarios: 0, limits: 0, credibility: 80 }} />,
    )
    const path = container.querySelector('path')?.getAttribute('d') ?? ''
    const centre = 100
    const coordinates = path.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? []
    const offCentre = coordinates.filter((value, index) => index % 2 === 0)
      .some((x, index) => Math.hypot(x - centre, (coordinates[index * 2 + 1] ?? centre) - centre) > 1)

    expect(offCentre).toBe(true)
  })

  it('资料还在解析时说"稍后出来"，不说"暂无"', () => {
    render(<ProductRadarChart parsing />)

    expect(screen.getByText('资料解析中，评分稍后出来')).toBeTruthy()
    expect(screen.queryByText('暂无评分数据')).toBeNull()
  })

  it('没有资料可解析时才说"暂无"', () => {
    render(<ProductRadarChart />)

    expect(screen.getByText('暂无评分数据')).toBeTruthy()
  })
})
