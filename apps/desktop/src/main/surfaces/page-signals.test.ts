import { describe, expect, it } from 'vitest'
import { inspectCommonPage } from './page-signals.js'
import type { PageSnapshot } from './surface-adapter.js'

function snapshot(over: Partial<PageSnapshot>): PageSnapshot {
  return { url: 'https://www.google.com/search?q=x', title: '', visibleText: '', elements: [], ...over }
}

describe('inspectCommonPage', () => {
  it('已经抓到结果的页面即使页脚有 Cookie 文案也判 ready，不误报 consent', () => {
    // 真实故障：加载完成的结果页页脚含 "Reject all / privacy choices"，
    // 旧逻辑按正文判 consent，把一整页正常结果误判成「需要同意 Cookie」，
    // 点「已完成验证，继续」重跑又误判，永远卡在 needs_user。
    const value = snapshot({
      visibleText: 'gear reducer results … Privacy choices Reject all 拒绝全部',
      elements: [{ id: 'r1', kind: 'search_result', text: 'Acme Gears', resultTitle: 'Acme', href: 'https://acme.com' }],
    })
    expect(inspectCommonPage(value).kind).toBe('ready')
  })

  it('没有结果、URL 是 consent.google.com 时仍判 consent', () => {
    expect(inspectCommonPage(snapshot({ url: 'https://consent.google.com/m?continue=x' })).kind).toBe('consent')
  })

  it('没有结果、正文含同意墙文案时判 consent', () => {
    expect(inspectCommonPage(snapshot({ visibleText: 'Before you continue Reject all' })).kind).toBe('consent')
  })

  it('/sorry 反爬页判 captcha（即便有元素）', () => {
    expect(inspectCommonPage(snapshot({ url: 'https://www.google.com/sorry/index' })).kind).toBe('verification')
  })
})
