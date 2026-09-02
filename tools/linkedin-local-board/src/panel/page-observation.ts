import type { BoardState } from '../renderer/board-state'
import { INDETERMINATE_BROWSER_STATUS } from '../renderer/view-model'

export type AuthStatus = 'AUTHENTICATED' | 'LOGIN_REQUIRED' | 'SECURITY_CHECK' | 'UNKNOWN'

export interface ObservedAccount {
  readonly fullName?: string | null
  readonly headline?: string | null
  readonly title?: string | null
  readonly companyName?: string | null
  readonly location?: string | null
  readonly avatarUrl?: string | null
}

export interface PageObservation {
  readonly status: AuthStatus
  readonly profileUrl: string | null
  readonly account?: ObservedAccount | null
}

/** 与 edge-extension/content-auth.js 的 AivoyaAuthState 对应的运行时形状。 */
interface AuthStateGlobal {
  readonly observe: (doc: Document, href: string, expectedProfileUrl?: string | null) => PageObservation
}

const BROWSER_STATUS: Record<AuthStatus, string> = {
  AUTHENTICATED: '已登录',
  LOGIN_REQUIRED: '等待登录',
  SECURITY_CHECK: '等待你完成安全验证',
  UNKNOWN: INDETERMINATE_BROWSER_STATUS,
}

const BRIDGE_STATUS: Record<AuthStatus, string> = {
  AUTHENTICATED: 'AUTHENTICATED',
  LOGIN_REQUIRED: 'WAITING_FOR_LOGIN',
  SECURITY_CHECK: 'SECURITY_CHECK',
  UNKNOWN: 'UNKNOWN',
}

/**
 * 读取当前 LinkedIn 页面的登录态。
 * 复用 content-auth.js 里已在真实页面验证过的解析规则，扩展侧不另写一套。
 * 解析器缺失（脚本尚未注入完成）时返回 UNKNOWN，不猜测。
 */
export function observeCurrentPage(scope: typeof globalThis = globalThis): PageObservation {
  const authState = (scope as typeof globalThis & { AivoyaAuthState?: AuthStateGlobal }).AivoyaAuthState
  if (!authState || typeof authState.observe !== 'function') return { status: 'UNKNOWN', profileUrl: null }
  try {
    return authState.observe(scope.document, scope.location.href, null)
  } catch {
    return { status: 'UNKNOWN', profileUrl: null }
  }
}

/**
 * 把页面观察结果映射成面板可渲染的看板状态。
 *
 * 只搬运真实观察到的字段。任务计数、当前记录和最近结果一律留空——
 * 采集控制器尚未接入，任何非零数字都会是合成的。
 *
 * 头像保留页面上观察到的 licdn 地址：面板就在 linkedin.com 页面内，
 * 这张图页面自己已经加载并缓存，直接复用不产生额外网络请求，也不涉及任何凭据。
 * 桌面客户端的路径不同（本地进程下载后剥离 CDN 地址），两者互不影响。
 */
export function boardStateFromObservation(observation: PageObservation, observedAt: string): BoardState {
  const authenticated = observation.status === 'AUTHENTICATED'
  const account = authenticated && observation.account ? observation.account : null
  return {
    runtime: {
      schemaVersion: 3,
      updatedAt: observedAt,
      executionMode: 'BROWSER_BRIDGE',
      browser: {
        status: BROWSER_STATUS[observation.status],
        currentUrl: observation.profileUrl,
        needsHuman: observation.status === 'SECURITY_CHECK',
      },
      account: account
        ? {
          fullName: text(account.fullName),
          headline: text(account.headline),
          title: text(account.title),
          companyName: text(account.companyName),
          location: text(account.location),
          profileUrl: observation.profileUrl,
          sourceUrl: observation.profileUrl,
          observedAt,
          avatarUrl: text(account.avatarUrl),
          avatarAvailable: text(account.avatarUrl) !== null,
          avatarContentType: null,
        }
        : null,
      browserBridge: {
        status: BRIDGE_STATUS[observation.status],
        paired: true,
        profileUrl: observation.profileUrl,
        observedAt,
        pairingExpiresAt: null,
      },
      taskId: null,
      status: 'IDLE',
      controlOwner: 'HUMAN',
      epoch: 0,
      phase: 'SEARCH',
      currentOperatorLabel: '等待下一步',
      counts: { target: 0, discovered: 0, completed: 0, failed: 0, blocked: 0 },
      currentContact: null,
      currentRecord: null,
      currentEvidence: [],
      recentResults: [],
      blockedReason: null,
      safeNextStep: 'START',
      controlAvailability: { startTask: false, pauseAndTakeOver: false, rerunCurrent: false, endTask: false },
      warnings: [],
    },
  } as unknown as BoardState
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}
