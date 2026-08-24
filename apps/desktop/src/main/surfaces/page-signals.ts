import type { PageSnapshot } from './surface-adapter.js'
import type { PageSignal } from '../automation/automation-controller.js'

const verificationPatterns = [
  /captcha/iu,
  /unusual traffic/iu,
  /verify (?:you are|that you're) human/iu,
  /人机验证|异常流量|验证码/u,
]

export function inspectCommonPage(snapshot: PageSnapshot): PageSignal {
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
