import { describe, expect, it } from 'vitest'
import {
  classifyNavigation,
  isAllowedBrowserNavigation,
  safeBrowserBounds,
  safeRendererPath,
} from './security.js'

describe('desktop navigation security', () => {
  it('allows only the trusted renderer origin and public http links', () => {
    expect(classifyNavigation('app://aivoya/index.html')).toBe('trusted_renderer')
    expect(classifyNavigation('https://www.google.com/search?q=test')).toBe('external_web')
    expect(classifyNavigation('file:///Users/me/.ssh/id_ed25519')).toBe('blocked')
    expect(classifyNavigation('javascript:alert(1)')).toBe('blocked')
  })

  it('accepts normalized renderer assets and rejects traversal or query-selected paths', () => {
    expect(safeRendererPath('app://aivoya/assets/index.js')).toBe('assets/index.js')
    expect(safeRendererPath('app://aivoya/')).toBe('index.html')
    expect(safeRendererPath('app://aivoya/%2e%2e/secret')).toBeNull()
    expect(safeRendererPath('app://aivoya/index.html?path=secret')).toBeNull()
  })
})

describe('external browser boundary', () => {
  it('allows only HTTPS search origins or an explicitly discovered URL', () => {
    expect(isAllowedBrowserNavigation('https://www.google.com/search?q=stamping', new Set())).toBe(true)
    expect(isAllowedBrowserNavigation('https://www.bing.com/search?q=stamping', new Set())).toBe(true)
    expect(isAllowedBrowserNavigation('http://www.google.com/search?q=stamping', new Set())).toBe(false)
    expect(isAllowedBrowserNavigation('file:///etc/passwd', new Set())).toBe(false)
    expect(isAllowedBrowserNavigation('javascript:alert(1)', new Set())).toBe(false)
    expect(isAllowedBrowserNavigation('https://example.de/contact', new Set(['https://example.de/contact']))).toBe(true)
    expect(isAllowedBrowserNavigation('https://example.de/other', new Set(['https://example.de/contact']))).toBe(false)
  })

  it('keeps native browser bounds within the desktop content area', () => {
    expect(safeBrowserBounds({ x: 462, y: 58, width: 818, height: 592 }, { width: 1280, height: 720 }))
      .toEqual({ x: 462, y: 58, width: 818, height: 592 })
    // 渲染进程按 CSS 像素四舍五入可能溢出 1px：钳制回内容区而不是拒绝
    expect(safeBrowserBounds({ x: 462, y: 58, width: 900, height: 592 }, { width: 1280, height: 720 }))
      .toEqual({ x: 462, y: 58, width: 818, height: 592 })
    expect(safeBrowserBounds({ x: -1, y: 58, width: 818, height: 592 }, { width: 1280, height: 720 }))
      .toBeNull()
  })
})
