import type { PageSnapshot } from './surface-adapter.js'
import type { PageSignal } from '../automation/automation-controller.js'

const verificationPatterns = [
  /captcha/iu,
  /unusual traffic/iu,
  /verify (?:you are|that you're) human/iu,
  /人机验证|异常流量|验证码/u,
]

export function inspectCommonPage(snapshot: PageSnapshot): PageSignal {
  // URL 级判定优先，且不依赖页面正文——Google 的反爬页会重定向到 /sorry/index，
  // consent 墙在 consent.google.com。正文匹配随时可能因为 DOM/文案改版失效，
  // 而这两个地址是稳定的。（曾经只靠正文匹配，而 visibleText 又被压成了一行，
  // 于是验证码页被判成“无法识别”，重试两次后静默放弃，任务照常报完成、0 条候选。）
  const url = safeUrl(snapshot.url)
  if (url) {
    if (url.pathname.startsWith('/sorry/')) return { kind: 'verification', reason: 'captcha' }
    if (url.hostname === 'consent.google.com') return { kind: 'consent' }
  }

  const haystack = `${snapshot.url}\n${snapshot.title}\n${snapshot.visibleText}`.slice(0, 200_000)
  if (verificationPatterns.some((pattern) => pattern.test(haystack))) {
    return { kind: 'verification', reason: 'captcha' }
  }
  if (/consent\.google\.|privacy.*choice|reject all|拒绝全部/iu.test(haystack)) {
    return { kind: 'consent' }
  }
  if (snapshot.elements.length > 0) return { kind: 'ready' }
  if (/loading|正在加载/iu.test(haystack)) return { kind: 'loading' }
  return { kind: 'unrecognized' }
}

function safeUrl(value: string): URL | undefined {
  try { return new URL(value) } catch { return undefined }
}
