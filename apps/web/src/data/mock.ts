/**
 * Aivoya 共享 Mock 数据（design.md §10）
 * 全站口径一致的唯一数据源：页面代理禁止自编与以下数字冲突的数据。
 */

/* ============================== 租户与用户 ============================== */

export const TENANT = {
  name: '宁波精成汽车部件有限公司',
  business: '精密冲压件 / 精冲模具',
  certification: 'IATF16949 认证',
  location: '宁波',
} as const

export const CURRENT_USER = {
  name: '张睿',
  title: '国际业务总监',
  avatarChar: '睿',
  email: 'zhangrui@jingcheng-auto.com',
} as const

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
  { key: 'feishu',   name: '触达执行', codename: '飞书', char: '飞', color: '#3D9A63', duty: '多渠道发送与节奏控制' },
  { key: 'fupan',    name: '效果优化', codename: '复盘', char: '复', color: '#6C7A89', duty: '数据归因与策略迭代' },
] as const

export const AGENT_MAP: Record<AgentKey, AgentDef> = Object.fromEntries(
  AGENTS.map((a) => [a.key, a]),
) as Record<AgentKey, AgentDef>

export const AGENT_RUNNING_COUNT = 8
/** 待人工审核条数（全站统一） */
export const PENDING_REVIEW_COUNT = 12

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

export const PRODUCTS: readonly ProductProfile[] = [
  { id: 'gear',   name: '座椅调角器精冲齿板',       knowledgePoints: 128, confidence: 92, cover: './product-gear.png' },
  { id: 'buckle', name: '安全带锁扣精冲组件',       knowledgePoints: 86,  confidence: 90, cover: './product-buckle.png' },
  { id: 'busbar', name: '新能源电池连接排（铜铝排）', knowledgePoints: 74,  confidence: 88, cover: './product-busbar.png' },
  { id: 'mold',   name: '精冲模具定制服务',         knowledgePoints: 63,  confidence: 91, cover: './product-mold.png' },
] as const

/* ============================== 核心 KPI（工作台 / 效果分析口径一致） ============================== */

export const KPI = {
  /** 累计发现客户 */
  discovered: { value: 12847, delta: 21.4, spark: [8200, 8750, 9300, 9800, 10600, 11300, 11950, 12847] },
  /** 已验证线索（验证通过率 61.2%） */
  verified: { value: 3296, delta: 9.8, passRate: 61.2, spark: [2400, 2520, 2650, 2740, 2830, 2950, 3080, 3296] },
  /** 本月触达（分渠道） */
  reached: {
    value: 1842, delta: 12.3,
    byChannel: { email: 1240, linkedin: 386, whatsapp: 216 } as Record<Exclude<ChannelKey, 'landing'>, number>,
    spark: [1210, 1290, 1350, 1420, 1500, 1600, 1710, 1842],
  },
  /** 打开率 */
  openRate: { value: 54.3, delta: 1.8, spark: [47.2, 48.5, 49.1, 50.6, 51.2, 52.4, 53.1, 54.3] },
  /** 综合回复率（+2.1pt） */
  replyRate: { value: 18.6, delta: 2.1, spark: [14.2, 14.8, 15.5, 16.1, 16.6, 17.2, 17.9, 18.6] },
  /** 活跃询盘（本月 +23） */
  inquiries: { value: 67, delta: 23, isCount: true, spark: [38, 41, 44, 47, 52, 56, 61, 67] },
  /** 本月成交 6 笔 / $486,000（+34.0%） */
  deals: { count: 6, amount: 486000, delta: 34.0, spark: [210, 262, 298, 335, 362, 408, 442, 486] },
  /** 覆盖市场 */
  markets: { value: 7 },
  /** AI Agent */
  agent: { tasksToday: 1284, pendingReview: PENDING_REVIEW_COUNT, successRate: 99.2, avgDuration: 3.8 },
  /** 内容资产 342 份 */
  content: { total: 342, copy: 156, image: 128, poster: 34, video: 16, digitalHuman: 8 },
} as const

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

