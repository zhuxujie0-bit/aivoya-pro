import { setTask3DossierEvidenceCopy, setTask3ProfileCopy, type ProfileText } from './task3-profile-presentation'
import type { Task3LeadInput } from "@/lib/search-leads/client"
import type { Customer } from "@/data/mock"
import { publicProviderLabels, redactProviderNameList, redactProviderNames } from "@/lib/user-facing-provider-labels"
import type { ResultProfile, SearchStrategy } from "./data"
import type { BuyerDossierQueryGroup, BuyerDossierViewModel } from "./buyer-workflow-adapter"

export interface Task3DisplayResult {
  id: string
  leadId: string
  company: string
  importYetiSlug: string
  website: string
  domain: string
  socialLinks: Partial<Record<'linkedin' | 'facebook' | 'twitter' | 'instagram' | 'youtube' | 'tiktok', string>>
  employees: number
  revenue: string
  industry: string
  foundedYear: number
  tradeStats: {
    shipments?: number
    matchedShipments?: number
    teu?: number
    products?: string[]
    hsCodes?: string[]
    originPorts?: string[]
    entryPorts?: string[]
  }
  tradeCapturedAt?: string
  contact: string
  title: string
  email: string
  emailVerificationStatus: string
  linkedinUrl: string
  phone: string
  country: string
  city: string
  state: string
  location: string
  credibility: number
  maturity: number
  priority: number
  /** Company match score only; null means the provider did not return a score. */
  companyMatchScore?: number | null
  reasons: string[]
  fitSummary: string
  companyOverview: string
  buyingLikelihood: string
  whyMatches: string[]
  evidenceSummary: string[]
  whoToContact: string
  outreachAngle: string
  drafts: {
    email: string
    linkedin: string
    whatsapp: string
  }
  dataSources: string[]
}

// Records the actual location-fallback branch before it becomes a display string.
const LOCAL_LOCATION = new WeakSet<Task3DisplayResult>()
const LOCAL_CONTACT_TITLE = new WeakSet<Task3DisplayResult>()

/** Derive an ImportYeti-shaped slug (e.g. "exxpress-tire-delivery") from a domain or company
 * name when the API doesn't supply one, so the trade-detail drawer still has something to fetch. */
function deriveImportYetiSlug(value: string): string {
  const base = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\.[a-z.]+$/, "")
  const slug = base.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
  return /^[a-z0-9][a-z0-9-]*$/.test(slug) && /[a-z]/.test(slug) ? slug : ""
}

export function task3SearchResultToDisplayResult(value: unknown): Task3DisplayResult {
  const row = recordValue(value)
  const company = recordValue(row.company)
  const contact = recordValue(row.contact)
  const lead = recordValue(row.lead)
  const scores = recordValue(row.scores)
  const intelligence = recordValue(row.intelligence)
  const drafts = recordValue(intelligence.drafts)
  const companyName = stringValue(company.name) || "未命名公司"
  const country = stringValue(company.country)
  const city = stringValue(company.city)
  const state = stringValue(company.state)

  const result: Task3DisplayResult = {
    id: stringValue(row.id) || `task3-${companyName}`,
    leadId: stringValue(lead.id) || stringValue(row.id),
    company: companyName,
    importYetiSlug:
      stringValue(company.importYetiSlug) ||
      deriveImportYetiSlug(stringValue(company.domain) || stringValue(company.website)) ||
      deriveImportYetiSlug(companyName),
    website: stringValue(company.website),
    domain: stringValue(company.domain),
    socialLinks: socialLinksValue(company.socialLinks),
    employees: numberValue(company.employees),
    revenue: stringValue(company.revenue),
    industry: stringValue(company.industry) || stringValue(company.category),
    foundedYear: numberValue(company.foundedYear),
    tradeStats: tradeStatsValue(company.tradeStats),
    tradeCapturedAt: stringValue(company.tradeCapturedAt),
    // 知道具体是谁就写人名，只有公司邮箱就写邮箱地址——不写「待补全联系人」。
    // 注意与 hasKnownContact 的分工：这里给的是「展示用的标识」，而那个函数问的是
    // 「是否知道具体对接人」，只有邮箱时它仍应为 false，两者不能用同一个值判断。
    contact: stringValue(contact.fullName) || stringValue(contact.email) || "",
    title: stringValue(contact.title) || "采购 / 负责人",
    email: stringValue(contact.email),
    emailVerificationStatus: stringValue(contact.verificationStatus),
    linkedinUrl: stringValue(contact.linkedinUrl),
    phone: stringValue(contact.phone) || stringValue(company.phone),
    country,
    city,
    state,
    location: [city, state, country].filter(Boolean).join(", ") || "位置待确认",
    credibility: numberValue(scores.credibility),
    maturity: numberValue(scores.maturity),
    priority: numberValue(scores.priority),
    companyMatchScore: scoreValue(scores.priority ?? scores.credibility),
    reasons: redactProviderNameList(arrayOfStrings(scores.reasons)),
    fitSummary: ensureChineseText(
      redactProviderNames(stringValue(intelligence.fitSummary)),
      `${companyName} 已通过真实数据闭环匹配到当前客户搜索，建议继续核验公司官网、采购角色和触达渠道。`,
    ),
    companyOverview: redactProviderNames(stringValue(intelligence.companyOverview)),
    buyingLikelihood: stringValue(intelligence.buyingLikelihood),
    whyMatches: arrayOfStrings(intelligence.whyMatches).map((item) =>
      ensureChineseText(redactProviderNames(item), `${companyName} 与当前搜索条件存在业务匹配。`),
    ),
    evidenceSummary: arrayOfStrings(intelligence.evidenceSummary).map((item) =>
      localizeEvidenceSummary(redactProviderNames(item), companyName),
    ),
    whoToContact: stringValue(intelligence.whoToContact),
    outreachAngle: ensureChineseText(
      redactProviderNames(stringValue(intelligence.outreachAngle)),
      `建议用产品目录、样品、MOQ、交期和稳定供货能力切入 ${companyName} 的采购负责人。`,
    ),
    drafts: {
      email: ensureChineseText(redactProviderNames(stringValue(drafts.email)), chineseEmailDraft(companyName, stringValue(contact.fullName))),
      linkedin: ensureChineseText(redactProviderNames(stringValue(drafts.linkedin)), chineseLinkedInDraft(companyName, stringValue(contact.fullName))),
      whatsapp: ensureChineseText(redactProviderNames(stringValue(drafts.whatsapp)), chineseWhatsAppDraft(companyName, stringValue(contact.fullName))),
    },
    dataSources: arrayOfStrings(intelligence.dataSources),
  }
  if (![city, state, country].some(Boolean)) LOCAL_LOCATION.add(result)
  if (!stringValue(contact.title)) LOCAL_CONTACT_TITLE.add(result)
  return result
}

