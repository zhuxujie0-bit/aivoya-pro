import type { Customer } from '@/data/mock'
import type { DemoBuyerSearchRun, BuyerEnrichmentPackage } from '@/lib/buyer-intelligence'
import { redactProviderNames } from '@/lib/user-facing-provider-labels'
import type { ResultProfile, SearchStrategy } from './data'

export interface BuyerDossierMetric {
  label: string
  value: string
  note: string
}

export interface BuyerDossierQuery {
  label: string
  query: string
  purpose: string
}

export interface BuyerDossierQueryGroup {
  key: string
  label: string
  queries: BuyerDossierQuery[]
}

export interface BuyerDossierViewModel {
  buyerId: string
  buyerName: string
  sourceBadge: string
  opportunityScore: number
  confidenceLabel: string
  freshnessLabel: string
  tradeMetrics: BuyerDossierMetric[]
  evidence: string[]
  apolloFilters: {
    titles: string[]
    departments: string[]
    seniorities: string[]
    maxContacts: number
  }
  googleGroups: BuyerDossierQueryGroup[]
  linkedin: {
    geography: string
    titleQuery: string
    functions: string[]
    seniority: string[]
    keywords: string[]
  }
  outreachAngle: string
  outreachDrafts?: {
    email: string
    linkedin: string
    whatsapp: string
  }
  exportMarkdown: string
}

export type BuyerWorkflowStepKey = 'search' | 'dossier' | 'lead_pool' | 'campaign_draft'
export type BuyerWorkflowStepStatus = 'completed' | 'next' | 'pending'

export interface BuyerWorkflowStepViewModel {
  key: BuyerWorkflowStepKey
  title: string
  description: string
  status: BuyerWorkflowStepStatus
  actionLabel: string
  meta: string
}

export function buyerRunToWorkflowSteps(input: {
  run: DemoBuyerSearchRun
  savedBuyerIds?: ReadonlySet<string>
  campaignDraftBuyerIds?: ReadonlySet<string>
}): BuyerWorkflowStepViewModel[] {
  const buyerIds = new Set(input.run.results.map((buyer) => buyer.id ?? buyer.name))
  const savedCount = countMatchingIds(buyerIds, input.savedBuyerIds)
  const draftCount = countMatchingIds(buyerIds, input.campaignDraftBuyerIds)

  return [
    {
      key: 'search',
      title: '已完成买家搜索',
      description: '买家情报已转成可解释买家名单。',
      status: 'completed',
      actionLabel: '查看结果',
      meta: `${input.run.results.length} 家候选买家`,
    },
    {
      key: 'dossier',
      title: '查看买家情报',
      description: '打开右侧情报包，核对进口记录、推荐理由和联系人条件。',
      status: savedCount > 0 || draftCount > 0 ? 'completed' : 'next',
      actionLabel: '打开情报包',
      meta: `${input.run.results.length} 份情报包`,
    },
    {
      key: 'lead_pool',
      title: '加入线索池',
      description: '把认可的买家保存到线索池，后续可继续验证联系人。',
      status: savedCount > 0 || draftCount > 0 ? 'completed' : 'pending',
      actionLabel: '保存买家',
      meta: savedCount > 0 ? `${savedCount} 家已入池` : '等待选择',
    },
    {
      key: 'campaign_draft',
      title: '生成活动草稿',
      description: '把证据、推荐角色和触达角度带入多渠道活动审核队列。',
      status: draftCount > 0 ? 'completed' : savedCount > 0 ? 'next' : 'pending',
      actionLabel: draftCount > 0 ? '去活动页审核' : '生成草稿',
      meta: draftCount > 0 ? `${draftCount} 个草稿` : '待创建',
    },
  ]
}

export function buyerRunToSearchStrategy(run: DemoBuyerSearchRun): SearchStrategy {
  return {
    industry: run.interpretedProduct,
    role: getPrimaryTitles(run),
    scale: '按进口活跃度筛选',
    region: formatRegion(run),
    keywordsDe: [],
    keywordsEn: [
      run.strategy.input.productKeyword,
      ...run.strategy.input.synonyms,
    ],
    qualifier: '买家信号演示 · 优先中国采购记录 · 排除物流中间商',
    resultIds: run.results.map((buyer) => buyer.id ?? buyer.name),
  }
}

