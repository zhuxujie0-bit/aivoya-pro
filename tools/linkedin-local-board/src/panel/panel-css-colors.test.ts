import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 指令一：视觉完全融入 LinkedIn，配色从松绿改成 LinkedIn 蓝。
 * 桌面客户端的品牌绿（src/renderer/index.css）不在这个文件的检查范围内——
 * 只检查扩展面板专用的 panel.css（Shadow DOM 作用域）。
 *
 * vitest.config.ts 把 root 钉死在项目根，所以用相对 process.cwd() 的路径
 * 而不是 import.meta.url——后者在这个项目的转换管线下不是稳定的 file: URL。
 */
const PANEL_CSS_PATH = join(process.cwd(), 'src/panel/panel.css')
const cssText = readFileSync(PANEL_CSS_PATH, 'utf8')

/** 旧版松绿色板（pine/sand 系）的具体 hex 值，改造前贯穿全文件。一个都不能剩。 */
const OLD_GREEN_HEXES = [
  '#faf8f3', '#f3f0e8', '#e8e3d6', '#d6cfc0', '#6e6656', '#544d42', '#2e2a23',
  '#071a15', '#0c2620', '#12332a', '#164334', '#265947', '#edf4f0', '#f0f6f2',
  '#cdd9d2',
]

describe('panel.css 配色：松绿改 LinkedIn 蓝', () => {
  it('不再出现任何旧版绿色系 hex', () => {
    const found = OLD_GREEN_HEXES.filter((hex) => cssText.toLowerCase().includes(hex.toLowerCase()))
    expect(found).toEqual([])
  })

  it('出现 LinkedIn 主色 #0a66c2', () => {
    expect(cssText.toLowerCase()).toContain('#0a66c2')
  })

  it('警示琥珀色与错误红保留不动（语义色不换）', () => {
    expect(cssText).toContain('#d98e2b')
    expect(cssText).toContain('#8b2f28')
  })

  it('字体栈换成系统字体，不再是 Sora/Noto Sans SC 打头', () => {
    expect(cssText).toMatch(/--font-display:\s*-apple-system/u)
    expect(cssText).toMatch(/--font-sans:\s*-apple-system/u)
  })

  it('面板不再用阴影或右描边把自己标成浮层', () => {
    expect(cssText).not.toMatch(/\.panel-shell\s*\{[^}]*border-right/u)
  })

  it('卡片圆角改成 8px、间距改成 8px', () => {
    expect(cssText).toMatch(/\.collection-card\s*\{[^}]*border-radius:\s*8px/u)
    expect(cssText).toMatch(/\.collection-card\s*\{[^}]*margin-bottom:\s*8px/u)
  })
})