export function task3DisplayResultToLeadInput(row: Task3DisplayResult): Task3LeadInput {
  return {
    company: row.company,
    website: row.website || row.domain,
    importYetiSlug: row.importYetiSlug,
    contact: row.contact,
    email: row.email,
    title: row.title,
    country: row.country,
    city: row.city,
    state: row.state,
    source: "task3-search",
  }
}

export function task3DisplayResultsToCustomers(
  rows: readonly Task3DisplayResult[],
  fallbackCountry?: string,
): Customer[] {
  const fallbackIso = fallbackCountry ? countryIso(fallbackCountry) : ""
  return rows.map((row) => {
    const iso = inferCustomerIso(row, fallbackIso)
    return {
    id: row.id,
    company: row.company,
    country: labelForInferredIso(iso, row.country),
    countryIso: iso,
    role: row.title || "采购联系人",
    contact: {
      name: row.contact,
      title: row.whoToContact || row.title,
    },
    verification: [
      row.phone ? "pass" : "pending",
      row.email ? "pass" : "pending",
      row.dataSources.includes("importyeti") ? "pass" : "pending",
    ],
    scores: {
      credibility: row.priority || row.credibility,
      maturity: buyingLikelihoodScore(row.buyingLikelihood, row.maturity),
      priority: row.priority || row.credibility,
    },
    stage: "新发现",
    }
  })
}

const PROFILE_SOURCE_KEYS = new Map<string, string>([
  ['importyeti', 'search.sourceBuyerSignals'],
  ['outscraper', 'search.providerCompanyVerification'],
  ['apollo', 'search.sourceContactEnrichment'],
  ['zerobounce', 'search.providerEmailVerification'],
  ['openai', 'search.providerAiAnalysis'],
  ['google', 'search.sourcePublicVerification'],
  ['linkedin', 'search.providerLinkedInSearch'],
  ['mock', 'search.providerDemoData'],
  ['manual', 'search.providerManualMode'],
])

function employeeSizeKey(count: number): string {
  if (count === 1) return 'search.profileOneEmployee'
  if (count < 10) return 'search.profileEmployeesMicro'
  if (count < 50) return 'search.profileEmployeesSmall'
  if (count < 200) return 'search.profileEmployeesMedium'
  if (count < 1000) return 'search.profileEmployeesLarge'
  return 'search.profileEmployeesGroup'
}

