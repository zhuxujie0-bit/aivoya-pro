/**
 * 邮箱验证：接用户自建服务 everify.szyqai.com。
 *
 * 领英决策人的邮箱是按格式推导的，本模块用批量接口做 SMTP 级验证，把「纯推测」升级为
 * 「可投递 / 全收域 / 不可投递 / 未知」四态。只有 valid 才算真有效邮箱。
 *
 * 设计成**尽力而为**：外部服务慢/挂/超时都不能让领英挖掘失败——验证不了就整批留在 unknown，
 * 退化回「推测」语义，绝不抛错打断 mine 流程。
 *
 * 注意：SMTP 探测会向对方邮件服务器发真实 RCPT TO。这正是该服务的用途，由用户主动接入授权。
 */

export type EmailStatus = 'valid' | 'catch_all' | 'invalid' | 'unknown'

/** 一条推导邮箱 + 它的验证状态。 */
export interface VerifiedEmail {
  readonly address: string
  readonly status: EmailStatus
}

// everify 的 final_status → 我们的四态。
function mapFinalStatus(value: unknown): EmailStatus {
  switch (String(value ?? '').toUpperCase()) {
    case 'DELIVERABLE': return 'valid'
    case 'CATCH_ALL': return 'catch_all'
    case 'UNDELIVERABLE': return 'invalid'
    default: return 'unknown' // RISKY / UNKNOWN / 意外值
  }
}

const DEFAULT_BASE_URL = 'https://everify.szyqai.com'
const SUBMIT_TIMEOUT_MS = 20_000
const POLL_INTERVAL_MS = 1_500
const POLL_TIMEOUT_MS = 120_000

export interface VerifyEmailsOptions {
  readonly baseUrl?: string
  readonly apiKey?: string
  readonly fetchImpl?: typeof fetch
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
}

/**
 * 批量验证邮箱。返回 address → 状态 的 map；验证失败/超时的地址不出现在 map 里（调用方按 unknown 处理）。
 */
export async function verifyEmails(
  addresses: readonly string[],
  options: VerifyEmailsOptions = {},
): Promise<Map<string, EmailStatus>> {
  const result = new Map<string, EmailStatus>()
  const unique = [...new Set(addresses.map((value) => value.trim()).filter(Boolean))]
  if (unique.length === 0) return result

  const baseUrl = options.baseUrl ?? process.env.EV_API_BASE_URL ?? DEFAULT_BASE_URL
  const apiKey = options.apiKey ?? process.env.EV_API_KEY
  const doFetch = options.fetchImpl ?? fetch
  const now = options.now ?? (() => Date.now())
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`

  try {
    const submitController = new AbortController()
    const submitTimer = setTimeout(() => submitController.abort(), SUBMIT_TIMEOUT_MS)
    let jobId: string
    try {
      const response = await doFetch(`${baseUrl}/api/batch`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ emails: unique, jobs: 16, per_domain: 3, do_smtp: true }),
        signal: submitController.signal,
      })
      if (!response.ok) return result
      const body = await response.json() as { job_id?: string }
      if (!body.job_id) return result
      jobId = body.job_id
    } finally {
      clearTimeout(submitTimer)
    }

    const deadline = now() + POLL_TIMEOUT_MS
    while (now() < deadline) {
      await sleep(POLL_INTERVAL_MS)
      const pollController = new AbortController()
      const pollTimer = setTimeout(() => pollController.abort(), SUBMIT_TIMEOUT_MS)
      let body: { status?: string, results?: Array<{ email?: string, input?: string, final_status?: string }> }
      try {
        const response = await doFetch(`${baseUrl}/api/batch/${jobId}`, { headers, signal: pollController.signal })
        if (!response.ok) continue
        body = await response.json() as typeof body
      } catch {
        continue // 单次轮询失败不放弃，等下一轮；总超时兜底
      } finally {
        clearTimeout(pollTimer)
      }
      if (body.status === 'done') {
        for (const record of body.results ?? []) {
          const address = record.email ?? record.input
          if (address) result.set(address, mapFinalStatus(record.final_status))
        }
        return result
      }
    }
  } catch {
    // 提交异常（网络/超时）：整批留空，调用方按 unknown 处理，mine 照常完成。
  }
  return result
}