export const FUNNEL: readonly FunnelStage[] = [
  { key: 'discovered', label: '发现',   value: 12847, rateFromPrev: null, definition: '多源发现的潜在客户总数' },
  { key: 'verified',   label: '验证',   value: 3296,  rateFromPrev: 25.7, definition: '通过三级可信验证的线索' },
  { key: 'reached',    label: '触达',   value: 1842,  rateFromPrev: 55.9, definition: '已发起首次触达的客户' },
  { key: 'opened',     label: '打开',   value: 1000,  rateFromPrev: 54.3, definition: '打开邮件 / 查看消息的客户' },
  { key: 'replied',    label: '回复',   value: 342,   rateFromPrev: 18.6, definition: '产生有效回复的客户' },
  { key: 'inquiry',    label: '询盘',   value: 67,    rateFromPrev: 19.6, definition: '提出明确采购意向' },
  { key: 'deal',       label: '成交',   value: 6,     rateFromPrev: 9.0,  definition: '本月完成成交的订单' },
] as const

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

export const CUSTOMERS: readonly Customer[] = [
  {
    id: 'bayern', company: 'Bayern Sitzsysteme GmbH', country: '德国', countryIso: 'DE',
    role: '座椅系统制造商', contact: { name: 'Stefan Wagner', title: '采购总监' },
    verification: ['pass', 'pass', 'pass'], scores: { credibility: 92, maturity: 86, priority: 95 }, stage: '询盘中',
  },
  {
    id: 'meridian', company: 'Meridian Automotive Interiors', country: '美国', countryIso: 'US',
    role: 'Tier1 内饰', contact: { name: 'Karen Doyle', title: '高级采购' },
    verification: ['pass', 'pass', 'pass'], scores: { credibility: 88, maturity: 82, priority: 90 }, stage: '已回复',
  },
  {
    id: 'norteno', company: 'Grupo Norteño Autopartes', country: '墨西哥', countryIso: 'MX',
    role: '经销商', contact: { name: 'Diego Fernández', title: '总经理' },
    verification: ['pass', 'pass', 'pending'], scores: { credibility: 76, maturity: 70, priority: 84 }, stage: '已触达',
  },
  {
    id: 'polauto', company: 'PolAuto Distribution Sp. z o.o.', country: '波兰', countryIso: 'PL',
    role: '经销商', contact: { name: 'Anna Kowalska', title: '采购经理' },
    verification: ['pass', 'pass', 'pending'], scores: { credibility: 74, maturity: 66, priority: 78 }, stage: '已验证',
  },
  {
    id: 'gulf', company: 'Gulf Crescent Auto Parts LLC', country: '阿联酋', countryIso: 'AE',
    role: '贸易商', contact: { name: 'Omar Al-Rashid', title: '创始人' },
    verification: ['pass', 'pending', 'pending'], scores: { credibility: 62, maturity: 58, priority: 71 }, stage: '已触达',
  },
  {
    id: 'mekong', company: 'Mekong Precision Industries', country: '越南', countryIso: 'VN',
    role: '制造商', contact: { name: 'Nguyen Van Thanh', title: '工程主管' },
    verification: ['pass', 'pass', 'pending'], scores: { credibility: 71, maturity: 64, priority: 66 }, stage: '新发现',
  },
  {
    id: 'aurora', company: 'Aurora Casa Ltda', country: '巴西', countryIso: 'BR',
    role: '终端品牌方（家居）', contact: { name: 'Marina Costa', title: '供应链总监' },
    verification: ['pass', 'pass', 'pass'], scores: { credibility: 85, maturity: 79, priority: 88 }, stage: '询盘中',
  },
  {
    id: 'rheinland', company: 'Rheinland Werkzeugbau AG', country: '德国', countryIso: 'DE',
    role: '模具用户', contact: { name: 'Jonas Weber', title: '技术总监' },
    verification: ['pass', 'pass', 'pass'], scores: { credibility: 90, maturity: 84, priority: 86 }, stage: '已回复',
  },
] as const

/* ============================== 目标市场（WorldMapPanel 用，合计 = 累计发现 12,847） ============================== */

export interface Market {
  country: string
  iso: string
  /** 点阵地图 97×38 网格坐标（与 src/data/worldDots.ts 同源） */
  grid: readonly [number, number]
  customers: number
  monthlyNew: number
  trend: readonly number[]
}