export function task3DisplayResultsToProfiles(rows: readonly Task3DisplayResult[]): Record<string, ResultProfile> {
  return Object.fromEntries(rows.map((row) => {
    const reasons = toReasonTuple(buildCardReasons(row))
    const reasonsCopy: readonly ProfileText[] = [
      { key: 'search.profileCompanyMatch', localVars: { reason: cleanCardSentence(row.fitSummary)
        ? { original: cleanCardSentence(row.fitSummary) }
        : { key: 'search.profileCompanyMatchesTarget', vars: { company: row.company } } } },
      hasKnownContact(row)
        ? { key: 'search.profileContactReason', vars: { contact: row.contact }, localVars: { title: LOCAL_CONTACT_TITLE.has(row)
          ? { key: 'search.procurementOwnerFallback' }
          : row.title
          ? { original: row.title }
          : { key: 'search.profileProcurementRole' } } }
        : { key: 'search.profileContactReasonPending' },
      { key: 'search.profileNextStep', localVars: { action: cleanCardSentence(row.outreachAngle)
        ? { original: cleanCardSentence(row.outreachAngle) }
        : { key: 'search.profileFindProcurementLead' } } },
    ]
    const website = row.domain || row.website || "官网待确认"
    const publicSources = publicProviderLabels(row.dataSources)
    const pending = "待企业资料 / 官网确认"
    const profile: ResultProfile = {
      employees: formatEmployeesZh(row.employees) || pending,
      reasons,
      entryPoint: row.outreachAngle || row.fitSummary || reasons[0],
      europeGrid: null,
      website,
      companyMatchScore: row.companyMatchScore,
      socials: Object.keys(row.socialLinks).length > 0 ? row.socialLinks : undefined,
      importYetiSlug: row.importYetiSlug || undefined,
      tradeSnapshot: hasTradeStats(row.tradeStats)
        ? { ...row.tradeStats, capturedAt: row.tradeCapturedAt || undefined }
        : undefined,
      city: row.location,
      revenue: row.revenue || pending,
      intro: joinBlurb(
        row.companyOverview || companyProfileBlurbZh(row),
        row.fitSummary || `${row.company} 已通过真实数据闭环发现，等待进一步人工核对。`,
      ),
      tags: [
        ...publicSources,
        row.tradeStats.shipments ? `进口 ${row.tradeStats.shipments.toLocaleString('en-US')} 票` : "",
        ...(row.tradeStats.products?.slice(0, 2) ?? []),
        row.buyingLikelihood ? `采购可能性${row.buyingLikelihood}` : "",
      ].filter(Boolean),
      leadId: row.leadId || undefined,
      contacts: hasKnownContact(row) ? [
        ...(row.email ? [{
          name: row.contact,
          title: row.whoToContact || row.title,
          channel: "email" as const,
          value: row.email,
          verified: row.emailVerificationStatus === "verified",
        }] : []),
        ...(row.linkedinUrl ? [{
          name: row.contact,
          title: row.whoToContact || row.title,
          channel: "linkedin" as const,
          value: row.linkedinUrl,
          verified: true,
        }] : []),
      ] : [],
      signals: [
        ...row.evidenceSummary.map((text, index) => ({
          date: index === 0 ? "证据" : "补充",
          text,
        })),
        {
          date: "触达",
          text: row.drafts.email || row.outreachAngle || "等待生成触达文案",
        },
        {
          date: "渠道",
          text: row.drafts.whatsapp || "WhatsApp 文案待生成",
        },
      ].slice(0, 5),
      valuePoint: row.outreachAngle || reasons[0],
      channelAdvice: [row.email ? "Email" : "", row.drafts.linkedin ? "LinkedIn" : "", row.drafts.whatsapp ? "WhatsApp" : ""]
        .filter(Boolean)
        .join(" + ") || "先补全联系人再触达",
    }
    const sourceKeys = Array.from(new Set(row.dataSources.map((source) =>
      PROFILE_SOURCE_KEYS.get(source.trim().toLowerCase()) ?? 'search.dossierDataCapability',
    )))
    setTask3ProfileCopy(profile, {
      reasons: reasonsCopy,
      ...(!row.outreachAngle && !row.fitSummary ? { entryPoint: reasonsCopy[0] } : {}),
      ...(!row.outreachAngle ? { valuePoint: reasonsCopy[0] } : {}),
      intro: {
        parts: [
          row.companyOverview ? { original: row.companyOverview } : companyProfileBlurbCopy(row),
          row.fitSummary ? { original: row.fitSummary } : { key: 'search.profileCompanyDiscovered', vars: { company: row.company } },
        ],
        separator: ' ', trimParts: true,
      },
      ...(!row.email && !row.drafts.linkedin && !row.drafts.whatsapp ? { channelAdvice: { key: 'search.profileCompleteContactBeforeOutreach' } } : {}),
      employees: row.employees > 0
        ? { key: employeeSizeKey(row.employees), vars: { count: row.employees } }
        : { key: 'search.profilePending' },
      ...(!row.domain && !row.website ? { website: { key: 'search.profileWebsitePending' } } : {}),
      ...(LOCAL_LOCATION.has(row) ? { city: { key: 'search.profileLocationPending' } } : {}),
      ...(!row.revenue ? { revenue: { key: 'search.profilePending' } } : {}),
      tags: [
        ...sourceKeys.map((key) => ({ key })),
        ...(row.tradeStats.shipments ? [{
          key: row.tradeStats.shipments === 1 ? 'search.profileOneImport' : 'search.profileImports',
          vars: { count: row.tradeStats.shipments.toLocaleString('en-US') },
        }] : []),
        ...(row.tradeStats.products?.slice(0, 2).map(() => undefined) ?? []),
        ...(row.buyingLikelihood ? [{ key: 'search.profileLikelihoodTag', vars: { likelihood: row.buyingLikelihood } }] : []),
      ],
      signalDates: [
        ...row.evidenceSummary.map((_, index) => ({ key: index === 0 ? 'search.profileEvidenceDate' : 'search.profileExtraDate' })),
        { key: 'search.profileOutreachDate' },
        { key: 'search.profileChannelDate' },
      ].slice(0, 5),
      signalTexts: [
        ...row.evidenceSummary.map(() => undefined),
        !row.drafts.email && !row.outreachAngle ? { key: 'search.profileOutreachDraftPending' } : undefined,
        !row.drafts.whatsapp ? { key: 'search.profileWhatsAppDraftPending' } : undefined,
      ].slice(0, 5),
    })
    return [row.id, profile]
  }))
}

