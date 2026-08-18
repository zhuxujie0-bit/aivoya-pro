/**
 * 线索池页面私有数据（leads.md §4-§6）。
 * 8 家目标客户引用 src/data/mock.ts（design.md §10），另补 4 家同风格虚构公司，
 * 验证明细/时间线/最近活动为页面级演示数据，不与全站 KPI 冲突。
 */
import { CUSTOMERS, type VerificationStatus, type LeadStage } from '@/data/mock'
import { getSavedBuyerLeads, type SavedBuyerLead } from '@/lib/buyer-intelligence'
import { generateVoyaAivoyaLeads } from './voya-lead-library'

export type LeadStageEx = LeadStage | '成交' | '高风险'
export type LeadSource = '搜索' | '导入' | '转介绍' | '买家情报' | 'Voya' | '手动添加'

export interface PhoneCheck {
  number: string
  status: string
  region: string
  lineType: string
  verifiedAt: string
}

export interface EmailCheck {
  address: string
  format: boolean
  mx: boolean
  smtp: boolean
  risk: '低' | '中' | '高'
  disposable: boolean
}

export interface CustomsCheck {
  ok: boolean
  shipments?: number
  hsCode?: string
  hsDesc?: string
  suppliers?: string
  lastArrival?: string
  failReason?: string
}

export interface TimelineNode {
  date: string
  text: string
  current?: boolean
}

export interface Lead {
  id: string
  company: string
  country: string
  countryIso: string
  role: string
  contact: { name: string; title: string }
  /** [电话, 邮箱, 反向海关] */
  verification: [VerificationStatus, VerificationStatus, VerificationStatus]
  scores: { credibility: number; maturity: number; priority: number }
  stage: LeadStageEx
  source: LeadSource
  lastActivity: string
  phone: PhoneCheck | null
  email: EmailCheck | null
  customs: CustomsCheck | null
  /** 下次自动复核日期 */
  nextReview: string
  intentProducts: readonly string[]
  campaign?: string
  timeline: readonly TimelineNode[]
  aiInsight: string
  dealProbability: number
}

interface LeadDetail {
  source: LeadSource
  lastActivity: string
  phone: PhoneCheck | null
  email: EmailCheck | null
  customs: CustomsCheck | null
  nextReview: string
  intentProducts: readonly string[]
  campaign?: string
  timeline: readonly TimelineNode[]
  aiInsight: string
  dealProbability: number
}

/* ---------------- 8 家 mock 客户的页面级明细 ---------------- */

