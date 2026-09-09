// ==========================================================================
// WhatsApp 获客渠道 —— 接口桩（本轮只做壳，不接真实后端）
// TODO: 正式接入时由主进程托管 whatsapp-web.js 会话（扫码登录、限流、群发），
//       渲染进程经 IPC 调用。Web 端已有 worker 参考实现：
//       apps/web src/server/whatsapp-worker-entry.ts（whatsapp-web.js 会话管理）。
// ==========================================================================

/** 渠道未接入错误：所有桩函数当前都会抛出它，页面据此展示「未连接」提示。 */
export class ChannelNotConnectedError extends Error {
  readonly code = 'CHANNEL_NOT_CONNECTED' as const
  constructor(message = 'WHATSAPP_NOT_CONNECTED') {
    super(message)
    this.name = 'ChannelNotConnectedError'
  }
}

export type WhatsAppNumberStatus = 'registered' | 'unregistered'

/** 群组采集得到的一条线索。 */
export interface WhatsAppGroupLead {
  readonly phone: string
  readonly name: string
  readonly sourceGroup: string
  readonly status: WhatsAppNumberStatus
}

/** 群组采集查询参数：关键词找行业群，或直接给群邀请链接。 */
export interface WhatsAppGroupCollectQuery {
  readonly keyword: string
  readonly inviteLink: string
}

/** 号码过滤查询参数：按国家区号 + 号段生成号码并检测是否注册 WhatsApp。 */
export interface WhatsAppNumberFilterQuery {
  readonly countryCode: string
  readonly segment: string
  readonly count: number
}

/** 号码过滤得到的一条结果。 */
export interface WhatsAppNumberFilterResult {
  readonly phone: string
  readonly status: WhatsAppNumberStatus
}

export async function collectWhatsAppGroupLeads(_query: WhatsAppGroupCollectQuery): Promise<readonly WhatsAppGroupLead[]> {
  // TODO: 经 IPC 调主进程的 whatsapp-web.js 会话实现群组采集（含限流与封号风险提示）。
  void _query
  throw new ChannelNotConnectedError()
}

export async function filterWhatsAppNumbers(_query: WhatsAppNumberFilterQuery): Promise<readonly WhatsAppNumberFilterResult[]> {
  // TODO: 经 IPC 调主进程的 whatsapp-web.js 会话实现号码注册检测（含限流与封号风险提示）。
  void _query
  throw new ChannelNotConnectedError()
}