export function task3DisplayResultsToDossiers(rows: readonly Task3DisplayResult[]): Record<string, BuyerDossierViewModel> {
  return Object.fromEntries(rows.map((row) => {
    const publicSources = publicProviderLabels(row.dataSources)
    const titles = uniqueStrings([
      row.title,
      parseContactTitle(row.whoToContact),
      "Purchasing Manager",
      "Procurement Manager",
      "Sourcing Manager",
      "Supply Chain Manager",
      "Owner",
      "President",
    ]).filter((title) => title !== "采购 / 负责人")
    const tradeEvidenceLine = tradeEvidenceZh(row.tradeStats)
    const evidence = uniqueStrings([
      tradeEvidenceLine,
      ...row.evidenceSummary,
      ...row.whyMatches,
      ...row.reasons,
    ]).map(redactProviderNames)
    const contactFound = hasKnownContact(row)
    const score = row.priority || row.credibility
    const trade = row.tradeStats
    const tradeMetrics = hasTradeStats(trade)
      ? [
        {
          label: "进口记录",
          value: trade.shipments ? `${trade.shipments.toLocaleString("en-US")} 票` : "有记录",
          note: "美国海关进口提单",
        },
        {
          label: "匹配品类",
          value: trade.matchedShipments ? `${trade.matchedShipments} 票` : (trade.products?.length ? "有匹配" : "—"),
          note: trade.products?.length ? trade.products.slice(0, 2).join(" / ") : "匹配当前搜索品类",
        },
        {
          label: "主要起运港",
          value: trade.originPorts?.[0] || "待确认",
          note: trade.originPorts && trade.originPorts.length > 1
            ? trade.originPorts.slice(1, 3).join(" / ")
            : "海外装运港（含中国来源）",
        },
        {
          label: "采购可能性",
          value: row.buyingLikelihood || `${score}`,
          note: contactFound ? (row.whoToContact || row.title || "联系人已找到") : "联系人待补全",
        },
      ]
      : [
        {
          label: "匹配度",
          value: `${score}`,
          note: "按真实数据闭环评分",
        },
        {
          label: "采购可能性",
          value: row.buyingLikelihood || "待确认",
          note: row.outreachAngle || "等待触达角度",
        },
        {
          label: "联系人",
          value: contactFound ? "已找到" : "待补全",
          note: row.whoToContact || row.title || "继续补全联系人资料",
        },
        {
          label: "数据能力",
          value: `${row.dataSources.length} 个`,
          note: publicSources.join(" / ") || "待确认",
        },
      ]
    const dossier: BuyerDossierViewModel = {
      buyerId: row.id,
      buyerName: row.company,
      sourceBadge: "真实数据闭环",
      opportunityScore: score,
      confidenceLabel: row.buyingLikelihood ? `采购可能性${row.buyingLikelihood}` : "采购可能性待确认",
      freshnessLabel: publicSources.length > 0 ? `能力：${publicSources.join(" / ")}` : "能力待确认",
      tradeMetrics,
      evidence: evidence.length > 0 ? evidence.slice(0, 8) : [`${row.company} 已通过真实数据闭环发现。`],
      apolloFilters: {
        titles,
        departments: ["Procurement", "Supply Chain", "Operations"],
        seniorities: ["Manager", "Director", "VP", "Owner"],
        maxContacts: 5,
      },
      googleGroups: buildTask3GoogleGroups(row),
      linkedin: {
        geography: row.country || "United States",
        titleQuery: buildLinkedInTitleQuery(titles),
        functions: ["Purchasing", "Operations", "Supply Chain"],
        seniority: ["Manager", "Director", "VP", "Owner"],
        keywords: uniqueStrings([
          row.company,
          row.domain,
          cleanCardSentence(row.outreachAngle),
          cleanCardSentence(row.fitSummary),
        ]).slice(0, 5),
      },
      outreachAngle: row.outreachAngle || row.fitSummary || "先补全采购联系人，再进行轻量触达。",
      outreachDrafts: row.drafts,
      exportMarkdown: "",
    }
    setTask3DossierEvidenceCopy(dossier, evidence.length > 0
      ? dossier.evidence.map((_, index) => index === 0 && tradeEvidenceLine ? tradeEvidenceCopy(row.tradeStats) : undefined)
      : [{ key: 'search.dossierCompanyDiscovered', vars: { company: row.company } }])
    dossier.exportMarkdown = formatTask3DossierMarkdown(dossier, row)
    return [row.id, dossier]
  }))
}

function buildCardReasons(row: Task3DisplayResult): string[] {
  const companyFit = cleanCardSentence(row.fitSummary) || `${row.company} 与当前搜索目标有业务匹配`
  const contactReason = hasKnownContact(row)
    ? `联系人：${row.contact} · ${row.title || "采购相关角色"}`
    : "联系人待补全：暂未返回可用采购联系人"
  const nextAction = cleanCardSentence(row.outreachAngle) || "先用官网、电话或 LinkedIn 补全采购负责人后再触达"
  return [
    `公司匹配：${companyFit}`,
    contactReason,
    `下一步：${nextAction}`,
  ]
}

function parseContactTitle(value: string): string {
  const parts = value.split(/[·,，]/).map((part) => part.trim()).filter(Boolean)
  return parts.length > 1 ? parts[parts.length - 1] : ""
}

function buildLinkedInTitleQuery(titles: readonly string[]): string {
  const titleQuery = titles.slice(0, 5).map((title) => `"${title}"`).join(" OR ")
  return `(${titleQuery || "\"procurement\" OR \"purchasing\""}) NOT ("assistant" OR "intern")`
}

