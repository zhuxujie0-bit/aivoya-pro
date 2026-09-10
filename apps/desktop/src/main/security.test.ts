import { describe, expect, it } from 'vitest'
import {
  classifyNavigation,
  isAllowedBrowserNavigation,
  isFollowableRedirect,
  safeBrowserBounds,
  safeRendererPath,
} from './security.js'
import { registrableDomain } from './extraction/registrable-domain.js'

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

describe('Google country-domain redirects', () => {
  it('allows explicit Google country sites without opening a wildcard bypass', () => {
    expect(isAllowedBrowserNavigation('https://www.google.com.hk/search?q=stamping', new Set())).toBe(true)
    expect(isAllowedBrowserNavigation('https://www.google.co.uk/maps/search/fasteners', new Set())).toBe(true)
    expect(isAllowedBrowserNavigation('https://www.google.evil.com/search?q=stamping', new Set())).toBe(false)
    expect(isAllowedBrowserNavigation('https://www.google.com.hk:444/search?q=stamping', new Set())).toBe(false)
  })
})

describe('可注册域放行', () => {
  const allow = (urls: readonly string[]) => {
    const set = new Set(urls)
    const domains = new Set(urls.map((u) => registrableDomain(new URL(u).hostname)).filter(Boolean))
    return (target: string) => isAllowedBrowserNavigation(target, set, domains)
  }

  it('放行裸域与 www 之间的 301', () => {
    // 实测：这六个站 curl 全是 200，却因为跨了 www 边界在 will-redirect 被拦，
    // 表现为 0 秒 ERR_FAILED，用户看到的是「网站不可达」。
    expect(allow(['https://bombergers.com/'])('https://www.bombergers.com/')).toBe(true)
    expect(allow(['https://www.strosniders.com/'])('https://strosniders.com/')).toBe(true)
    expect(allow(['https://m.bestsuppliers.com/'])('https://www.bestsuppliers.com/')).toBe(true)
  })

  it('不放行第三方域', () => {
    const check = allow(['https://bombergers.com/'])
    expect(check('https://evil.example/')).toBe(false)
    expect(check('https://bombergers.com.evil.example/')).toBe(false)
  })

  it('两段后缀不会把整个 .co.uk 放进来', () => {
    expect(registrableDomain('shop.example.co.uk')).toBe('example.co.uk')
    // 若按「后两段」算会得到 co.uk，等于放行所有英国站点。
    expect(allow(['https://example.co.uk/'])('https://other.co.uk/')).toBe(false)
  })

  it('仍然拒绝非 https 与带端口的地址', () => {
    const check = allow(['https://bombergers.com/'])
    expect(check('http://www.bombergers.com/')).toBe(false)
    expect(check('https://www.bombergers.com:8443/')).toBe(false)
  })
})

describe('官网跨域重定向可跟随', () => {
  it('跨可注册域的 https 服务端重定向可跟随', () => {
    // 真实故障：官网 301 到托管平台/换域后的新域，isAllowedBrowserNavigation 只认同域，
    // 于是 will-redirect 拦成 0 秒 ERR_ABORTED，富化判「官网暂不可达」，
    // 而用户把链接贴进浏览器一点就开。这类站点自己发起的服务端跳转应当跟随。
    expect(isFollowableRedirect('https://bigapplehardware.myshopify.com/')).toBe(true)
    expect(isFollowableRedirect('https://newbrand.de/')).toBe(true)
  })

  it('http / 带凭据 / 带端口一律不跟随', () => {
    // 放宽的只是「跨域」，协议、凭据、端口这道基本闸仍在。
    expect(isFollowableRedirect('http://newbrand.de/')).toBe(false)
    expect(isFollowableRedirect('https://user:pass@newbrand.de/')).toBe(false)
    expect(isFollowableRedirect('https://newbrand.de:8443/')).toBe(false)
    expect(isFollowableRedirect('not a url')).toBe(false)
  })
})