const DETAILS: Record<string, LeadDetail> = {
  bayern: {
    source: '搜索',
    lastActivity: 'AI 已发送首轮 Email · 2 天前',
    phone: { number: '+49 89 5521 4470', status: '活跃', region: '慕尼黑, DE', lineType: '企业固话', verifiedAt: '2025-01-10' },
    email: { address: 's.wagner@bayern-sitz.de', format: true, mx: true, smtp: true, risk: '低', disposable: false },
    customs: { ok: true, shipments: 12, hsCode: 'HS 8708.29', hsDesc: '车身零部件', suppliers: '2 家（宁波/苏州）', lastArrival: '2024-12-18' },
    nextReview: '2025-02-09',
    intentProducts: ['座椅调角器齿板', '精冲模具定制'],
    campaign: '德国座椅系统 Q1 · 第 2 封待发送',
    timeline: [
      { date: '01-06', text: '猎影 Agent 发现（LinkedIn）' },
      { date: '01-08', text: '三级验证通过 3/3' },
      { date: '01-09', text: '拾节 Agent 发送首轮 Email（德语）' },
      { date: '01-11', text: '打开邮件 3 次' },
      { date: '01-12', text: '回复并询盘', current: true },
    ],
    aiInsight: '该客户处于询盘窗口期，建议 24 小时内回复并附 PPAP 文件；预测成交概率 34%。',
    dealProbability: 34,
  },
  meridian: {
    source: '搜索',
    lastActivity: '回复 LinkedIn 私信 · 5 小时前',
    phone: { number: '+1 313 555 0184', status: '活跃', region: '底特律, US', lineType: '企业总机', verifiedAt: '2025-01-09' },
    email: { address: 'k.doyle@meridian-interiors.com', format: true, mx: true, smtp: true, risk: '低', disposable: false },
    customs: { ok: true, shipments: 21, hsCode: 'HS 8708.29', hsDesc: '车身零部件', suppliers: '3 家（宁波/东莞/苏州）', lastArrival: '2025-01-03' },
    nextReview: '2025-02-08',
    intentProducts: ['安全带锁扣组件', '座椅调角器齿板'],
    campaign: '北美 Tier1 拓展 · 第 3 封待发送',
    timeline: [
      { date: '01-04', text: '猎影 Agent 发现（官网询盘表单）' },
      { date: '01-05', text: '三级验证通过 3/3' },
      { date: '01-07', text: '拾节 Agent 发送首轮 Email（英语）' },
      { date: '01-10', text: 'LinkedIn 建立联系' },
      { date: '01-13', text: '回复索要产品手册', current: true },
    ],
    aiInsight: '客户明确索要齿板与锁扣手册，建议发送英文版资料并预约本周视频验厂。',
    dealProbability: 29,
  },
  norteno: {
    source: '转介绍',
    lastActivity: 'WhatsApp 已读首轮报价 · 1 天前',
    phone: { number: '+52 81 8355 2210', status: '活跃', region: '蒙特雷, MX', lineType: '移动号码', verifiedAt: '2025-01-11' },
    email: { address: 'diego@gruponorteno.mx', format: true, mx: true, smtp: true, risk: '中', disposable: false },
    customs: null,
    nextReview: '2025-02-10',
    intentProducts: ['安全带锁扣组件'],
    campaign: '墨西哥经销商拓展 · 第 1 封已发送',
    timeline: [
      { date: '01-07', text: '老客户转介绍（Grupo Norteño 采购网络）' },
      { date: '01-09', text: '电话/邮箱验证通过 2/3' },
      { date: '01-10', text: '拾节 Agent 发送 WhatsApp 西语开场白' },
      { date: '01-12', text: '已读首轮报价', current: true },
    ],
    aiInsight: '经销商对锁扣件询价敏感，建议提供阶梯 MOQ 报价并强调 21 天交付。',
    dealProbability: 22,
  },
  polauto: {
    source: '搜索',
    lastActivity: '验证通过，待首次触达 · 3 天前',
    phone: { number: '+48 22 654 7789', status: '活跃', region: '华沙, PL', lineType: '企业固话', verifiedAt: '2025-01-08' },
    email: { address: 'a.kowalska@polauto.pl', format: true, mx: true, smtp: true, risk: '低', disposable: false },
    customs: null,
    nextReview: '2025-02-07',
    intentProducts: ['座椅调角器齿板'],
    timeline: [
      { date: '01-06', text: '猎影 Agent 发现（LinkedIn 波兰经销商集群）' },
      { date: '01-08', text: '电话/邮箱验证通过 2/3', current: true },
    ],
    aiInsight: '波兰经销商集群活跃，建议以「欧盟仓储 48h 配送」作为首轮触达钩子。',
    dealProbability: 15,
  },
  gulf: {
    source: '导入',
    lastActivity: 'AI 已发送首轮 Email · 4 天前',
    phone: { number: '+971 4 552 8890', status: '活跃', region: '迪拜, AE', lineType: '企业固话', verifiedAt: '2025-01-07' },
    email: null,
    customs: null,
    nextReview: '2025-02-06',
    intentProducts: ['新能源电池连接排'],
    campaign: '中东新能源汽配推广 · 第 1 封已发送',
    timeline: [
      { date: '01-03', text: '展会名片批量导入（Automechanika Dubai）' },
      { date: '01-07', text: '电话验证通过 1/3' },
      { date: '01-08', text: '拾节 Agent 发送首轮 Email（英语）', current: true },
    ],
    aiInsight: '贸易商关注新能源连接排，邮箱与海关待验证，建议先补验再加大触达力度。',
    dealProbability: 12,
  },
  mekong: {
    source: '搜索',
    lastActivity: '新发现，待触达 · 6 小时前',
    phone: { number: '+84 28 3915 6642', status: '活跃', region: '胡志明市, VN', lineType: '企业固话', verifiedAt: '2025-01-13' },
    email: { address: 'thanh.nv@mekongprecision.vn', format: true, mx: true, smtp: true, risk: '低', disposable: false },
    customs: null,
    nextReview: '2025-02-12',
    intentProducts: ['精冲模具定制'],
    timeline: [
      { date: '01-12', text: '猎影 Agent 发现（越南制造商目录）' },
      { date: '01-13', text: '电话/邮箱验证通过 2/3', current: true },
    ],
    aiInsight: '工程主管关注模具定制能力，首轮触达建议附模具车间视频与公差对照表。',
    dealProbability: 9,
  },
  aurora: {
    source: '搜索',
    lastActivity: 'WhatsApp 询盘回复 · 3 小时前',
    phone: { number: '+55 11 4002 7631', status: '活跃', region: '圣保罗, BR', lineType: '企业总机', verifiedAt: '2025-01-10' },
    email: { address: 'marina.costa@auroracasa.com.br', format: true, mx: true, smtp: true, risk: '低', disposable: false },
    customs: { ok: true, shipments: 8, hsCode: 'HS 9401.90', hsDesc: '座椅调角机构件', suppliers: '1 家（宁波）', lastArrival: '2024-11-27' },
    nextReview: '2025-02-09',
    intentProducts: ['座椅调角器齿板'],
    campaign: '南美家居品牌拓展 · 第 2 封待发送',
    timeline: [
      { date: '01-05', text: '猎影 Agent 发现（海关数据反向匹配）' },
      { date: '01-07', text: '三级验证通过 3/3' },
      { date: '01-08', text: '拾节 Agent 发送 WhatsApp 葡语开场白' },
      { date: '01-13', text: '回复询盘，约视频会议', current: true },
    ],
    aiInsight: '客户已约视频会议，建议 24h 内发送葡语报价单与交期承诺，预测成交概率 31%。',
    dealProbability: 31,
  },
  rheinland: {
    source: '转介绍',
    lastActivity: '回复 Email 确认图纸 · 1 天前',
    phone: { number: '+49 211 900 4432', status: '活跃', region: '杜塞尔多夫, DE', lineType: '企业固话', verifiedAt: '2025-01-09' },
    email: { address: 'j.weber@rheinland-werkzeugbau.de', format: true, mx: true, smtp: true, risk: '低', disposable: false },
    customs: { ok: true, shipments: 16, hsCode: 'HS 8207.30', hsDesc: '冲压模具及零件', suppliers: '2 家（宁波/天津）', lastArrival: '2024-12-30' },
    nextReview: '2025-02-08',
    intentProducts: ['精冲模具定制'],
    campaign: '德国模具用户深耕 · 技术对接中',
    timeline: [
      { date: '01-02', text: '展会同行转介绍（汉诺威工业展）' },
      { date: '01-04', text: '三级验证通过 3/3' },
      { date: '01-06', text: '拾节 Agent 发送首轮 Email（德语）' },
      { date: '01-11', text: '回复确认模具图纸需求', current: true },
    ],
    aiInsight: '技术总监已确认图纸需求，建议安排模具工程师对接并提供 DFM 分析报告。',
    dealProbability: 27,
  },
}