function buildTask3GoogleGroups(row: Task3DisplayResult): BuyerDossierQueryGroup[] {
  const domain = row.domain || row.website.replace(/^https?:\/\//, "").replace(/\/.*$/, "")
  return [
    {
      key: "identity",
      label: "公司核验",
      queries: [
        {
          label: row.company,
          query: `"${row.company}"`,
          purpose: "确认公司名称、地址和业务范围",
        },
        {
          label: "官网",
          query: domain ? `site:${domain}` : `"${row.company}" official website`,
          purpose: "核验官网和联系方式",
        },
      ],
    },
    {
      key: "procurement",
      label: "采购入口",
      queries: [
        {
          label: "采购",
          query: domain ? `site:${domain} procurement OR purchasing OR supplier` : `"${row.company}" procurement purchasing supplier`,
          purpose: "寻找供应商入口和采购联系人",
        },
        {
          label: "联系人",
          query: domain ? `site:${domain} "${row.contact}" OR "${row.title}"` : `"${row.company}" "${row.title}"`,
          purpose: "核验联系人角色",
        },
      ],
    },
    {
      key: "timing",
      label: "近期信号",
      queries: [
        {
          label: "业务动态",
          query: `"${row.company}" expansion OR warehouse OR hiring OR "new product"`,
          purpose: "寻找近期扩张、招聘或新品信号",
        },
      ],
    },
  ]
}

function formatTask3DossierMarkdown(dossier: BuyerDossierViewModel, row: Task3DisplayResult): string {
  const drafts = dossier.outreachDrafts
  return [
    `# ${dossier.buyerName}`,
    "",
    `- 来源：${dossier.sourceBadge}`,
    `- 地址：${row.location}`,
    `- 匹配度：${dossier.opportunityScore}`,
    `- ${dossier.confidenceLabel}`,
    `- 推荐角度：${dossier.outreachAngle}`,
    "",
    "## 证据",
    ...dossier.evidence.map((item) => `- ${item}`),
    "",
    "## 联系人",
    `- ${row.contact} · ${row.title}`,
    row.email ? `- Email: ${row.email}` : "- Email: 待补全",
    row.phone ? `- Phone: ${row.phone}` : "- Phone: 待补全",
    "",
    "## 联系人筛选",
    `- Titles: ${dossier.apolloFilters.titles.join(", ")}`,
    `- Departments: ${dossier.apolloFilters.departments.join(", ")}`,
    `- Seniority: ${dossier.apolloFilters.seniorities.join(", ")}`,
    "",
    "## 触达草稿",
    `### Email\n${drafts?.email || "待生成"}`,
    `### LinkedIn\n${drafts?.linkedin || "待生成"}`,
    `### WhatsApp\n${drafts?.whatsapp || "待生成"}`,
  ].join("\n")
}

/**
 * 是否知道「具体对接人」——问的是有没有人名，不是有没有联系方式。
 *
 * row.contact 现在会降级成邮箱地址（只有公司邮箱时），所以不能再靠「非空」或
 * 比对占位语来判断：那样只有 info@ 的客户会被误判成「已知联系人」，
 * 而「先补全采购负责人再触达」这类建议对它依然成立。
 * 同时兼容存量数据里被当成姓名写进库的占位语。
 */
function hasKnownContact(row: Task3DisplayResult): boolean {
  const contact = row.contact?.trim()
  if (!contact || contact === "待补全联系人") return false
  // 降级成邮箱地址时不算「知道是谁」
  return contact !== row.email?.trim()
}

function ensureChineseText(value: string, fallback: string): string {
  if (!value) return fallback
  return /[\u4e00-\u9fff]/.test(value) ? value : fallback
}

function chineseEmailDraft(company: string, contactName: string): string {
  const greeting = contactName ? `${firstName(contactName)} 您好，` : "您好，"
  return [
    `主题：给 ${company} 的供应商备选方案`,
    "",
    greeting,
    `我们是中国制造企业，想为 ${company} 提供一个可对比的供应商选项。可以先发一份简短目录，包含产品范围、样品、MOQ、交期和出口配合方式，供您内部评估。`,
    "如果方便，我可以先发 1 页资料给您确认是否匹配。",
  ].join("\n")
}

function chineseLinkedInDraft(company: string, contactName: string): string {
  const name = firstName(contactName) || "您好"
  return `${name}，您好。我这边对接中国制造工厂，想给 ${company} 提供一个供应商备选方案。方便连接后发您一份简短产品资料吗？`
}

function chineseWhatsAppDraft(company: string, contactName: string): string {
  const name = firstName(contactName) || "您好"
  return `${name}，您好。我们可以为 ${company} 提供出口产品目录、样品、MOQ、交期和报价范围，方便您做供应商对比。需要我先发一份简短资料吗？`
}

function localizeEvidenceSummary(value: string, company: string): string {
  const clean = value.trim()
  if (!clean) return `${company} 已匹配当前搜索条件，建议继续核验公司官网、联系人和采购角色。`
  if (/verified company profile|public business profile|business matching the search|官网|地址|电话|company profile/i.test(clean)) {
    return "企业资料已匹配：公司位置、业务类别或公开联系方式符合搜索条件，触达前建议人工复核。"
  }
  if (/found a procurement contact|found a decision maker|appears as|contact|联系人|采购/i.test(clean)) {
    return "联系人线索已补全：已找到采购/负责人相关角色，触达前建议再次确认其职责。"
  }
  if (/verification status is verified|email.*verified|邮箱.*验证|可达/i.test(clean)) {
    return "邮箱可达性已验证：该邮箱通过格式和可达性检查，可作为优先触达渠道。"
  }
  if (/trade data|trade-data|shipment|observed shipments|buyer discovery|import|买家信号|采购记录/i.test(clean)) {
    return "买家信号已匹配：该公司存在与搜索品类相关的采购或进口活动线索。"
  }
  return ensureChineseText(clean, `${company} 已匹配当前搜索条件，建议继续核验公司官网、联系人和采购角色。`)
}

function firstName(value: string): string {
  return value.trim().split(/\s+/)[0] || ""
}

function cleanCardSentence(value: string): string {
  const clean = value
    .replace(/\s+/g, " ")
    .replace(/^Product descriptions match\b[:：]?\s*/i, "")
    .replace(/\b\d+\s+observed shipments\b.*$/i, "")
    .trim()
  return clean.split(/[。.!！？?,，；;]/)[0]?.trim() ?? ""
}

export function task3DisplayResultsToSearchStrategy(input: {
  query: string
  results: readonly Task3DisplayResult[]
}): SearchStrategy {
  const first = input.results[0]
  return {
    industry: input.query,
    role: first?.title || first?.whoToContact || "采购 / 负责人",
    scale: "按真实供应商数据和联系人可达性筛选",
    region: first
      ? [first.country, first.state, first.city].filter(Boolean).join(" · ") || "目标市场"
      : "目标市场",
    keywordsDe: [],
    keywordsEn: input.query.split(/[,，]/).map((item) => item.trim()).filter(Boolean),
    qualifier: "买家信号 + 企业资料核验 + 联系人补全 + AI 解读",
    resultIds: input.results.map((row) => row.id),
  }
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function numberValue(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0
}

function scoreValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
    ? Math.round(value)
    : null
}

function arrayOfStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(stringValue).filter(Boolean) : []
}

const SOCIAL_LINK_KEYS = ['linkedin', 'facebook', 'twitter', 'instagram', 'youtube', 'tiktok'] as const

