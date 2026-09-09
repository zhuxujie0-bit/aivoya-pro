import { normalize, posix } from 'node:path'
// 可注册域的判定早已有一份（含 asn.au / govt.nz / sch.uk / ne.jp 等多段后缀白名单）。
// 不要在这里重写一个更弱的正则版本——那份才是权威。
import { registrableDomain } from './extraction/registrable-domain.js'

export type NavigationClass = 'trusted_renderer' | 'external_web' | 'blocked'

export function classifyNavigation(value: string): NavigationClass {
  try {
    const url = new URL(value)
    if (url.protocol === 'app:' && url.hostname === 'aivoya') return 'trusted_renderer'
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) {
      return 'external_web'
    }
  } catch {
    return 'blocked'
  }
  return 'blocked'
}

export function safeRendererPath(value: string): string | null {
  try {
    if (/%2e|%2f|%5c/iu.test(value)) return null
    const url = new URL(value)
    if (url.protocol !== 'app:' || url.hostname !== 'aivoya' || url.search || url.hash) return null
    const rawPath = url.pathname
    const decoded = decodeURIComponent(rawPath)
    if (decoded.includes('..') || decoded.includes('\\')) return null
    const relative = posix.normalize(decoded).replace(/^\/+/, '') || 'index.html'
    if (relative.startsWith('../') || normalize(relative).startsWith('..')) return null
    return relative
  } catch {
    return null
  }
}

export function isTrustedRenderer(value: string): boolean {
  return classifyNavigation(value) === 'trusted_renderer'
}

const searchOrigins = new Set([
  'https://www.google.com',
  'https://consent.google.com',
  'https://lens.google.com',
  'https://www.bing.com',
])

// 领英决策人挖掘：只在用户自己已登录的 persist 会话里、对已带公司主页链接的线索，
// 进公司 People 页只读抓取（见 page/linkedin-people.page.ts）。放行 linkedin.com 这一
// 可注册域即可覆盖 www、company、in、authwall、checkpoint 各路径；跨域重定向仍被拦。
const professionalOrigins = new Set([
  'https://www.linkedin.com',
  'https://linkedin.com',
])

// Google 会按代理出口把 google.com 302 到国家站（本机真实出现 google.com.hk）。
// 这里必须显式枚举，不能用 `*.google.*`：后者会误放行 www.google.evil.com。
const googleCountryDomains = new Set([
  'google.at', 'google.be', 'google.bg', 'google.ca', 'google.ch',
  'google.cl', 'google.cn', 'google.co.id', 'google.co.il', 'google.co.in',
  'google.co.jp', 'google.co.kr', 'google.co.nz', 'google.co.th',
  'google.co.uk', 'google.co.za', 'google.com.ar', 'google.com.au',
  'google.com.br', 'google.com.hk', 'google.com.mx', 'google.com.my',
  'google.com.ph', 'google.com.sg', 'google.com.tr', 'google.com.tw',
  'google.cz', 'google.de', 'google.dk', 'google.es', 'google.fi',
  'google.fr', 'google.gr', 'google.hr', 'google.hu', 'google.ie',
  'google.it', 'google.lt', 'google.lv', 'google.nl', 'google.no',
  'google.pl', 'google.pt', 'google.ro', 'google.rs', 'google.se',
  'google.si', 'google.sk', 'google.ua', 'google.ae', 'google.vn',
  // 全球主域：代理出口在美国时 Google 走 www.google.com，其结果链接是
  // www.google.com/goto?url=...，漏了它会导致这些加密跳转不被识别、无法解析成真实官网。
  'google.com',
])

export function isGoogleSearchDomain(hostname: string): boolean {
  return googleCountryDomains.has(hostname.replace(/^www\./u, ''))
}

/**
 * 导航白名单。
 *
 * discoveredDomains 是「同一可注册域」这一层的放行：此前只比对精确 origin，
 * 而绝大多数站点会在裸域与 www 之间 301（实测 mosquito-man / bombergers /
 * strosniders / streetstoreshardware / moxieservices / m.bestsuppliers 全是如此）。
 * 重定向目标算另一个 origin，被 will-redirect 一律 preventDefault，
 * 表现出来就是「0 秒 ERR_FAILED」——用户看到「网站不可达」，可他自己一点就开。
 * 放行同一可注册域不削弱这道闸的目的：页面依然无法把自动化浏览器带去第三方站点。
 */
export function isAllowedBrowserNavigation(
  value: string,
  discoveredUrls: ReadonlySet<string>,
  discoveredDomains: ReadonlySet<string> = new Set(),
): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false
    if (searchOrigins.has(url.origin) || isGoogleSearchDomain(url.hostname)) return true
    if (professionalOrigins.has(url.origin)) return true
    if (discoveredUrls.has(url.toString()) || discoveredUrls.has(url.origin)) return true
    return discoveredDomains.has(registrableDomain(url.hostname))
  } catch {
    return false
  }
}

/**
 * 值得跟随的**服务端**重定向目标：干净的 https（无凭据、无显式端口）即可，允许跨可注册域。
 *
 * 官网常把访问 301 到另一个可注册域（Shopify/Wix/Squarespace 托管、品牌换域、.com→国家站）。
 * isAllowedBrowserNavigation 只放行同域，跨域重定向会被 will-redirect 拦成 0 秒 ERR_ABORTED，
 * 富化判「官网暂不可达」，而用户把链接贴进浏览器一点就开。这道更宽的闸只用于 will-redirect，
 * 且仅在「我们主动发起、起点已放行」的加载期间生效（见 BrowserHost.#followingRedirects）——
 * 页面/脚本主动跳转仍走 isAllowedBrowserNavigation，无法借此把自动化浏览器带去第三方站点。
 */
export function isFollowableRedirect(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
  } catch {
    return false
  }
}

export interface RectangleBounds { x: number; y: number; width: number; height: number }

export function safeBrowserBounds(
  value: RectangleBounds,
  content: { width: number; height: number },
): RectangleBounds | null {
  const numbers = [value.x, value.y, value.width, value.height]
  if (!numbers.every(Number.isSafeInteger) || numbers.some((number) => number < 0)) return null
  // 渲染进程按 CSS 像素四舍五入上报，可能比窗口内容区大 1px——钳制回内容区而不是整体拒绝，
  // 否则浏览器视图会停留在旧位置（日志里表现为 BROWSER_BOUNDS_INVALID 刷屏）。
  const x = Math.min(value.x, content.width)
  const y = Math.min(value.y, content.height)
  return {
    x,
    y,
    width: Math.min(value.width, content.width - x),
    height: Math.min(value.height, content.height - y),
  }
}
