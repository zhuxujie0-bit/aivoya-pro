import { icpRoleFromDisplayRole, type IcpBuyerRole } from '@/lib/search-leads/icp-vocabulary'
import type { CompanyTradeSnapshotDto } from '@/lib/search-leads/client'

/**
 * 客户搜索页面私有数据（search.md）。
 * 公司主数据口径来自 @/data/mock（design.md §10 客户表），此处补充匹配理由/切入点/详情。
 */

/* ============================== 搜索策略 ============================== */

export interface SearchStrategy {
  /** 目标画像 */
  industry: string
  role: string
  scale: string
  region: string
  countries?: readonly string[]
  /** 关键词矩阵：德语 / 英语 / 其他语种 */
  keywordsDe: readonly string[]
  keywordsEn: readonly string[]
  /** 限定词 */
  qualifier: string
  /** 结果集（mock 客户 id，按匹配度排序展示） */
  resultIds: readonly string[]
}

export interface Task3SearchIntentInput {
  query: string
  limit: number
  location?: string
  country?: string
  countries?: readonly string[]
  buyerType?: string
  icp?: Task3SearchIcp
  detailLevel?: 'discovery' | 'full'
}

export interface Task3SearchIcp {
  /**
   * 决策人角色，取值是我们自己的词表（见 lib/search-leads/icp-vocabulary）。
   * 供应商的 person_titles / seniorities / departments 由服务端在
   * icp-provider-mapping 里翻译，浏览器不认识 Apollo 的词。
   */
  role?: IcpBuyerRole
  industryKeywords?: readonly string[]
  countries?: readonly string[]
  personTitles?: readonly string[]
  seniorities?: readonly string[]
  employeeRanges?: readonly string[]
  departments?: readonly string[]
  annualPurchaseMin?: { amount: number; currency: 'EUR' | 'USD' | 'CNY' }
}

/** 根据自然语言查询生成搜索策略（默认口径见 search.md Section 2） */
export function buildStrategy(query: string): SearchStrategy {
  const intent = parseSearchIntent(query)
  return {
    /*
      界面上这一栏回答的是「我把你输入的话理解成了什么」，受众是人，
      所以照原样显示、不加工——把「采购总监」从里面抹掉又不在别处补回来，
      信息是净减少的。给供应商用的那份结构化条件在 buildTask3SearchInput 里，
      两者受众不同，不该共用同一个加工结果。
    */
    industry: intent.displayProduct,
    role: intent.role,
    scale: intent.scale,
    region: intent.region,
    countries: intent.countries,
    keywordsDe: [],
    keywordsEn: intent.keywords,
    qualifier: intent.qualifier,
    resultIds: [],
  }
}

/** Foreground discovery target — how many real companies one manual search pulls + pool-writes. */
export const FOREGROUND_SEARCH_TARGET = 1000

export function buildTask3SearchInput(query: string): Task3SearchIntentInput {
  const intent = parseSearchIntent(query)
  return {
    query: query.trim(),
    // Discovery is company-only (no per-company enrichment) and free via Apollo pagination, so one
    // search can pull + score + pool-write up to ~1000 real companies. Contacts/intelligence are
    // enriched on demand from the company drawer. (Full sync enrichment ~24s/company would overrun
    // the gateway timeout → the old "non-JSON 504" bug.)
    limit: FOREGROUND_SEARCH_TARGET,
    detailLevel: 'discovery',
    ...(intent.location ? { location: intent.location } : {}),
    ...(intent.country ? { country: intent.country } : {}),
    ...(intent.countries.length > 0 ? { countries: intent.countries } : {}),
    ...(intent.buyerType ? { buyerType: intent.buyerType } : {}),
    icp: {
      industryKeywords: [intent.product],
      countries: intent.countries,
      // 只发角色枚举。Apollo 的 person_titles / seniorities / departments 由服务端翻译，
      // 免得同一份词表在浏览器、服务端、以及将来的下拉里各存一份、彼此漂移。
      ...(icpRoleFromDisplayRole(intent.role) ? { role: icpRoleFromDisplayRole(intent.role) } : {}),
      ...(intent.annualPurchaseMin ? { annualPurchaseMin: intent.annualPurchaseMin } : {}),
    },
  }
}