function socialLinksValue(value: unknown): Task3DisplayResult['socialLinks'] {
  const record = recordValue(value)
  const links: Task3DisplayResult['socialLinks'] = {}
  for (const key of SOCIAL_LINK_KEYS) {
    const link = stringValue(record[key])
    if (link) links[key] = link
  }
  return links
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function stringListValue(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const list = value.map(stringValue).filter(Boolean)
  return list.length > 0 ? list : undefined
}

function tradeStatsValue(value: unknown): Task3DisplayResult['tradeStats'] {
  const r = recordValue(value)
  const stats: Task3DisplayResult['tradeStats'] = {
    shipments: numberOrUndefined(r.shipments),
    matchedShipments: numberOrUndefined(r.matchedShipments),
    teu: numberOrUndefined(r.teu),
    products: stringListValue(r.products),
    hsCodes: stringListValue(r.hsCodes),
    originPorts: stringListValue(r.originPorts),
    entryPorts: stringListValue(r.entryPorts),
  }
  return stats
}

/** 是否有可展示的真实进口贸易数据 */
export function hasTradeStats(trade: Task3DisplayResult['tradeStats']): boolean {
  return Boolean(
    trade.shipments || trade.matchedShipments || trade.teu
    || trade.products?.length || trade.hsCodes?.length || trade.originPorts?.length || trade.entryPorts?.length,
  )
}

/** 由真实海关进口数据拼装的中文证据行 */
function tradeEvidenceCopy(trade: Task3DisplayResult['tradeStats']): ProfileText {
  const parts: ProfileText[] = []
  if (trade.shipments) parts.push({ key: 'search.dossierTradeShipments', vars: { count: trade.shipments.toLocaleString('en-US') } })
  if (trade.matchedShipments) parts.push({ key: 'search.dossierTradeMatched', vars: { count: trade.matchedShipments } })
  if (trade.products?.length) parts.push({ key: 'search.dossierTradeProducts', vars: { products: redactProviderNames(trade.products.slice(0, 3).join('、')) } })
  if (trade.originPorts?.length) parts.push({ key: 'search.dossierTradeOriginPorts', vars: { ports: redactProviderNames(trade.originPorts.slice(0, 3).join('、')) } })
  if (trade.hsCodes?.length) parts.push({ key: 'search.dossierTradeHsCodes', vars: { codes: trade.hsCodes.slice(0, 3).join('、') } })
  return { key: 'search.dossierTradeSummary', localVars: { parts: { parts, separatorKey: 'search.dossierTradeSeparator' } } }
}

function tradeEvidenceZh(trade: Task3DisplayResult['tradeStats']): string {
  const parts: string[] = []
  if (trade.shipments) parts.push(`美国海关进口提单 ${trade.shipments.toLocaleString('en-US')} 票`)
  if (trade.matchedShipments) parts.push(`匹配当前品类 ${trade.matchedShipments} 票`)
  if (trade.products?.length) parts.push(`主要进口商品：${trade.products.slice(0, 3).join('、')}`)
  if (trade.originPorts?.length) parts.push(`起运港：${trade.originPorts.slice(0, 3).join('、')}`)
  if (trade.hsCodes?.length) parts.push(`HS 编码：${trade.hsCodes.slice(0, 3).join('、')}`)
  return parts.length ? `${parts.join('；')}。` : ''
}

/** 员工规模的中文档次（避免让不确定的具体人数误导人工核对） */
function formatEmployeesZh(count: number): string {
  if (!count || count <= 0) return ''
  if (count < 10) return `约 ${count} 人（小微团队）`
  if (count < 50) return `约 ${count} 人（小型企业）`
  if (count < 200) return `约 ${count} 人（中型企业）`
  if (count < 1000) return `约 ${count} 人（大型企业）`
  return `约 ${count} 人（大型集团）`
}

/** 常见 Apollo 行业英文 → 中文（未收录的行业留空，避免英文泄漏到中文界面） */
const INDUSTRY_ZH: Record<string, string> = {
  automotive: '汽车及零配件',
  'building materials': '建材',
  construction: '建筑工程',
  'consumer electronics': '消费电子',
  'consumer goods': '消费品',
  electronics: '电子产品',
  'food & beverages': '食品饮料',
  furniture: '家具',
  'health, wellness & fitness': '健康与保健',
  'industrial automation': '工业自动化',
  'import & export': '进出口贸易',
  'logistics & supply chain': '物流与供应链',
  machinery: '机械设备',
  manufacturing: '制造业',
  'mechanical or industrial engineering': '机械与工业工程',
  retail: '零售',
  'sporting goods': '体育用品',
  textiles: '纺织品',
  wholesale: '批发',
  'wholesale & distribution': '批发与分销',
}

function industryZh(industry: string): string {
  return INDUSTRY_ZH[industry.trim().toLowerCase()] ?? ''
}

/** 由结构化字段拼装的中文公司简介（行业 / 规模 / 营收 / 成立年份，均为语言无关或已本地化的字段） */
const INDUSTRY_KEYS = new Map<string, string>([
  ["automotive", "search.profileIndustryAutomotive"],
  ["building materials", "search.profileIndustryBuildingMaterials"],
  ["construction", "search.profileIndustryConstruction"],
  ["consumer electronics", "search.profileIndustryConsumerElectronics"],
  ["consumer goods", "search.profileIndustryConsumerGoods"],
  ["electronics", "search.profileIndustryElectronics"],
  ["food & beverages", "search.profileIndustryFoodBeverages"],
  ["furniture", "search.profileIndustryFurniture"],
  ["health, wellness & fitness", "search.profileIndustryHealth"],
  ["industrial automation", "search.profileIndustryAutomation"],
  ["import & export", "search.profileIndustryImportExport"],
  ["logistics & supply chain", "search.profileIndustryLogistics"],
  ["machinery", "search.profileIndustryMachinery"],
  ["manufacturing", "search.profileIndustryManufacturing"],
  ["mechanical or industrial engineering", "search.profileIndustryEngineering"],
  ["retail", "search.profileIndustryRetail"],
  ["sporting goods", "search.profileIndustrySportingGoods"],
  ["textiles", "search.profileIndustryTextiles"],
  ["wholesale", "search.profileIndustryWholesale"],
  ["wholesale & distribution", "search.profileIndustryDistribution"],
])

function companyProfileBlurbCopy(row: Task3DisplayResult): ProfileText {
  const facts: ProfileText[] = []
  const industryKey = INDUSTRY_KEYS.get(row.industry.trim().toLowerCase())
  if (industryKey) facts.push({ key: 'search.profileIndustryFact', localVars: { industry: { key: industryKey } } })
  if (formatEmployeesZh(row.employees)) facts.push({ key: 'search.profileEmployeesFact', localVars: {
    employees: { key: employeeSizeKey(row.employees), vars: { count: row.employees } },
  } })
  if (row.revenue) facts.push({ key: 'search.profileRevenueFact', vars: { revenue: row.revenue } })
  if (row.foundedYear) facts.push({ key: 'search.profileFoundedFact', vars: { year: row.foundedYear } })
  const identity: ProfileText = facts.length ? {
    key: 'search.profileIdentity', vars: { company: row.company }, localVars: {
      location: LOCAL_LOCATION.has(row) ? { key: 'search.profileLocationPending' } : { original: row.location },
      facts: { parts: facts, separatorKey: 'search.profileFactSeparator' },
    },
  } : { original: '' }
  const trade: ProfileText = row.tradeStats.shipments ? {
    key: row.tradeStats.products?.length ? 'search.profileImportProductsBlurb' : 'search.profileImportBlurb',
    vars: { count: row.tradeStats.shipments.toLocaleString('en-US') },
    localVars: { products: { parts: (row.tradeStats.products ?? []).slice(0, 2).map((original) => ({ original })), separatorKey: 'search.profileProductSeparator' } },
  } : { original: '' }
  return { parts: [identity, trade], separator: ' ', trimParts: true }
}

function companyProfileBlurbZh(row: Task3DisplayResult): string {
  const scale = formatEmployeesZh(row.employees)
  const industry = industryZh(row.industry)
  const facts: string[] = []
  if (industry) facts.push(`主营${industry}`)
  if (scale) facts.push(`员工${scale}`)
  if (row.revenue) facts.push(`年营收约 ${row.revenue}`)
  if (row.foundedYear) facts.push(`成立于 ${row.foundedYear} 年`)
  const identity = facts.length ? `${row.company} 位于 ${row.location}，${facts.join('，')}。` : ''
  const trade = row.tradeStats.shipments
    ? `美国海关记录显示其累计进口 ${row.tradeStats.shipments.toLocaleString('en-US')} 票${row.tradeStats.products?.length ? `，主要进口 ${row.tradeStats.products.slice(0, 2).join('、')}` : ''}。`
    : ''
  return joinBlurb(identity, trade)
}

function joinBlurb(...parts: string[]): string {
  return parts.map((part) => part.trim()).filter(Boolean).join(' ')
}

function uniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)))
}