const BASE: readonly Lead[] = CUSTOMERS.map((c) => {
  const detail = DETAILS[c.id]
  return {
    id: c.id,
    company: c.company,
    country: c.country,
    countryIso: c.countryIso,
    role: c.role,
    contact: c.contact,
    verification: [...c.verification] as Lead['verification'],
    scores: { ...c.scores },
    stage: c.stage as LeadStageEx,
    source: detail.source,
    lastActivity: detail.lastActivity,
    phone: detail.phone,
    email: detail.email,
    customs: detail.customs,
    nextReview: detail.nextReview,
    intentProducts: detail.intentProducts,
    campaign: detail.campaign,
    timeline: detail.timeline,
    aiInsight: detail.aiInsight,
    dealProbability: detail.dealProbability,
  }
})

/* ---------------- 补 4 行虚构公司（leads.md §4） ---------------- */

const EXTRA: readonly Lead[] = [
  {
    id: 'saigon',
    company: 'Saigon OEM Components',
    country: '越南', countryIso: 'VN',
    role: '制造商',
    contact: { name: 'Tran Minh Duc', title: '采购总监' },
    verification: ['pass', 'pass', 'pass'],
    scores: { credibility: 83, maturity: 77, priority: 69 },
    stage: '成交',
    source: '搜索',
    lastActivity: '首单 $68,000 已确认 · 1 周前',
    phone: { number: '+84 24 3826 5517', status: '活跃', region: '河内, VN', lineType: '企业固话', verifiedAt: '2024-12-28' },
    email: { address: 'duc.tran@saigon-oem.vn', format: true, mx: true, smtp: true, risk: '低', disposable: false },
    customs: { ok: true, shipments: 9, hsCode: 'HS 8708.29', hsDesc: '车身零部件', suppliers: '2 家（宁波/广州）', lastArrival: '2025-01-05' },
    nextReview: '2025-01-27',
    intentProducts: ['安全带锁扣组件'],
    campaign: '越南制造商深耕 · 复购跟进',
    timeline: [
      { date: '12-02', text: '猎影 Agent 发现（越南制造商目录）' },
      { date: '12-05', text: '三级验证通过 3/3' },
      { date: '12-09', text: '拾节 Agent 发送首轮 Email（英语）' },
      { date: '12-20', text: '视频验厂完成' },
      { date: '01-06', text: '首单成交 $68,000', current: true },
    ],
    aiInsight: '首单交付中，建议提前 1 周跟进复购计划并推送锁扣件年度框架报价。',
    dealProbability: 72,
  },
  {
    id: 'alnoor',
    company: 'Al Noor Motors Trading',
    country: '阿联酋', countryIso: 'AE',
    role: '经销商',
    contact: { name: 'Fatima Al-Mazrouei', title: '采购主管' },
    verification: ['pass', 'pass', 'pending'],
    scores: { credibility: 68, maturity: 61, priority: 57 },
    stage: '已验证',
    source: '导入',
    lastActivity: '验证通过，待首次触达 · 2 天前',
    phone: { number: '+971 2 677 3345', status: '活跃', region: '阿布扎比, AE', lineType: '企业总机', verifiedAt: '2025-01-11' },
    email: { address: 'fatima@alnoor-motors.ae', format: true, mx: true, smtp: true, risk: '中', disposable: false },
    customs: null,
    nextReview: '2025-02-10',
    intentProducts: ['安全带锁扣组件'],
    timeline: [
      { date: '01-08', text: '展会名片批量导入（Automechanika Dubai）' },
      { date: '01-11', text: '电话/邮箱验证通过 2/3', current: true },
    ],
    aiInsight: '经销商体量中等，建议以低 MOQ 试单方案首次触达，降低决策门槛。',
    dealProbability: 11,
  },
  {
    id: 'baja',
    company: 'Baja Pacific Autopartes',
    country: '墨西哥', countryIso: 'MX',
    role: '贸易商',
    contact: { name: 'Sofía Herrera', title: '运营经理' },
    verification: ['pass', 'pending', 'pending'],
    scores: { credibility: 58, maturity: 52, priority: 63 },
    stage: '新发现',
    source: '搜索',
    lastActivity: '新发现，待验证 · 1 天前',
    phone: { number: '+52 664 688 2093', status: '活跃', region: '蒂华纳, MX', lineType: '移动号码', verifiedAt: '2025-01-12' },
    email: null,
    customs: null,
    nextReview: '2025-02-11',
    intentProducts: ['座椅调角器齿板'],
    timeline: [
      { date: '01-12', text: '猎影 Agent 发现（墨西哥汽配进口月报）' },
      { date: '01-13', text: '电话验证通过 1/3', current: true },
    ],
    aiInsight: '邮箱与海关待验证，建议先完成三级验证再进入触达序列。',
    dealProbability: 7,
  },
  {
    id: 'pacific',
    company: 'Pacific Rim Trading Co.',
    country: '美国', countryIso: 'US',
    role: '贸易商',
    contact: { name: 'Mike Sullivan', title: '采购经理' },
    verification: ['pass', 'pending', 'fail'],
    scores: { credibility: 45, maturity: 38, priority: 30 },
    stage: '高风险',
    source: '导入',
    lastActivity: '海关核验失败 · 2 天前',
    phone: { number: '+1 562 555 0742', status: '可接通', region: '洛杉矶, US', lineType: '移动号码', verifiedAt: '2025-01-11' },
    email: { address: 'mike@pacificrim-trade.com', format: true, mx: true, smtp: false, risk: '高', disposable: true },
    customs: { ok: false, failReason: '近 36 个月无中国进口记录' },
    nextReview: '2025-02-10',
    intentProducts: ['座椅调角器齿板'],
    timeline: [
      { date: '01-06', text: '名录批量导入（行业协会名单）' },
      { date: '01-11', text: '电话验证通过，邮箱存在风险' },
      { date: '01-11', text: '海关核验失败：无中国进口记录', current: true },
    ],
    aiInsight: '海关记录缺失且邮箱为一次性域名，疑似中间商转售，建议人工复核后再决定是否触达。',
    dealProbability: 3,
  },
]

