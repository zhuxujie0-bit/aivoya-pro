import { normalize, posix } from 'node:path'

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

export function isAllowedBrowserNavigation(value: string, discoveredUrls: ReadonlySet<string>): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) return false
    if (searchOrigins.has(url.origin)) return true
    return discoveredUrls.has(url.toString()) || discoveredUrls.has(url.origin)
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