/**
 * The interactive page must return its first usable results promptly. A single
 * browser request must not synchronously enrich and score a 100-company batch.
 */
export function foregroundSearchResultLimit(): number {
  return 20
}

function parseSearchIntent(query: string): {
  product: string
  displayProduct: string
  role: string
  scale: string
  region: string
  keywords: string[]
  qualifier: string
  countries: string[]
  annualPurchaseMin?: { amount: number; currency: 'EUR' | 'USD' | 'CNY' }
  location?: string
  country?: string
  buyerType?: string
} {
  const clean = query.trim().replace(/\s+/g, ' ')
  const normalized = clean.toLowerCase()
  const countries = detectCountries(normalized)
  const country = countries[0]
  const location = detectLocation(normalized)
  const product = inferProduct(clean, location)
  const displayProduct = inferDisplayProduct(clean, location)
  const role = inferRole(normalized)
  const scale = inferScale(normalized)
  /*
    两个 buyerType，受众不同：
      · displayBuyerType 用用户原话，进策略卡的关键词——人要看到自己说了什么
      · buyerType 用拆过的行业词，随请求发给供应商
    合成一个的话，界面就会跟着供应商口径变（真机上「采购总监」从行业里消失就是这么来的）。
  */
  const displayBuyerType = inferBuyerType({ product: displayProduct, role, scale, normalized })
  const buyerType = inferBuyerType({ product, role, scale, normalized })
  return {
    product,
    displayProduct,
    role,
    scale,
    region: formatIntentRegion({ countries, country, location }),
    countries,
    keywords: uniqueIntentKeywords([displayProduct, displayBuyerType, clean]),
    qualifier: inferQualifier({ role, scale, normalized }),
    location,
    country,
    buyerType,
    annualPurchaseMin: inferAnnualPurchaseMin(normalized),
  }
}

function detectCountries(normalized: string): string[] {
  const candidates: Array<[RegExp, string]> = [
    [/\b(canada|toronto|ontario|vancouver|montreal|calgary|ottawa)\b/, 'Canada'],
    [/\b(united states|usa|u\.s\.|us|little rock|arkansas|california|texas|florida|new york|ohio|michigan|illinois|pennsylvania|dallas|chicago|los angeles|houston)\b/, 'United States'],
    [/\b(france|french)\b|法国/, 'France'],
    [/\b(mexico|méxico)\b|墨西哥/, 'Mexico'],
    [/阿联酋|海湾|中东|\b(uae|dubai)\b/, 'United Arab Emirates'],
    [/越南|\bvietnam\b/, 'Vietnam'],
    [/德国|\bgermany\b/, 'Germany'],
    [/波兰|\bpoland\b/, 'Poland'],
  ]
  return candidates
    .map(([pattern, country]) => ({ country, index: normalized.search(pattern) }))
    .filter(({ index }) => index >= 0)
    .sort((left, right) => left.index - right.index)
    .map(({ country }) => country)
}

function detectLocation(normalized: string): string | undefined {
  const knownLocations: Array<[RegExp, string]> = [
    [/\btoronto\b.*\bontario\b|\bontario\b.*\btoronto\b|\btoronto\b/, 'Toronto, Ontario'],
    [/\bvancouver\b/, 'Vancouver, British Columbia'],
    [/\bmontreal\b|\bmontréal\b/, 'Montreal, Quebec'],
    [/\blittle rock\b.*\barkansas\b|\blittle rock\b/, 'Little Rock, Arkansas'],
    [/\bdallas\b/, 'Dallas, Texas'],
    [/\blos angeles\b|\bla\b/, 'Los Angeles, California'],
    [/\bchicago\b/, 'Chicago, Illinois'],
    [/\bhouston\b/, 'Houston, Texas'],
    [/\bmiami\b/, 'Miami, Florida'],
    [/\bnew york\b/, 'New York, New York'],
  ]
  return knownLocations.find(([pattern]) => pattern.test(normalized))?.[1]
}

