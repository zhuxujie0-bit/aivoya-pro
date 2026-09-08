/**
 * Pricing catalog — the single source of truth for plans, credits, and top-up packs.
 *
 * Read by: the plan seed/provisioning (canonical DB), the customer billing screen
 * (`BillingSection.tsx`), and the operator console. Keep prices/quotas here only —
 * never hardcode them in seeds or UI.
 *
 * `costRmb` is INTERNAL (cost basis for margin analysis). The customer-facing UI must
 * render `unitPriceRmb` and quotas only, never `costRmb`.
 */

/** Entitlement keys that back each customer-facing credit meter. */
export const CREDIT_KEYS = [
  'lead.search',
  'lead.enrich',
  'lead.outreach',
  'lead.verify',
  'phase0.test.jobs',
  'digital_human.avatars',
] as const

export type CreditKey = (typeof CREDIT_KEYS)[number]

export interface CreditMeta {
  readonly key: CreditKey
  /** Chinese label shown to customers. */
  readonly label: string
  /** One line: "what one credit is spent on" (tooltip copy). */
  readonly desc: string
  /** À-la-carte top-up price per unit, RMB. */
  readonly unitPriceRmb: number
  /** INTERNAL cost per unit, RMB. Never render to customers. */
  readonly costRmb: number
}

export const CREDITS: Readonly<Record<CreditKey, CreditMeta>> = {
  'lead.search': {
    key: 'lead.search',
    label: '海外买家搜索',
    desc: '每运行一次买家搜索扣 1 次（返回公司名单与海关档案）',
    unitPriceRmb: 1.49,
    costRmb: 1.0,
  },
  'lead.enrich': {
    key: 'lead.enrich',
    label: '联系人挖掘',
    desc: '每解锁一家公司的联系人（邮箱·电话·LinkedIn·社媒）扣 1 次',
    unitPriceRmb: 1.99,
    costRmb: 0.4,
  },
  'lead.outreach': {
    key: 'lead.outreach',
    label: '触达/外联',
    desc: '每向买家发送一次触达（邮件/消息）扣 1 次',
    unitPriceRmb: 0.99,
    costRmb: 0.15,
  },
  'lead.verify': {
    key: 'lead.verify',
    label: '邮箱/公司验证',
    desc: '每验证一个邮箱或公司信息扣 1 次',
    unitPriceRmb: 0.099,
    costRmb: 0, // 自建服务，成本≈0
  },
  'phase0.test.jobs': {
    key: 'phase0.test.jobs',
    label: 'AI 任务',
    desc: '每运行一次智能体自动任务扣 1 次',
    unitPriceRmb: 0.03,
    costRmb: 0.02,
  },
  'digital_human.avatars': {
    key: 'digital_human.avatars',
    label: '数字人形象',
    desc: '每训练一个数字人形象扣 1 个',
    unitPriceRmb: 99,
    costRmb: 35,
  },
}

export const PLAN_KEYS = ['free', 'pro', 'team', 'enterprise'] as const
export type PlanKey = (typeof PLAN_KEYS)[number]

/** Sentinel for "unlimited / custom" seat or quota values. */
export const UNLIMITED = -1

export interface PlanDef {
  readonly key: PlanKey
  /** Chinese plan name. */
  readonly name: string
  /** Monthly price RMB; null = 定制/sales-led. */
  readonly monthlyRmb: number | null
  /** Annual price RMB; null = 定制/sales-led. */
  readonly annualRmb: number | null
  /** True for the sales-led custom tier (Enterprise). */
  readonly custom: boolean
  /** Whether this is the highlighted "最受欢迎" tier. */
  readonly featured: boolean
  /** Monthly quota per credit. UNLIMITED (-1) = 不限/定制. */
  readonly quotas: Readonly<Record<CreditKey, number>>
  /** Max buyers returned per single search — the cost dial. */
  readonly resultCap: number
  /** Seats. UNLIMITED (-1) = 不限. */
  readonly seats: number
  readonly support: string
}

