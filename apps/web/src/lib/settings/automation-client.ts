import { markLocalError } from '@/i18n/local-error'

/**
 * 系统设置 → 合规与安全：租户自动化开关。当前仅「主动回复·自动跟进」
 * (INBOX_AUTONOMOUS_REPLY) —— 持久化在后端 tenant_feature_flags，收件自动回复
 * 流水线读取同一开关。见 apps/web/src/server/settings-api.ts。
 */

export interface AutomationSettings {
  inboxAutonomousReply: boolean
}

export interface AutomationResult {
  ok: boolean
  settings?: AutomationSettings
  error?: { message: string }
}

const ENDPOINT = "/api/v1/settings/automation"

export async function getAutomationSettings(signal?: AbortSignal): Promise<AutomationResult> {
  try {
    const res = await fetch(ENDPOINT, { credentials: "include", ...(signal ? { signal } : {}) })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      inboxAutonomousReply?: boolean
      error?: { message?: string }
    }
    if (!res.ok || data.ok !== true) {
      return { ok: false, error: data.error?.message != null ? { message: data.error.message } : markLocalError({ message: `请求失败（${res.status}）` }, { key: 'settings.automation.requestFailed', vars: { status: res.status } }) }
    }
    return { ok: true, settings: { inboxAutonomousReply: data.inboxAutonomousReply === true } }
  } catch (error) {
    return { ok: false, error: (error as Error)?.message != null ? { message: (error as Error).message } : markLocalError({ message: "无法连接设置服务。" }, { key: 'settings.automation.serviceUnavailable' }) }
  }
}

export async function setInboxAutonomousReply(enabled: boolean): Promise<AutomationResult> {
  try {
    const res = await fetch(ENDPOINT, {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inboxAutonomousReply: enabled }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      inboxAutonomousReply?: boolean
      error?: { message?: string }
    }
    if (!res.ok || data.ok !== true) {
      return { ok: false, error: data.error?.message != null ? { message: data.error.message } : markLocalError({ message: `保存失败（${res.status}）` }, { key: 'settings.automation.saveFailed', vars: { status: res.status } }) }
    }
    return { ok: true, settings: { inboxAutonomousReply: data.inboxAutonomousReply === true } }
  } catch (error) {
    return { ok: false, error: (error as Error)?.message != null ? { message: (error as Error).message } : markLocalError({ message: "无法连接设置服务。" }, { key: 'settings.automation.serviceUnavailable' }) }
  }
}