export function buyerRunToCustomers(run: DemoBuyerSearchRun): Customer[] {
  return run.results.map((buyer) => {
    const enrichment = run.enrichment[buyer.id ?? buyer.name]
    return {
      id: buyer.id ?? buyer.name,
      company: buyer.name,
      country: '美国',
      countryIso: 'US',
      role: buyerTypeLabel(buyer.buyerType),
      contact: {
        name: '待联系人补全',
        title: enrichment?.apollo.contactFilters.titles[0] ?? '采购负责人',
      },
      verification: ['pending', 'pending', 'pass'],
      scores: {
        credibility: buyer.opportunityScore,
        maturity: Math.round(buyer.confidence * 100),
        priority: buyer.opportunityScore,
      },
      stage: '新发现',
    }
  })
}

export function buyerRunToResultProfiles(run: DemoBuyerSearchRun): Record<string, ResultProfile> {
  return Object.fromEntries(run.results.map((buyer) => {
    const enrichment = run.enrichment[buyer.id ?? buyer.name]
    const reasons = toReasonTuple(buyer.reasons)
    return [
      buyer.id ?? buyer.name,
      {
        employees: inferEmployees(buyer.shipmentFrequency.shipmentCount),
        reasons,
        entryPoint: enrichment?.outreachAngle ?? reasons[0],
        europeGrid: null,
        website: buyer.domain ?? '待公开网页核验',
        importYetiSlug: resolveDemoImportYetiSlug(buyer),
        city: [buyer.location.state, buyer.location.city].filter(Boolean).join(' · '),
        revenue: '待企业资料/官网确认',
        intro: `${buyer.name} 是 ${formatLocation(buyer)} 的${buyerTypeLabel(buyer.buyerType)}。演示买家信号显示其近期采购与 ${buyer.productMatch.matchedKeywords[0] ?? '目标产品'} 相关。`,
        tags: [
          buyerTypeLabel(buyer.buyerType),
          buyer.topProducts[0] ?? '产品匹配',
          buyer.sourceMode === 'mock' ? '演示数据' : '实时数据',
        ],
        contacts: buildContacts(enrichment),
        signals: [
          {
            date: shortDate(buyer.latestShipment?.observedAt),
            text: `最近匹配进口：${buyer.latestShipment?.productDescription ?? buyer.topProducts[0] ?? '目标品类'}`,
          },
          {
            date: '近 12 月',
            text: `匹配进口 ${buyer.shipmentFrequency.shipmentCount} 次，中国来源 ${buyer.chinaSourcing.shipmentCount ?? 0} 次`,
          },
          {
            date: '已生成',
            text: '公开网页/采购页核验查询包',
          },
          {
            date: '已生成',
            text: '联系人与 LinkedIn 决策人搜索条件',
          },
        ],
        valuePoint: reasons[0],
        channelAdvice: '先补全采购负责人，再用 Email + LinkedIn 双触达',
      } satisfies ResultProfile,
    ]
  }))
}

