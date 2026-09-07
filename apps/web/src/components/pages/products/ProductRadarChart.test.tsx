// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ProductRadarChart } from './ProductRadarChart'

afterEach(() => {
  cleanup()
})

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
    expect(screen.getByText(/适用角色/).textContent).toContain('待补充')
  })

  it('六个维度都有数据时闭合成完整多边形，且没有"待补充"文案', () => {
    const { container } = render(
      <ProductRadarChart showLabels scores={{
        advantages: 80, benefits: 60, roles: 70, scenarios: 50, limits: 40, credibility: 90,
      }} />,
    )
    const path = container.querySelector('path')
    expect(path!.getAttribute('d')).toMatch(/Z$/)
    expect(screen.queryByText(/待补充/)).toBeNull()
  })
})