function toReasonTuple(values: readonly string[]): readonly [string, string, string] {
  const clean = values.map((value) => value.trim()).filter(Boolean)
  return [
    clean[0] || "公司资料已通过数据源发现",
    clean[1] || "采购联系人正在补全",
    clean[2] || "系统已生成可验证触达角度",
  ]
}

function countryLabel(value: string): string {
  const normalized = value.trim().toLowerCase()
  if (normalized === "united states" || normalized === "usa" || normalized === "us") return "美国"
  if (normalized === "china") return "中国"
  return value || "待确认"
}

/**
 * 常见国家名 → ISO-3166 alpha-2 映射（英文 + 部分中文别名）。
 * 覆盖主要制造/出口市场，命中后才能被 result-map-geo 放置到点阵地图上。
 * 未知国家回退到原始输入首两位大写（尽量不误伤），仍无法识别则返回 "--"。
 */
const COUNTRY_ISO_BY_NAME: Record<string, string> = {
  // North America
  "united states": "US", "united states of america": "US", "usa": "US", "us": "US", "u.s.": "US", "u.s.a.": "US", "america": "US", "美国": "US",
  "canada": "CA", "加拿大": "CA",
  "mexico": "MX", "墨西哥": "MX",
  // Greater China / East Asia
  "china": "CN", "people's republic of china": "CN", "prc": "CN", "mainland china": "CN", "中国": "CN", "中国大陆": "CN",
  "hong kong": "HK", "香港": "HK",
  "taiwan": "TW", "台湾": "TW", "chinese taipei": "TW",
  "japan": "JP", "日本": "JP",
  "south korea": "KR", "korea": "KR", "republic of korea": "KR", "韩国": "KR",
  // Europe
  "germany": "DE", "deutschland": "DE", "德国": "DE",
  "united kingdom": "GB", "uk": "GB", "u.k.": "GB", "great britain": "GB", "britain": "GB", "england": "GB", "英国": "GB",
  "france": "FR", "法国": "FR",
  "italy": "IT", "意大利": "IT",
  "spain": "ES", "西班牙": "ES",
  "netherlands": "NL", "the netherlands": "NL", "holland": "NL", "荷兰": "NL",
  "poland": "PL", "波兰": "PL",
  "belgium": "BE", "比利时": "BE",
  "switzerland": "CH", "瑞士": "CH",
  "sweden": "SE", "瑞典": "SE",
  "austria": "AT", "奥地利": "AT",
  "czech republic": "CZ", "czechia": "CZ", "捷克": "CZ",
  "portugal": "PT", "葡萄牙": "PT",
  "greece": "GR", "希腊": "GR",
  "russia": "RU", "russian federation": "RU", "俄罗斯": "RU",
  "turkey": "TR", "türkiye": "TR", "turkiye": "TR", "土耳其": "TR",
  // Middle East / Africa
  "united arab emirates": "AE", "uae": "AE", "u.a.e.": "AE", "阿联酋": "AE",
  "saudi arabia": "SA", "沙特": "SA", "沙特阿拉伯": "SA",
  "egypt": "EG", "埃及": "EG",
  "south africa": "ZA", "南非": "ZA",
  "nigeria": "NG", "尼日利亚": "NG",
  // South / Southeast Asia
  "india": "IN", "印度": "IN",
  "pakistan": "PK", "巴基斯坦": "PK",
  "bangladesh": "BD", "孟加拉": "BD", "孟加拉国": "BD",
  "vietnam": "VN", "viet nam": "VN", "越南": "VN",
  "thailand": "TH", "泰国": "TH",
  "indonesia": "ID", "印度尼西亚": "ID", "印尼": "ID",
  "malaysia": "MY", "马来西亚": "MY",
  "singapore": "SG", "新加坡": "SG",
  "philippines": "PH", "the philippines": "PH", "菲律宾": "PH",
  // Oceania
  "australia": "AU", "澳大利亚": "AU", "澳洲": "AU",
  "new zealand": "NZ", "新西兰": "NZ",
  // South America
  "brazil": "BR", "brasil": "BR", "巴西": "BR",
  "argentina": "AR", "阿根廷": "AR",
  "chile": "CL", "智利": "CL",
  "colombia": "CO", "哥伦比亚": "CO",
}