export function buyerRunToDossiers(run: DemoBuyerSearchRun): Record<string, BuyerDossierViewModel> {
  return Object.fromEntries(run.results.map((buyer) => {
    const enrichment = run.enrichment[buyer.id ?? buyer.name]
    const dossier: BuyerDossierViewModel = {
      buyerId: buyer.id ?? buyer.name,
      buyerName: buyer.name,
      sourceBadge: buyer.sourceMode === 'mock' ? '演示买家情报' : '实时买家情报',
      opportunityScore: buyer.opportunityScore,
      confidenceLabel: confidenceLabel(buyer.confidence),
      freshnessLabel: buyer.freshness.latestObservedAt ? `最近记录 ${shortDate(buyer.freshness.latestObservedAt)}` : '数据时间待确认',
      tradeMetrics: [
        {
          label: '近 12 月进口',
          value: `${buyer.shipmentFrequency.shipmentCount} 次`,
          note: buyer.shipmentTrend === 'increasing' ? '进口频率上升' : buyer.shipmentTrend === 'declining' ? '进口频率下降' : '进口频率稳定',
        },
        {
          label: '中国来源',
          value: `${buyer.chinaSourcing.shipmentCount ?? 0} 次`,
          note: buyer.chinaSourcing.status === 'confirmed' ? '已看到中国来源记录' : '中国来源待核验',
        },
        {
          label: '供应商数',
          value: `${buyer.supplierCount} 家`,
          note: buyer.supplierCount <= 3 ? '供应商较集中' : '供应商较分散',
        },
        {
          label: '供应商集中度',
          value: `${Math.round(buyer.supplierConcentration * 100)}%`,
          note: '最高供应商占比',
        },
      ],
      evidence: buyer.evidence.map((claim) => redactProviderNames(`${claim.assessment === 'confirmed' ? '确认' : '推断'}：${claim.claim}`)),
      apolloFilters: {
        titles: enrichment.apollo.contactFilters.titles,
        departments: enrichment.apollo.contactFilters.departments,
        seniorities: enrichment.apollo.contactFilters.seniorities,
        maxContacts: enrichment.apollo.contactFilters.maxContacts,
      },
      googleGroups: googleGroups(enrichment),
      linkedin: {
        geography: enrichment.linkedin.geography,
        titleQuery: enrichment.linkedin.titleQuery,
        functions: enrichment.linkedin.functions,
        seniority: enrichment.linkedin.seniority,
        keywords: enrichment.linkedin.keywords,
      },
      outreachAngle: enrichment.outreachAngle,
      exportMarkdown: '',
    }
    dossier.exportMarkdown = formatDossierMarkdown(dossier)
    return [dossier.buyerId, dossier]
  }))
}

function countMatchingIds(allBuyerIds: ReadonlySet<string>, ids: ReadonlySet<string> | undefined): number {
  if (!ids) return 0
  let count = 0
  ids.forEach((id) => {
    if (allBuyerIds.has(id)) count += 1
  })
  return count
}

function getPrimaryTitles(run: DemoBuyerSearchRun): string {
  const first = run.results[0]
  const enrichment = first ? run.enrichment[first.id ?? first.name] : null
  return enrichment?.apollo.contactFilters.titles.slice(0, 3).join(' / ') ?? '采购负责人 / 供应链负责人'
}

function buildContacts(enrichment: BuyerEnrichmentPackage | undefined): ResultProfile['contacts'] {
  const apolloTitle = enrichment?.apollo.contactFilters.titles[0] ?? 'Procurement Manager'
  return [
    {
      name: '联系人待匹配',
      title: `${apolloTitle} · 手动/接入后执行`,
      channel: 'email',
      value: '未生成邮箱',
      verified: false,
    },
    {
      name: 'LinkedIn 搜索包',
      title: 'LinkedIn 条件已生成',
      channel: 'linkedin',
      value: enrichment?.linkedin.titleQuery ?? 'manual search package',
      verified: false,
    },
  ]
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

function formatRegion(run: DemoBuyerSearchRun): string {
  return [run.targetRegion.country, run.targetRegion.state, run.targetRegion.city].filter(Boolean).join(' · ')
}

function formatLocation(buyer: DemoBuyerSearchRun['results'][number]): string {
  return [buyer.location.city, buyer.location.state, buyer.location.country].filter(Boolean).join('，')
}

function inferEmployees(shipmentCount: number): string {
  if (shipmentCount >= 18) return '80-250 人'
  if (shipmentCount >= 10) return '30-150 人'
  return '20-80 人'
}

function shortDate(value: string | undefined): string {
  if (!value) return '未知'
  return value.slice(0, 10)
}

/**
 * Derive an ImportYeti company slug for a demo buyer, mirroring the real path
 * (search-leads-api.ts `resolveImportYetiSlug` / `normalizeImportYetiSlug`).
 * The demo source has no real slug (its `externalIds.importyeti` is a placeholder),
 * so we slugify the domain or company name into ImportYeti's `^[a-z0-9][a-z0-9-]*$`
 * shape. Without this the CompanyDrawer can never load the supply-chain section.
 */
function resolveDemoImportYetiSlug(buyer: DemoBuyerSearchRun['results'][number]): string | undefined {
  // The demo `externalIds.importyeti` is a synthetic placeholder (`demo-importyeti-…`)
  // that resolves to nothing upstream, so ignore it and slugify the domain/name into
  // ImportYeti's real slug shape (e.g. "exxpress-tire-delivery").
  const external = buyer.externalIds?.importyeti
  const realExternal = external && !external.startsWith('demo-') ? external : undefined
  const fromDomain = buyer.domain ? buyer.domain.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/.]/)[0] : ''
  return toImportYetiSlug(realExternal) ?? toImportYetiSlug(fromDomain) ?? toImportYetiSlug(buyer.name)
}