export const VOYA_LEADS: readonly Lead[] = generateVoyaAivoyaLeads()
export const LEADS: readonly Lead[] = [...BASE, ...EXTRA, ...VOYA_LEADS]

export function buyerIntelligenceLeadToLead(saved: SavedBuyerLead): Lead {
  const buyer = saved.buyer
  const title = saved.enrichment.apollo.contactFilters.titles[0] ?? '采购负责人'
  const latestShipmentDate = buyer.latestShipment?.observedAt?.slice(0, 10)
  return {
    id: saved.leadId,
    company: buyer.name,
    country: buyer.location.country === 'United States' ? '美国' : buyer.location.country,
    countryIso: buyer.location.country === 'United States' ? 'US' : buyer.location.country.slice(0, 2).toUpperCase(),
    role: buyerTypeLabel(buyer.buyerType),
    contact: { name: '待匹配采购负责人', title },
    verification: ['pending', 'pending', 'pass'],
    scores: {
      credibility: buyer.opportunityScore,
      maturity: Math.round(buyer.confidence * 100),
      priority: buyer.opportunityScore,
    },
    stage: '新发现',
    source: '买家情报',
    lastActivity: '买家情报已保存 · 待补全采购联系人',
    phone: null,
    email: null,
    customs: {
      ok: true,
      shipments: buyer.shipmentFrequency.shipmentCount,
      hsCode: buyer.topHsCodes[0],
      hsDesc: buyer.topProducts[0],
      suppliers: `${buyer.supplierCount} 家供应商`,
      lastArrival: latestShipmentDate,
    },
    nextReview: addDays(saved.savedAt, 7),
    intentProducts: buyer.topProducts,
    campaign: '待加入首轮触达活动',
    timeline: [
      { date: saved.savedAt.slice(5, 10), text: `来自客户搜索：${saved.query}` },
      { date: latestShipmentDate?.slice(5, 10) ?? '未知', text: `演示海关情报：近 12 月匹配进口 ${buyer.shipmentFrequency.shipmentCount} 次` },
      { date: '待处理', text: '下一步：补全采购负责人', current: true },
    ],
    aiInsight: `${buyer.reasons[0] ?? '该买家与目标产品匹配'}。建议先补全采购负责人，再进入多渠道触达。`,
    dealProbability: Math.min(45, Math.max(8, Math.round(buyer.opportunityScore * 0.36))),
  }
}

