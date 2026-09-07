/** Aivoya 前端共享的静态目录、域类型与格式化工具。 */

/* ============================== 八类 AI Agent（design.md §2.4） ============================== */

export type AgentKey =
  | 'xiwei' | 'guanlan' | 'lieying' | 'zhiyin'
  | 'zhibi' | 'shouheng' | 'feishu' | 'fupan'

export interface AgentDef {
  key: AgentKey
  /** 职责名，如「产品分析」 */
  name: string
  /** 代号单字，如「析微」 */
  codename: string
  /** 代号展示单字（头像用） */
  char: string
  color: string
  duty: string
}

export const AGENTS: readonly AgentDef[] = [
  { key: 'xiwei',    name: '产品分析', codename: '析微', char: '析', color: '#265947', duty: '解析资料、构建七维知识档案' },
  { key: 'guanlan',  name: '市场研究', codename: '观澜', char: '观', color: '#2B6C9C', duty: '行业/区域市场洞察' },
  { key: 'lieying',  name: '客户搜索', codename: '猎影', char: '猎', color: '#D98E2B', duty: '多源发现目标客户' },
  { key: 'zhiyin',   name: '价值匹配', codename: '知音', char: '知', color: '#BE4A38', duty: '客户×价值点匹配与理由生成' },
  { key: 'zhibi',    name: '内容创作', codename: '执笔', char: '执', color: '#946B2D', duty: '渠道原生内容生成' },
  { key: 'shouheng', name: '合规检查', codename: '守衡', char: '守', color: '#4B5E58', duty: '内容/数据合规校验' },
  { key: 'feishu',   name: '触达执行', codename: '拾节', char: '拾', color: '#3D9A63', duty: '多渠道发送与节奏控制' },
  { key: 'fupan',    name: '效果优化', codename: '复盘', char: '复', color: '#6C7A89', duty: '数据归因与策略迭代' },
] as const

export const AGENT_MAP: Record<AgentKey, AgentDef> = Object.fromEntries(
  AGENTS.map((a) => [a.key, a]),
) as Record<AgentKey, AgentDef>

/* ============================== 渠道（design.md §2.3） ============================== */

export type ChannelKey = 'email' | 'linkedin' | 'whatsapp' | 'landing'

export interface ChannelDef {
  key: ChannelKey
  label: string
  color: string
}

export const CHANNELS: readonly ChannelDef[] = [
  { key: 'email',    label: 'Email',        color: '#265947' },
  { key: 'linkedin', label: 'LinkedIn',     color: '#2B6C9C' },
  { key: 'whatsapp', label: 'WhatsApp',     color: '#3D9A63' },
  { key: 'landing',  label: 'Landing Page', color: '#BE4A38' },
] as const

export const CHANNEL_MAP: Record<ChannelKey, ChannelDef> = Object.fromEntries(
  CHANNELS.map((c) => [c.key, c]),
) as Record<ChannelKey, ChannelDef>

/* ============================== 产品档案（4 个） ============================== */

export interface ProductProfile {
  id: string
  name: string
  knowledgePoints: number
  /** 可信度百分比 */
  confidence: number
  cover: string
}

/* ============================== 增长漏斗（本月，逐级） ============================== */

export interface FunnelStage {
  key: string
  label: string
  value: number
  /** 相对上一级转化率（%），首级为 null */
  rateFromPrev: number | null
  /** 阶段定义（tooltip） */
  definition: string
}

/* ============================== 目标客户（线索池/搜索/会话共用，8 家） ============================== */

export type VerificationStatus = 'pass' | 'pending' | 'fail'
export type LeadStage = '新发现' | '已验证' | '已触达' | '已回复' | '询盘中'

export interface Customer {
  id: string
  company: string
  country: string
  countryIso: string
  role: string
  contact: { name: string; title: string }
  /** 三级验证：电话 / 邮箱 / 反向海关 */
  verification: readonly [VerificationStatus, VerificationStatus, VerificationStatus]
  scores: { credibility: number; maturity: number; priority: number }
  stage: LeadStage
}

/* ============================== 目标市场 ============================== */

export interface Market {
  country: string
  iso: string
  /** 点阵地图 97×38 网格坐标（与 src/data/worldDots.ts 同源） */
  grid: readonly [number, number]
  customers: number
  monthlyNew: number
  trend: readonly number[]
}

/* ============================== 多渠道触达活动（命令面板/活动页共用） ============================== */

export type CampaignStatus = '进行中' | '已完成' | '草稿'

export interface Campaign {
  id: string
  name: string
  market: string
  channels: readonly ChannelKey[]
  status: CampaignStatus
}

/* ============================== AI 生成来源文件（证据链常用） ============================== */

export interface EvidenceSource {
  id: string
  file: string
  type: 'pdf' | 'video' | 'record'
  /** 常用定位：页码 / 帧 / 区间 */
  locator?: string
}

/* ============================== 实时动态文案池（Agent 动态流/日志复用） ============================== */

export interface ActivityItem {
  id: number
  agent: AgentKey
  time: string
  text: string
}

/* ============================== 数字格式化（design.md §9） ============================== */

/** 千分位：12,847 */
export function fmtNum(n: number): string {
  return n.toLocaleString('en-US')
}

/** 金额：$486,000 */
export function fmtMoney(n: number): string {
  return `$${n.toLocaleString('en-US')}`
}

/** 比率一位小数：18.6% */
export function fmtPct(n: number): string {
  return `${n.toFixed(1)}%`
}