/**
 * 界面上「行业」那一栏用的推导：只做英文那一层，中文原样保留。
 *
 * 这一层的受众是人——他要认出自己刚才说了什么。英文查询里把 "looking for"、
 * "purchasing managers"、地名剥掉之后剩下的确实就是行业（"laundromats"），
 * 剥掉是帮忙；中文查询里再把「采购总监」剥掉，就变成了从用户的话里删字，
 * 而删掉的那部分没有在别处补回来，信息是净减少的。
 */
function inferDisplayProduct(query: string, location: string | undefined): string {
  let product = query
    .replace(/\b(need|needs|looking for|find|search for|only|with|who|that|are|is|located|under|over|less than|more than)\b/gi, ' ')
    .replace(/\b(owners?|founders?|presidents?|purchasing managers?|procurement managers?|sourcing managers?|buyers?|contacts?)\b/gi, ' ')
    .replace(/\b\d+\s*(employees?|people|staff)\b/gi, ' ')
    .replace(/\b(in|near|around|from)\b\s+[a-z\s,]+$/i, ' ')
    .trim()
  if (location) {
    for (const part of location.split(',').map((item) => item.trim()).filter(Boolean)) {
      product = product.replace(new RegExp(`\\b${escapeRegExp(part)}\\b`, 'gi'), ' ')
    }
  }
  product = product
    .replace(/\b(canada|ontario|united states|usa|us|arkansas|california|texas|florida|mexico|france|germany|poland)\b/gi, ' ')
    // 中文的「脚手架」也要去掉：动词开头、国名、意图从句、采购规模、连词。
    // 这些不是用户想找的东西，是他为了说清楚而搭的话。
    .replace(/德国|法国|波兰|德国和法国|德国和波兰/g, ' ')
    .replace(/^(?:帮我)?(?:找|寻找|搜索)\s*/u, ' ')
    .replace(/(?:目标是|希望联系|优先联系).*/u, ' ')
    .replace(/年采购(?:规模|额|金额|量)?\s*[\d,.]+\s*(?:万|亿)?\s*(?:欧元|美元|人民币|元)?(?:以上|以下|起)?/u, ' ')
    .replace(/(?:和|的)/gu, ' ')
    .replace(/[，,]\s*$/u, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return product || query.trim() || '目标客户'
}

/**
 * 发给供应商的检索条件用的推导：在上面那层之上，再把中文的国家、职位、
 * 采购规模、动词开头一并切掉，剩下的才是能当行业关键词用的东西。
 *
 * 和 inferDisplayProduct 分开是有意的：受众不同。这里多切一点是为了让
 * Apollo 拿到的关键词更干净，界面不该跟着这个口径走。
 */
function inferProduct(query: string, location: string | undefined): string {
  /*
    比展示口径多切一样：中文职位。
    职位不是「脚手架」——它是用户明确要找的人，所以界面上要原样留着；
    但它进不了行业关键词（Apollo 的关键词标签是给公司行业用的），
    它另有去处：intent.role → icp.role → 服务端翻译成 person_titles。
    这一条就是展示口径与检索口径唯一的差别。
  */
  const product = inferDisplayProduct(query, location)
    .replace(/采购负责人|采购经理|采购总监|采购主管|采购专员/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return product || query.trim() || '目标客户'
}

function inferRole(normalized: string): string {
  if (/\b(owner|owners|founder|founders|president|presidents)\b|老板|创始人/.test(normalized)) return 'Owner / Founder'
  if (/\b(procurement|purchasing|sourcing|buyer|buyers)\b|采购/.test(normalized)) return 'Purchasing / Procurement'
  if (/\boperations|operator|manager|managers\b|运营/.test(normalized)) return 'Operations Manager'
  return 'Decision maker'
}

function inferScale(normalized: string): string {
  const underEmployees = normalized.match(/\b(?:under|less than|<)\s*(\d+)\s*(?:employees?|people|staff)\b/)
  if (underEmployees?.[1]) return `under ${underEmployees[1]} employees`
  const overEmployees = normalized.match(/\b(?:over|more than|>)\s*(\d+)\s*(?:employees?|people|staff)\b/)
  if (overEmployees?.[1]) return `over ${overEmployees[1]} employees`
  const annualPurchase = inferAnnualPurchaseMin(normalized)
  if (annualPurchase) return `年采购规模 ≥ ${annualPurchase.amount.toLocaleString('en-US')} ${annualPurchase.currency}`
  return '按用户描述筛选'
}

function inferAnnualPurchaseMin(normalized: string): { amount: number; currency: 'EUR' | 'USD' | 'CNY' } | undefined {
  const match = normalized.match(/年采购(?:规模|额|金额|量)?\s*(?:达到|超过|高于|大于|不少于|不低于|≥|>)?\s*([\d,.]+)\s*(万|亿)?\s*(欧元|美元|人民币|元|eur|usd|cny)?/u)
  if (!match?.[1] || !match[3]) return undefined
  const raw = Number(match[1].replace(/,/g, ''))
  if (!Number.isFinite(raw) || raw <= 0) return undefined
  const multiplier = match[2] === '亿' ? 100_000_000 : match[2] === '万' ? 10_000 : 1
  const currency = match[3] === '美元' || match[3] === 'usd' ? 'USD' : match[3] === '人民币' || match[3] === '元' || match[3] === 'cny' ? 'CNY' : 'EUR'
  return { amount: raw * multiplier, currency }
}

function inferBuyerType(input: { product: string; role: string; scale: string; normalized: string }): string {
  if (input.role === 'Purchasing / Procurement' && input.scale.startsWith('年采购规模')) return input.role
  const rolePart = input.role === 'Owner / Founder' ? 'Owner-led' : input.role
  const scalePart = input.scale === '按用户描述筛选' ? '' : ` ${input.scale}`
  return `${rolePart} ${input.product}${scalePart}`.trim()
}

function inferQualifier(input: { role: string; scale: string; normalized: string }): string {
  if (input.role === 'Owner / Founder' && input.scale.includes('under')) return 'owner-led small business · local buyer search'
  if (input.normalized.includes('linkedin')) return '联系人优先 · LinkedIn 可复核'
  return 'real-data search · company and contact verification'
}

function formatIntentRegion(input: { countries: string[]; country?: string; location?: string }): string {
  const parts = [
    ...(input.countries.length > 0 ? input.countries : [input.country]),
    ...(input.location ? input.location.split(',').map((item) => item.trim()).reverse() : []),
  ].filter(Boolean)
  return Array.from(new Set(parts)).join(' · ') || '目标市场'
}

function uniqueIntentKeywords(values: readonly string[]): string[] {
  return Array.from(new Set(values.flatMap((value) => value.split(/[,，]/)).map((value) => value.trim()).filter(Boolean))).slice(0, 5)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/* ============================== 搜索源 ============================== */

export interface SearchSource {
  key: string
  label: string
}

export const SEARCH_SOURCES: readonly SearchSource[] = [
  { key: 'importyeti', label: '买家信号' },
  { key: 'google', label: '公开网页' },
  { key: 'apollo', label: '联系人' },
  { key: 'linkedin', label: 'LinkedIn' },
] as const

/** 搜索执行统计（进度卡计数终点） */
export const SEARCH_STATS = { found: 218, deduped: 37, remainSeconds: 92 } as const

/* ============================== 结果档案（匹配理由 / 切入点 / 详情抽屉） ============================== */

export interface ContactInfo {
  name: string
  title: string
  channel: 'email' | 'linkedin'
  value: string
  /** Live provider phone/mobile number, when one was returned. */
  phone?: string
  verified: boolean
}

export interface SignalItem {
  date: string
  text: string
}

export interface ResultProfile {
  /** Persisted Web legacy Lead id used for detail/contact refresh. */
  leadId?: string
  /** Company match only; null/undefined means the source did not provide a score. */
  companyMatchScore?: number | null
  discoveryTier?: 'qualified' | 'expanded'
  /** 员工数（caption 展示） */
  employees: string
  /** 匹配理由 ×3 */
  reasons: readonly [string, string, string]
  /** 推荐切入点 */
  entryPoint: string
  /** 欧洲点阵地图网格坐标（97×38 同源），非欧洲公司为 null */
  europeGrid: readonly [number, number] | null
  /** Drawer：公司画像 */
  website: string
  /** 公司社媒主页（LinkedIn / Facebook / Instagram 等，来自数据源补全） */
  socials?: Readonly<Partial<Record<'linkedin' | 'facebook' | 'twitter' | 'instagram' | 'youtube' | 'tiktok', string>>>
  /** ImportYeti 公司标识，用于按需拉取深度贸易情报（起运时效 / 现有供应商） */
  importYetiSlug?: string
  /** Tenant-scoped persisted customs snapshot; rendered before any paid refresh. */
  tradeSnapshot?: CompanyTradeSnapshotDto
  city: string
  revenue: string
  intro: string
  tags: readonly string[]
  contacts: readonly ContactInfo[]
  signals: readonly SignalItem[]
  valuePoint: string
  channelAdvice: string
}

export const RESULT_PROFILES: Record<string, ResultProfile> = {
  bayern: {
    employees: '850 人',
    reasons: ['IATF16949 体系内供应商寻源', '官网发布精冲件招标信息', '近 12 个月有中国采购记录（海关）'],
    entryPoint: '建议以『免机加工齿形精度』切入工程团队，抄送采购总监',
    europeGrid: [48, 9],
    website: 'bayern-sitz.de',
    city: '德国 · 斯图加特',
    revenue: '€126M',
    intro: '德系座椅系统制造商，为大众、宝马配套调角器与座椅骨架，欧洲 4 座工厂，正在推进中国供应商多元化。',
    tags: ['座椅系统', 'Tier1', '德系'],
    contacts: [
      { name: 'Stefan Wagner', title: 'Einkaufsleiter（采购总监）', channel: 'email', value: 's.wagner@bayern-sitz.de', verified: false },
      { name: 'Markus Braun', title: '工程总监', channel: 'linkedin', value: 'linkedin.com/in/mbraun-seat', verified: true },
    ],
    signals: [
      { date: '2025-01', text: '官网发布供应商寻源公告' },
      { date: '2024-11', text: '海关记录：自宁波进口冲压件 3 票' },
      { date: '2024-09', text: '招聘「采购工程师（冲压方向）」' },
      { date: '2024-06', text: '扩建捷克工厂新闻' },
    ],
    valuePoint: '免机加工齿形精度 + 48h 快速打样',
    channelAdvice: 'Email 首选 · 德语',
  },
  rheinland: {
    employees: '420 人',
    reasons: ['精冲模具用户，外协需求明确', '官网展示模具产线扩建计划', '近 12 个月自中国进口模具配件 2 票'],
    entryPoint: '建议以『48 小时快速打样 + 模具寿命数据』切入技术总监',
    europeGrid: [47, 7],
    website: 'rheinland-werkzeugbau.de',
    city: '德国 · 杜塞尔多夫',
    revenue: '€58M',
    intro: '鲁尔区模具与冲压件制造商，精冲模具自用比例高，模具维护与外协采购需求稳定增长。',
    tags: ['模具用户', '精冲工艺', '德系'],
    contacts: [
      { name: 'Jonas Weber', title: '技术总监', channel: 'email', value: 'j.weber@rheinland-wb.de', verified: false },
      { name: 'Petra Hoffmann', title: '采购经理', channel: 'linkedin', value: 'linkedin.com/in/phoffmann-rw', verified: true },
    ],
    signals: [
      { date: '2024-12', text: '官网发布模具产线扩建计划' },
      { date: '2024-10', text: '海关记录：自中国进口模具配件 2 票' },
      { date: '2024-08', text: '参加斯图加特模具展并关注精冲议题' },
      { date: '2024-05', text: '招聘「模具维护工程师」' },
    ],
    valuePoint: '48h 快速打样 + 模具寿命 1,200 万次',
    channelAdvice: 'Email 首选 · 德语',
  },
  meridian: {
    employees: '2,300 人',
    reasons: ['Tier1 内饰供应商，锁扣件寻源', 'IATF16949 供应商准入要求匹配', '近 6 个月有亚洲采购记录'],
    entryPoint: '建议以『锁扣组件零缺陷交付记录』切入高级采购',
    europeGrid: null,
    website: 'meridian-interiors.com',
    city: '美国 · 底特律',
    revenue: '$410M',
    intro: '北美 Tier1 内饰供应商，覆盖座椅总成与安全带组件，墨西哥/美国 6 座工厂，推动亚洲供应商准入。',
    tags: ['Tier1', '内饰系统', '北美'],
    contacts: [
      { name: 'Karen Doyle', title: '高级采购', channel: 'email', value: 'k.doyle@meridian-int.com', verified: true },
      { name: 'Robert Chen', title: '供应商质量工程师', channel: 'linkedin', value: 'linkedin.com/in/rchen-sqe', verified: true },
    ],
    signals: [
      { date: '2025-01', text: '发布安全带组件 RFQ（年量 240 万件）' },
      { date: '2024-11', text: '海关记录：自亚洲进口冲压件 6 票' },
      { date: '2024-09', text: '供应商日：明确中国直采比例提升至 25%' },
      { date: '2024-07', text: '获得北美主机厂新平台定点' },
    ],
    valuePoint: '零缺陷交付 + IATF16949 直供资质',
    channelAdvice: 'Email 首选 · 英语',
  },
  aurora: {
    employees: '640 人',
    reasons: ['终端品牌方，家居五金精冲件需求', '供应链总监近期关注中国供应商', '海关记录：自中国进口金属构件 5 票'],
    entryPoint: '建议以『精冲件表面光洁度免后处理』切入供应链总监',
    europeGrid: null,
    website: 'auroracasa.com.br',
    city: '巴西 · 圣保罗',
    revenue: 'R$320M',
    intro: '巴西中高端家居品牌，功能五金件年采购量增长 31%，正在建立中国直采渠道以替代本地高价供应。',
    tags: ['终端品牌方', '家居五金', '拉美'],
    contacts: [
      { name: 'Marina Costa', title: '供应链总监', channel: 'email', value: 'marina.costa@auroracasa.com.br', verified: true },
      { name: 'Paulo Mendes', title: '采购分析师', channel: 'linkedin', value: 'linkedin.com/in/pmendes-sc', verified: false },
    ],
    signals: [
      { date: '2024-12', text: '海关记录：自中国进口金属构件 5 票' },
      { date: '2024-10', text: '发布功能五金件年度招标' },
      { date: '2024-08', text: '供应链总监 LinkedIn 关注 3 家中国冲压企业' },
      { date: '2024-06', text: '新开 2 家旗舰店，五金件需求放量' },
    ],
    valuePoint: '表面光洁度免后处理 + 综合成本降低 22%',
    channelAdvice: 'Email 首选 · 葡语/英语',
  },
  norteno: {
    employees: '180 人',
    reasons: ['墨西哥经销商，覆盖北美售后渠道', '有中国采购记录（海关 2024）', '总经理直连，决策链短'],
    entryPoint: '建议以『成本降低 22% 的中国方案』切入总经理',
    europeGrid: null,
    website: 'gruponorteno.mx',
    city: '墨西哥 · 蒙特雷',
    revenue: '$24M',
    intro: '蒙特雷汽配经销商，服务北美售后与本地主机厂二级配套，近年扩大中国直采比例。',
    tags: ['经销商', '售后市场', '墨西哥'],
    contacts: [
      { name: 'Diego Fernández', title: '总经理', channel: 'email', value: 'diego@gruponorteno.mx', verified: false },
      { name: 'Lucía Ramírez', title: '采购主管', channel: 'linkedin', value: 'linkedin.com/in/lramirez-gn', verified: true },
    ],
    signals: [
      { date: '2024-12', text: '海关记录：自中国进口冲压件 4 票' },
      { date: '2024-10', text: '参加上海法兰克福汽配展' },
      { date: '2024-08', text: '官网新增「中国直采」品类页' },
      { date: '2024-05', text: '蒙特雷新仓投入使用' },
    ],
    valuePoint: '成本降低 22% + 稳定交期',
    channelAdvice: 'WhatsApp 首选 · 西语',
  },
  polauto: {
    employees: '95 人',
    reasons: ['波兰汽配分销网络覆盖中东欧', '官网列有精冲件品类', 'LinkedIn 显示新设采购岗'],
    entryPoint: '建议以『IATF16949 直供资质 + 稳定交期』切入采购经理',
    europeGrid: [50, 8],
    website: 'polauto.pl',
    city: '波兰 · 波兹南',
    revenue: '€18M',
    intro: '波兹南汽配分销商，覆盖波兰、捷克、斯洛伐克售后网络，SKU 超 12,000，积极引入中国直供品牌。',
    tags: ['经销商', '中东欧', '售后'],
    contacts: [
      { name: 'Anna Kowalska', title: '采购经理', channel: 'email', value: 'a.kowalska@polauto.pl', verified: false },
      { name: 'Tomasz Nowak', title: '品类经理', channel: 'linkedin', value: 'linkedin.com/in/tnowak-pa', verified: true },
    ],
    signals: [
      { date: '2025-01', text: 'LinkedIn 发布采购岗招聘（冲压件品类）' },
      { date: '2024-11', text: '官网新增精冲件品类页' },
      { date: '2024-09', text: '参加法兰克福汽配展中国馆' },
      { date: '2024-06', text: '捷克分仓扩容 40%' },
    ],
    valuePoint: 'IATF16949 直供资质 + 全型号覆盖',
    channelAdvice: 'Email 首选 · 波兰语/英语',
  },
  gulf: {
    employees: '60 人',
    reasons: ['海湾市场汽配贸易枢纽', '转口贸易覆盖 GCC 六国', '创始人近期考察中国供应链'],
    entryPoint: '建议以『中国直供 + 迪拜仓前置』切入创始人',
    europeGrid: null,
    website: 'gulfcrescent.ae',
    city: '阿联酋 · 迪拜',
    revenue: '$15M',
    intro: '迪拜汽配贸易商，杰贝阿里自贸区设仓，转口覆盖沙特、阿曼、卡塔尔等海湾市场。',
    tags: ['贸易商', '海湾市场', '转口'],
    contacts: [
      { name: 'Omar Al-Rashid', title: '创始人', channel: 'email', value: 'omar@gulfcrescent.ae', verified: false },
      { name: 'Fatima Hassan', title: '运营经理', channel: 'linkedin', value: 'linkedin.com/in/fhassan-gc', verified: false },
    ],
    signals: [
      { date: '2024-12', text: '创始人到访广交会汽配馆' },
      { date: '2024-10', text: '海关记录：自中国进口汽配 3 票' },
      { date: '2024-08', text: '杰贝阿里新仓签约' },
      { date: '2024-05', text: '官网开通中文询价入口' },
    ],
    valuePoint: '中国直供 + 稳定交期 21 天',
    channelAdvice: 'WhatsApp 首选 · 英语/阿语',
  },
  mekong: {
    employees: '350 人',
    reasons: ['越南本土制造商，模具外协需求', '冲压产线扩建，设备到位', '工程主管有中国供应商合作经历'],
    entryPoint: '建议以『模具寿命数据 + 联合评审』切入工程主管',
    europeGrid: null,
    website: 'mekongprecision.vn',
    city: '越南 · 胡志明市',
    revenue: '$21M',
    intro: '胡志明市精密冲压制造商，服务日系车企二级配套，模具自制率不足 40%，外协需求明确。',
    tags: ['制造商', '模具外协', '越南'],
    contacts: [
      { name: 'Nguyen Van Thanh', title: '工程主管', channel: 'email', value: 'thanh.nguyen@mekongprecision.vn', verified: false },
      { name: 'Tran Thi Mai', title: '采购专员', channel: 'linkedin', value: 'linkedin.com/in/ttmai-mp', verified: true },
    ],
    signals: [
      { date: '2024-12', text: '冲压产线二期设备到位' },
      { date: '2024-10', text: '海关记录：自中国进口模具 2 票' },
      { date: '2024-08', text: '招聘「模具设计工程师」' },
      { date: '2024-06', text: '获得日系车企二级供应商资质' },
    ],
    valuePoint: '模具寿命 1,200 万次 + 48h 快速打样',
    channelAdvice: 'Email 首选 · 英语/越南语',
  },
}

/** 快捷模板（search.md Section 1，点击填入输入框） */
export const QUERY_TEMPLATES = [
  '墨西哥汽配经销商，有中国采购记录',
  '美国 Tier1 内饰采购总监',
  '阿联酋汽配贸易商，覆盖海湾市场',
  '越南本土制造商，模具外协需求',
] as const

/** 默认预填查询（search.md Section 1） */
export const DEFAULT_QUERY = '帮我找德国和波兰的座椅系统制造商，目标是采购负责人，年采购规模 500 万欧元以上'
