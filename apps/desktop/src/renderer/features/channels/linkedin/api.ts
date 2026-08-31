/**
 * 领英获客接口桩（stub）。
 *
 * TODO: 后续由 Electron 主进程 spawn linkedin-sidecar（仓库 ../../../../../linkedin-sidecar，
 * Python/FastAPI 服务，默认 http://127.0.0.1:8100），经 IPC 向渲染层提供真实实现。
 * 接入时渲染层只需要替换本文件，LinkedInPage 组件无需改动。
 */

export class ChannelNotConnectedError extends Error {
  readonly code = 'CHANNEL_NOT_CONNECTED'

  constructor(message = '领英服务尚未连接') {
    super(message)
    this.name = 'ChannelNotConnectedError'
  }
}

export interface LinkedInLeadDraft {
  readonly name: string
  readonly title: string
  readonly company: string
  readonly location: string
  readonly email?: string
}

export interface LinkedInSearchQuery {
  readonly keyword: string
  readonly title?: string
  readonly location?: string
  readonly limit: number
}

export async function searchLinkedInLeads(_query: LinkedInSearchQuery): Promise<LinkedInLeadDraft[]> {
  void _query
  throw new ChannelNotConnectedError('领英服务尚未连接：等待主进程接入 linkedin-sidecar')
}
