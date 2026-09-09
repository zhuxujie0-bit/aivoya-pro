// Facebook 渠道接口桩（本轮只做壳，不接真实后端）。
// TODO: 后续版本接入官方 Ad Library API（广告主检索）+ 公共主页/小组公开信息抓取；
//       接入时只需替换本文件的实现，渲染层 FacebookPage.tsx 保持不变。

export class ChannelNotConnectedError extends Error {
  readonly code = 'CHANNEL_NOT_CONNECTED'
  constructor(channel: string) {
    super(`CHANNEL_NOT_CONNECTED:${channel}`)
    this.name = 'ChannelNotConnectedError'
  }
}

export interface FacebookLeadDraft {
  readonly name: string
  readonly category: string
  readonly location: string
  readonly email?: string
  readonly phone?: string
  readonly website?: string
}

export interface FacebookSearchQuery {
  readonly type: 'page' | 'group' | 'advertiser'
  readonly keyword: string
  readonly region: string
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function searchFacebookLeads(_query: FacebookSearchQuery): Promise<readonly FacebookLeadDraft[]> {
  // TODO: 接入官方 Ad Library API + 公共主页抓取后返回真实结果。
  throw new ChannelNotConnectedError('facebook')
}