function toImportYetiSlug(value: string | undefined): string | undefined {
  const slug = (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return /^[a-z0-9][a-z0-9-]*$/.test(slug) && /[a-z]/.test(slug) ? slug : undefined
}

function toReasonTuple(reasons: readonly string[]): ResultProfile['reasons'] {
  const cleanReasons = reasons.map(redactProviderNames)
  return [
    cleanReasons[0] ?? '产品进口记录与目标品类匹配',
    cleanReasons[1] ?? '近期仍有采购活动',
    cleanReasons[2] ?? '可继续查找采购负责人',
  ]
}

function confidenceLabel(confidence: number): string {
  if (confidence >= 0.8) return '高可信'
  if (confidence >= 0.6) return '中可信'
  return '待核验'
}

function googleGroups(enrichment: BuyerEnrichmentPackage): BuyerDossierQueryGroup[] {
  const labels: Record<string, string> = {
    identity: '身份核验',
    product: '产品匹配',
    procurement: '采购入口',
    timing_signals: '近期信号',
    contact_discovery: '联系人发现',
  }
  return Object.entries(enrichment.google.groups).map(([key, queries]) => ({
    key,
    label: labels[key] ?? key,
    queries: queries.map((query) => ({
      label: query.label,
      query: query.query,
      purpose: query.purpose,
    })),
  }))
}

function formatDossierMarkdown(dossier: BuyerDossierViewModel): string {
  const metrics = dossier.tradeMetrics.map((metric) => `- ${metric.label}: ${metric.value} (${metric.note})`).join('\n')
  const evidence = dossier.evidence.map((item) => `- ${item}`).join('\n')
  const google = dossier.googleGroups
    .map((group) => `### ${group.label}\n${group.queries.map((query) => `- ${query.query}`).join('\n')}`)
    .join('\n')
  return [
    `# ${dossier.buyerName}`,
    '',
    `Source: ${dossier.sourceBadge}`,
    `Opportunity score: ${dossier.opportunityScore}`,
    `Confidence: ${dossier.confidenceLabel}`,
    `Freshness: ${dossier.freshnessLabel}`,
    '',
    '## Trade Evidence',
    metrics,
    '',
    '## Evidence Notes',
    evidence,
    '',
    '## 联系人筛选',
    `Titles: ${dossier.apolloFilters.titles.join(', ')}`,
    `Departments: ${dossier.apolloFilters.departments.join(', ')}`,
    `Seniority: ${dossier.apolloFilters.seniorities.join(', ')}`,
    '',
    '## 公开网页核验',
    google,
    '',
    '## LinkedIn 检索',
    `Geography: ${dossier.linkedin.geography}`,
    `Title query: ${dossier.linkedin.titleQuery}`,
    `Keywords: ${dossier.linkedin.keywords.join(', ')}`,
    '',
    '## Outreach Angle',
    dossier.outreachAngle,
  ].join('\n')
}