export const MARKETS: readonly Market[] = [
  { country: '德国',   iso: 'DE', grid: [48, 8],  customers: 3214, monthlyNew: 412, trend: [2420, 2560, 2690, 2810, 2960, 3080, 3214] },
  { country: '美国',   iso: 'US', grid: [20, 12], customers: 2986, monthlyNew: 365, trend: [2310, 2400, 2510, 2600, 2700, 2830, 2986] },
  { country: '墨西哥', iso: 'MX', grid: [18, 16], customers: 1872, monthlyNew: 238, trend: [1290, 1380, 1480, 1560, 1650, 1750, 1872] },
  { country: '波兰',   iso: 'PL', grid: [50, 8],  customers: 1406, monthlyNew: 196, trend: [960, 1030, 1100, 1180, 1250, 1320, 1406] },
  { country: '阿联酋', iso: 'AE', grid: [60, 16], customers: 1238, monthlyNew: 154, trend: [880, 940, 1000, 1060, 1120, 1180, 1238] },
  { country: '越南',   iso: 'VN', grid: [74, 19], customers: 1124, monthlyNew: 142, trend: [760, 820, 880, 940, 1000, 1060, 1124] },
  { country: '巴西',   iso: 'BR', grid: [31, 27], customers: 1007, monthlyNew: 108, trend: [660, 710, 770, 830, 890, 950, 1007] },
] as const

/** 出发点：宁波（97×38 网格坐标） */
export const ORIGIN_NINGBO = { name: '宁波', grid: [78, 14] as readonly [number, number] }

/* ============================== 多渠道触达活动（命令面板/活动页共用） ============================== */

export type CampaignStatus = '进行中' | '已完成' | '草稿'

export interface Campaign {
  id: string
  name: string
  market: string
  channels: readonly ChannelKey[]
  status: CampaignStatus
}

export const CAMPAIGNS: readonly Campaign[] = [
  { id: 'de-seat-q1', name: '德国座椅系统 Q1', market: '德国', channels: ['email', 'linkedin'], status: '进行中' },
  { id: 'mx-dist', name: '墨西哥经销商拓展', market: '墨西哥', channels: ['email', 'whatsapp'], status: '进行中' },
  { id: 'mideast-ev', name: '中东新能源汽配推广', market: '阿联酋', channels: ['email', 'landing'], status: '草稿' },
] as const

/* ============================== AI 生成来源文件（证据链常用） ============================== */

export interface EvidenceSource {
  id: string
  file: string
  type: 'pdf' | 'video' | 'record'
  /** 常用定位：页码 / 帧 / 区间 */
  locator?: string
}

export const EVIDENCE_SOURCES: readonly EvidenceSource[] = [
  { id: 'handbook',  file: '《精冲工艺产品手册.pdf》',      type: 'pdf',    locator: 'P.12' },
  { id: 'handbook2', file: '《精冲工艺产品手册.pdf》',      type: 'pdf',    locator: 'P.18' },
  { id: 'iatf',      file: '《IATF16949 证书扫描件.pdf》',  type: 'pdf' },
  { id: 'capacity',  file: '《2024 产能与交付白皮书.pdf》', type: 'pdf',    locator: 'P.6' },
  { id: 'material',  file: '《材料检测报告-DC04 钢.pdf》',  type: 'pdf' },
  { id: 'video',     file: '企业官网介绍视频',              type: 'video',  locator: '00:42 帧' },
  { id: 'customs',   file: '海关出口记录 2023-2024',        type: 'record' },
] as const

/* ============================== 实时动态文案池（Agent 动态流/日志复用） ============================== */

export interface ActivityItem {
  id: number
  agent: AgentKey
  time: string
  text: string
}

export const ACTIVITY_POOL: readonly ActivityItem[] = [
  { id: 1, agent: 'feishu',   time: '10:42:18', text: '触达执行 Agent 已向 32 位德国客户发送第 1 封 Email（活动：德国座椅系统 Q1）' },
  { id: 2, agent: 'shouheng', time: '10:41:52', text: '合规检查 Agent 通过 28 条内容，驳回 2 条（夸大表述风险）' },
  { id: 3, agent: 'lieying',  time: '10:40:37', text: '客户搜索 Agent 在 LinkedIn 发现 14 家波兰汽配经销商' },
  { id: 4, agent: 'zhiyin',   time: '10:39:21', text: '价值匹配 Agent 为 Bayern Sitzsysteme 生成匹配理由（置信度 92%）' },
  { id: 5, agent: 'zhibi',    time: '10:38:06', text: '内容创作 Agent 生成 WhatsApp 西语版开场白 ×6' },
  { id: 6, agent: 'fupan',    time: '10:36:44', text: '效果优化 Agent 完成第 2 次模型迭代：回复率预测 +2.1pt' },
  { id: 7, agent: 'guanlan',  time: '10:35:09', text: '市场研究 Agent 更新《墨西哥汽配进口月报》' },
] as const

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
