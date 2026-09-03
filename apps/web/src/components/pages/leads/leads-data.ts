import { getSavedBuyerLeads, type SavedBuyerLead } from '@/lib/buyer-intelligence'

export type LeadStageEx = '新发现' | '已验证' | '已触达' | '已回复' | '询盘中' | '成交' | '高风险'
export type LeadSource = '搜索' | '导入' | '转介绍' | '买家情报' | '手动添加' | '桌面端导入' | '海外线索'
export type VerificationStatus = 'pass' | 'pending' | 'fail'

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
  relationTypes?: readonly ('SEARCHED' | 'CLAIMED' | 'IMPORTED')[]
  lastActivity: string
  phone: PhoneCheck | null
  email: EmailCheck | null
  customs: CustomsCheck | null
  nextReview: string
  intentProducts: readonly string[]
  campaign?: string
  /** 线索归属（被分配的 WorkspaceMember）；未分配时为空。 */
  ownerMemberId?: string
  ownerName?: string
  timeline: readonly TimelineNode[]
  aiInsight: string
  dealProbability: number
}

// The lead pool starts empty. Only persisted API results, CSV imports, manual
// additions, and saved buyer-intelligence results can populate it.
export const LEADS: readonly Lead[] = []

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
      { date: latestShipmentDate?.slice(5, 10) ?? '未知', text: `进口信号：近 12 月匹配进口 ${buyer.shipmentFrequency.shipmentCount} 次` },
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

export const STAGE_META: Record<LeadStageEx, { badge: string }> = {
  '新发现': { badge: 'bg-sand-100 text-sand-600' },
  '已验证': { badge: 'bg-pine-100 text-pine-700' },
  '已触达': { badge: 'bg-info-bg text-info' },
  '已回复': { badge: 'bg-pine-600 text-white' },
  '询盘中': { badge: 'bg-amber-500 text-white' },
  '成交': { badge: 'bg-success-bg text-success' },
  '高风险': { badge: 'bg-danger-bg text-danger' },
}

export const ALL_STAGES: readonly LeadStageEx[] = ['新发现', '已验证', '已触达', '已回复', '询盘中', '成交', '高风险']
export const ALL_SOURCES: readonly LeadSource[] = ['搜索', '导入', '转介绍', '买家情报', '手动添加', '桌面端导入', '海外线索']
export const ALL_COUNTRIES: readonly string[] = []

export type ScoreBand = 'all' | 'high' | 'mid' | 'low'
export const SCORE_BANDS: Record<Exclude<ScoreBand, 'all'>, { label: string; test: (value: number) => boolean }> = {
  high: { label: '优先级 ≥80', test: (value) => value >= 80 },
  mid: { label: '60–79', test: (value) => value >= 60 && value < 80 },
  low: { label: '<60', test: (value) => value < 60 },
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
