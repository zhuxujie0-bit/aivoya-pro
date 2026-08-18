export type CoreAgentId =
  | 'xiwei'
  | 'guanlan'
  | 'lieying'
  | 'zhiyin'
  | 'zhibi'
  | 'shouheng'
  | 'feishu'
  | 'fupan'

export type CoreAgent = Readonly<{
  id: CoreAgentId
  codename: string
  responsibility: string
}>

export const CORE_AGENTS = Object.freeze({
  xiwei: agent('xiwei', '析微', 'product analysis'),
  guanlan: agent('guanlan', '观澜', 'market research'),
  lieying: agent('lieying', '猎影', 'buyer discovery'),
  zhiyin: agent('zhiyin', '知音', 'value matching'),
  zhibi: agent('zhibi', '执笔', 'content generation'),
  shouheng: agent('shouheng', '守衡', 'compliance checking'),
  feishu: agent('feishu', '拾节', 'outreach execution'),
  fupan: agent('fupan', '复盘', 'outcome analysis'),
} satisfies Record<CoreAgentId, CoreAgent>)

function agent<const T extends CoreAgentId>(id: T, codename: string, responsibility: string): CoreAgent & { id: T } {
  return Object.freeze({ id, codename, responsibility })
}
