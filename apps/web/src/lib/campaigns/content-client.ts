/**
 * 执笔 Agent 内容生成客户端：为「多渠道触达」向导逐线索、逐渠道生成渠道原生文案。
 *
 * 对接后端 POST /api/v1/campaign-content/generate（由并行 agent 实现）。
 * 该端点按 product + lead + channel + role + tone 生成一段真实文案，并返回目标语言
 * （由线索所在国家推断）。若端点尚未就绪，本客户端仍可类型检查、编译通过，运行期在
 * 两端一并部署后即可工作。
 */

export interface CampaignContentClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
  signal?: AbortSignal
}

export type CampaignContentChannel = 'email' | 'linkedin' | 'whatsapp'

export interface CampaignContentProduct {
  productName: string
  summary?: string
  /** 可选的结构化知识（facts / advantages / benefits 等），供后端提炼价值点。 */
  knowledge?: unknown
}

export interface CampaignContentLead {
  company: string
  contactName?: string
  contactTitle?: string
  country?: string
  website?: string
}

export interface GenerateCampaignContentInput {
  product: CampaignContentProduct
  lead: CampaignContentLead
  channel: CampaignContentChannel
  role: string
  tone: string
  /** 该内容在触达节奏中的触点序号（0=首轮）。用于生成差异化的逐触点文案。 */
  sequenceIndex?: number
  /** 节奏总触点数（配合 sequenceIndex 判断是否为收尾触点）。 */
  totalSteps?: number
}

export interface CampaignContentSuccess {
  ok: true
  /** 目标语言（如 "de" / "en" / "德语"），由后端按线索国家推断。 */
  language: string
  /** 邮件主题（channel === 'email' 时存在）。 */
  subject?: string
  body: string
}

export interface CampaignContentFailure {
  ok: false
  error: {
    category?: string
    message?: string
    retryable?: boolean
  }
}

export type CampaignContentResponse = CampaignContentSuccess | CampaignContentFailure

export function normalizeCampaignContentApiBaseUrl(value: string | undefined): string {
  return value?.trim().replace(/\/+$/, '') ?? ''
}

/** 为单个（产品 × 线索 × 渠道）组合生成一段渠道原生文案。 */
export async function generateCampaignContent(
  input: GenerateCampaignContentInput,
  config: CampaignContentClientConfig = {},
): Promise<CampaignContentResponse> {
  const requestFetch = config.fetch ?? fetch
  const baseUrl = normalizeCampaignContentApiBaseUrl(
    config.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL,
  )
  try {
    const response = await requestFetch(`${baseUrl}/api/v1/campaign-content/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(input),
      signal: config.signal,
    })
    const body = await response.json().catch(() => null)
    if (body && typeof body === 'object') {
      return body as CampaignContentResponse
    }
    return {
      ok: false,
      error: {
        category: 'malformed_provider_response',
        message: '内容生成接口返回了无法识别的响应。',
        retryable: false,
      },
    }
  } catch {
    return {
      ok: false,
      error: {
        category: 'network_error',
        message: '无法连接内容生成服务，请确认服务正在运行后重试。',
        retryable: true,
      },
    }
  }
}