function countryIso(value: string): string {
  const normalized = value.trim().toLowerCase()
  if (!normalized) return "--"
  const mapped = COUNTRY_ISO_BY_NAME[normalized]
  if (mapped) return mapped
  // 输入本身已是 2 位 ISO 代码（如 "de"、"gb"）
  if (/^[a-z]{2}$/.test(normalized)) return normalized.toUpperCase()
  return normalized.slice(0, 2).toUpperCase() || "--"
}

/** ISO → 中文国家名（取 COUNTRY_ISO_BY_NAME 中的中文别名），用于推断出国家后回填展示标签。 */
const ISO_ZH_LABEL: Record<string, string> = (() => {
  const out: Record<string, string> = {}
  for (const [name, iso] of Object.entries(COUNTRY_ISO_BY_NAME)) {
    if (!out[iso] && /[一-龥]/.test(name)) out[iso] = name
  }
  return out
})()

/** 明确的国家 ccTLD → ISO（仅收录无歧义的国家顶级域，跳过 .com/.net/.org/.io/.co/.ai 等通用域）。 */
const TLD_ISO: Record<string, string> = {
  us: "US", ca: "CA", mx: "MX", de: "DE", uk: "GB", fr: "FR", it: "IT", es: "ES",
  nl: "NL", pl: "PL", be: "BE", ch: "CH", se: "SE", at: "AT", cz: "CZ", pt: "PT",
  gr: "GR", ru: "RU", tr: "TR", ae: "AE", sa: "SA", eg: "EG", za: "ZA", cn: "CN",
  hk: "HK", tw: "TW", jp: "JP", kr: "KR", in: "IN", pk: "PK", bd: "BD", vn: "VN",
  th: "TH", id: "ID", my: "MY", sg: "SG", ph: "PH", au: "AU", nz: "NZ", br: "BR",
  ar: "AR", cl: "CL",
}

function isoFromDomain(value: string): string {
  const host = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0]
  const tld = host.includes(".") ? host.slice(host.lastIndexOf(".") + 1) : ""
  return TLD_ISO[tld] ?? ""
}

/** E.164 国家区号 → ISO，按前缀长度降序匹配；+1 归为 US。 */
const PHONE_CC_ISO: ReadonlyArray<readonly [string, string]> = [
  ["971", "AE"], ["966", "SA"], ["880", "BD"], ["852", "HK"], ["886", "TW"], ["420", "CZ"], ["351", "PT"], ["234", "NG"],
  ["44", "GB"], ["49", "DE"], ["48", "PL"], ["52", "MX"], ["86", "CN"], ["84", "VN"], ["91", "IN"], ["81", "JP"],
  ["82", "KR"], ["61", "AU"], ["55", "BR"], ["65", "SG"], ["60", "MY"], ["66", "TH"], ["62", "ID"], ["63", "PH"],
  ["64", "NZ"], ["90", "TR"], ["39", "IT"], ["34", "ES"], ["33", "FR"], ["31", "NL"], ["32", "BE"], ["41", "CH"],
  ["46", "SE"], ["43", "AT"], ["30", "GR"], ["20", "EG"], ["27", "ZA"], ["54", "AR"], ["56", "CL"], ["57", "CO"],
  ["92", "PK"], ["7", "RU"], ["1", "US"],
]

function isoFromPhone(value: string): string {
  const digits = value.replace(/[^\d+]/g, "")
  if (!digits.startsWith("+")) return ""
  const cc = digits.slice(1)
  for (const [code, iso] of PHONE_CC_ISO) {
    if (cc.startsWith(code)) return iso
  }
  return ""
}

/**
 * 推断线索所属国家 ISO，让缺失地理位置（"位置待确认"）的公司也能落到结果分布地图上。
 * 优先级：明确国家字段 → 官网 ccTLD → 电话区号 → ImportYeti 美国入境口岸 → 本次搜索国家兜底。
 */
function inferCustomerIso(row: Task3DisplayResult, fallbackIso: string): string {
  const explicitNorm = row.country.trim().toLowerCase()
  const explicit = COUNTRY_ISO_BY_NAME[explicitNorm] ?? (/^[a-z]{2}$/.test(explicitNorm) ? explicitNorm.toUpperCase() : "")
  if (explicit) return explicit
  const fromDomain = isoFromDomain(row.domain || row.website)
  if (fromDomain) return fromDomain
  const fromPhone = isoFromPhone(row.phone)
  if (fromPhone) return fromPhone
  // ImportYeti 的入境口岸均为美国海关口岸，有记录即说明该买家在美国清关
  if ((row.tradeStats.entryPorts?.length ?? 0) > 0) return "US"
  if (fallbackIso && fallbackIso !== "--") return fallbackIso
  return "--"
}

function labelForInferredIso(iso: string, rawCountry: string): string {
  if (iso !== "--" && ISO_ZH_LABEL[iso]) return ISO_ZH_LABEL[iso]
  return countryLabel(rawCountry)
}

function buyingLikelihoodScore(value: string, fallback: number): number {
  if (value === "高") return 90
  if (value === "中") return 68
  if (value === "低") return 42
  return fallback
}