export const PLANS: Readonly<Record<PlanKey, PlanDef>> = {
  free: {
    key: 'free',
    name: '免费版',
    monthlyRmb: 0,
    annualRmb: 0,
    custom: false,
    featured: false,
    quotas: {
      'lead.search': 20,
      'lead.enrich': 10,
      'lead.outreach': 20,
      'lead.verify': 50,
      'phase0.test.jobs': 50,
      'digital_human.avatars': 0,
    },
    resultCap: 20,
    seats: 1,
    support: '社区',
  },
  pro: {
    key: 'pro',
    name: '专业版',
    monthlyRmb: 249,
    annualRmb: 2490,
    custom: false,
    featured: false,
    quotas: {
      'lead.search': 200,
      'lead.enrich': 80,
      'lead.outreach': 150,
      'lead.verify': 500,
      'phase0.test.jobs': 1500,
      'digital_human.avatars': 1,
    },
    resultCap: 20,
    seats: 1,
    support: '工单',
  },
  team: {
    key: 'team',
    name: '团队版',
    monthlyRmb: 749,
    annualRmb: 7490,
    custom: false,
    featured: true,
    quotas: {
      'lead.search': 600,
      'lead.enrich': 300,
      'lead.outreach': 600,
      'lead.verify': 2000,
      'phase0.test.jobs': 5000,
      'digital_human.avatars': 1,
    },
    resultCap: 50,
    seats: 5,
    support: '优先工单',
  },
  enterprise: {
    key: 'enterprise',
    name: '企业版',
    monthlyRmb: null,
    annualRmb: 15000, // 起步价 / floor
    custom: true,
    featured: false,
    quotas: {
      'lead.search': 2000,
      'lead.enrich': 1000,
      'lead.outreach': 2000,
      'lead.verify': 6000,
      'phase0.test.jobs': 15000,
      'digital_human.avatars': UNLIMITED,
    },
    resultCap: 100,
    seats: UNLIMITED,
    support: '专属客户经理 · 7×24',
  },
}

export interface PackDef {
  readonly id: string
  readonly creditKey: CreditKey
  /** Chinese pack label. */
  readonly label: string
  readonly quantity: number
  readonly priceRmb: number
}

/** À-la-carte top-up packs. Valid 12 months; credited to the tenant's "wallet" bucket. */
export const PACKS: readonly PackDef[] = [
  { id: 'pack.enrich.100', creditKey: 'lead.enrich', label: '联系人挖掘包', quantity: 100, priceRmb: 199 },
  { id: 'pack.outreach.100', creditKey: 'lead.outreach', label: '触达包', quantity: 100, priceRmb: 99 },
  { id: 'pack.verify.1000', creditKey: 'lead.verify', label: '验证包', quantity: 1000, priceRmb: 99 },
  { id: 'pack.search.100', creditKey: 'lead.search', label: '搜索包', quantity: 100, priceRmb: 149 },
  { id: 'pack.aitask.5000', creditKey: 'phase0.test.jobs', label: 'AI 任务包', quantity: 5000, priceRmb: 149 },
  { id: 'pack.avatar.1', creditKey: 'digital_human.avatars', label: '数字人形象', quantity: 1, priceRmb: 99 },
]

// ---- helpers ----

export function creditLabel(key: string): string {
  return (CREDITS as Record<string, CreditMeta>)[key]?.label ?? key
}

export function isCreditKey(key: string): key is CreditKey {
  return (CREDIT_KEYS as readonly string[]).includes(key)
}

export function planByKey(key: string): PlanDef | undefined {
  return (PLANS as Record<string, PlanDef>)[key]
}

export function packById(id: string): PackDef | undefined {
  return PACKS.find((pack) => pack.id === id)
}

/** Ordered credit keys for consistent UI rendering. */
export const CREDIT_DISPLAY_ORDER: readonly CreditKey[] = [
  'lead.search',
  'lead.enrich',
  'lead.outreach',
  'lead.verify',
  'phase0.test.jobs',
  'digital_human.avatars',
]