export function getLeadsWithSavedBuyerIntelligence(base: readonly Lead[] = LEADS): Lead[] {
  const savedLeads = getSavedBuyerLeads().map(buyerIntelligenceLeadToLead)
  const savedIds = new Set(savedLeads.map((lead) => lead.id))
  return [...savedLeads, ...base.filter((lead) => !savedIds.has(lead.id))]
}

/* ---------------- 展示元数据 ---------------- */

export const STAGE_META: Record<LeadStageEx, { badge: string }> = {
  '新发现': { badge: 'bg-sand-100 text-sand-600' },
  '已验证': { badge: 'bg-pine-100 text-pine-700' },
  '已触达': { badge: 'bg-info-bg text-info' },
  '已回复': { badge: 'bg-pine-600 text-white' },
  '询盘中': { badge: 'bg-amber-500 text-white' },
  '成交':   { badge: 'bg-success-bg text-success' },
  '高风险': { badge: 'bg-danger-bg text-danger' },
}

export const ALL_STAGES: readonly LeadStageEx[] = ['新发现', '已验证', '已触达', '已回复', '询盘中', '成交', '高风险']
export const ALL_SOURCES: readonly LeadSource[] = ['搜索', '导入', '转介绍', '买家情报', 'Voya', '手动添加']
export const ALL_COUNTRIES: readonly string[] = [...new Set(LEADS.map((l) => l.country))]

export type ScoreBand = 'all' | 'high' | 'mid' | 'low'
export const SCORE_BANDS: Record<Exclude<ScoreBand, 'all'>, { label: string; test: (v: number) => boolean }> = {
  high: { label: '优先级 ≥80', test: (v) => v >= 80 },
  mid:  { label: '60–79',      test: (v) => v >= 60 && v < 80 },
  low:  { label: '<60',        test: (v) => v < 60 },
}

function buyerTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    brand: '品牌商',
    distributor: '分销商',
    retailer: '零售商',
    wholesaler: '批发商',
    manufacturer: '制造商',
    importer: '进口商',
    ecommerce: '电商卖家',
    hospitality: '酒店/工程买家',
    government: '政府采购',
    unknown: '待分类买家',
  }
  return labels[type] ?? '目标买家'
}

function addDays(dateValue: string, days: number): string {
  const date = new Date(dateValue)
  if (Number.isNaN(date.getTime())) return '2026-07-29'
  date.setDate(date.getDate() + days)
  return date.toISOString().slice(0, 10)
}
