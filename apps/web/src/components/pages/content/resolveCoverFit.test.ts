import { describe, expect, it } from 'vitest'
import { resolveCoverFit } from './resolveCoverFit'

// 容器统一取卡片实测比例约 16:9（宽 320 / 高 180），阈值 = containerRatio * 0.6 ≈ 1.0667。
const BOX_WIDTH = 320
const BOX_HEIGHT = 180

describe('resolveCoverFit', () => {
  it('横版视频（16:9）比例接近容器 → cover（以宽度为基准裁切上下）', () => {
    expect(resolveCoverFit(1920, 1080, BOX_WIDTH, BOX_HEIGHT)).toBe('cover')
  })

  it('竖版视频（9:16）明显小于阈值 → contain-blur（以高度为基准 + 模糊铺底）', () => {
    expect(resolveCoverFit(1080, 1920, BOX_WIDTH, BOX_HEIGHT)).toBe('contain-blur')
  })

  it('1:1 正方形：按当前阈值（containerRatio*0.6≈1.0667）判定，1.0 < 1.0667 → contain-blur', () => {
    expect(resolveCoverFit(1000, 1000, BOX_WIDTH, BOX_HEIGHT)).toBe('contain-blur')
  })

  it('接近容器比例的横版图片（4:3）仍 ≥ 阈值 → cover', () => {
    expect(resolveCoverFit(1200, 900, BOX_WIDTH, BOX_HEIGHT)).toBe('cover')
  })

  it('媒体尺寸尚未就绪（0 或非数）时默认 cover，避免元数据到达前闪烁', () => {
    expect(resolveCoverFit(0, 0, BOX_WIDTH, BOX_HEIGHT)).toBe('cover')
    expect(resolveCoverFit(Number.NaN, 100, BOX_WIDTH, BOX_HEIGHT)).toBe('cover')
  })

  it('容器尺寸异常时默认 cover', () => {
    expect(resolveCoverFit(1080, 1920, 0, 0)).toBe('cover')
  })
})
