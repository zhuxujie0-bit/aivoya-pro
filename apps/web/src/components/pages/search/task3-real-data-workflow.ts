import type { Task3LeadInput } from "@/lib/search-leads/client"
import type { Customer } from "@/data/mock"
import { publicProviderLabels, redactProviderNameList, redactProviderNames } from "@/lib/user-facing-provider-labels"
import { buildStrategy, type ResultProfile, type SearchStrategy } from "./data"
import type { BuyerDossierQueryGroup, BuyerDossierViewModel } from "./buyer-workflow-adapter"

export interface Task3DisplayResult {
  id: string
  discoveryTier: "qualified" | "expanded"
  company: string
  importYetiSlug: string
  website: string
  domain: string
  contact: string
  title: string
  email: string
  linkedinUrl: string
  phone: string
  country: string
  city: string
  state: string
  location: string
  credibility: number
  maturity: number
  priority: number
  reasons: string[]
  fitSummary: string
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

export function task3SearchResultToDisplayResult(value: unknown): Task3DisplayResult {
  const row = recordValue(value)
  const company = recordValue(row.company)
  const contact = recordValue(row.contact)
  const scores = recordValue(row.scores)
  const intelligence = recordValue(row.intelligence)
  const drafts = recordValue(intelligence.drafts)
  const companyName = stringValue(company.name) || "未命名公司"
  const country = stringValue(company.country)
  const city = stringValue(company.city)
  const state = stringValue(company.state)

  return {
    id: stringValue(row.id) || `task3-${companyName}`,
    discoveryTier: stringValue(row.discoveryTier) === "expanded" ? "expanded" : "qualified",
    company: companyName,
    importYetiSlug: stringValue(company.importYetiSlug),
    website: stringValue(company.website),
    domain: stringValue(company.domain),
    contact: stringValue(contact.fullName) || "待补全联系人",
    title: stringValue(contact.title) || "采购 / 负责人",
    email: stringValue(contact.email),
    linkedinUrl: stringValue(contact.linkedinUrl),
    phone: stringValue(contact.phone) || stringValue(company.phone),
    country,
    city,
    state,
    location: [city, state, countryLabel(country)].filter(Boolean).join(", ") || "位置待确认",
    credibility: numberValue(scores.credibility),
    maturity: numberValue(scores.maturity),
    priority: numberValue(scores.priority),
    reasons: redactProviderNameList(arrayOfStrings(scores.reasons)),
    fitSummary: ensureChineseText(
      redactProviderNames(stringValue(intelligence.fitSummary)),
      `${companyName} 已通过真实数据闭环匹配到当前客户搜索，建议继续核验公司官网、采购角色和触达渠道。`,
    ),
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
}

/**
 * V2 returns resolved companies as a deliberately smaller flat contract.  Convert
 * it at the display boundary so the map, list, drawer and lead actions share the
 * same row model as V1.
 */
export function v2ShadowResultToTask3DisplayResult(value: unknown): Task3DisplayResult {
  const company = recordValue(value)
  const contacts = Array.isArray(company.contacts) ? company.contacts : []
  const contact = recordValue(contacts[0])
  const confidence = finiteNumberValue(company.identityConfidence)
  const score = Math.round(Math.max(0, Math.min(1, confidence)) * 100)
  const companyName = stringValue(company.name) || "未命名公司"

  return task3SearchResultToDisplayResult({
    id: stringValue(company.id) || `v2-${companyName}`,
    company: {
      name: companyName,
      domain: stringValue(company.domain),
      country: stringValue(company.country),
      city: stringValue(company.city),
      state: stringValue(company.state),
    },
    contact: {
      fullName: stringValue(contact.fullName) || stringValue(contact.name),
      title: stringValue(contact.title),
      email: stringValue(contact.email),
      phone: stringValue(contact.phone),
      linkedinUrl: stringValue(contact.linkedinUrl),
    },
    scores: {
      credibility: score,
      maturity: score,
      priority: score,
      reasons: ["V2 已完成公司去重与身份核验"],
    },
    intelligence: {
      fitSummary: `${companyName} 已由 V2 买家发现流程匹配，建议继续核验采购角色与触达渠道。`,
      buyingLikelihood: confidence >= 0.9 ? "中" : "待确认",
      whyMatches: ["公司身份已解析"],
      evidenceSummary: ["V2 买家发现流程已返回该公司。"],
      whoToContact: stringValue(contact.title) || "采购 / 负责人",
      outreachAngle: `建议以产品目录、样品、MOQ 和交期切入 ${companyName} 的采购负责人。`,
      drafts: {},
      dataSources: ["v2"],
    },
  })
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

export function task3DisplayResultsToCustomers(rows: readonly Task3DisplayResult[]): Customer[] {
  return rows.map((row) => ({
    id: row.id,
    company: row.company,
    country: countryLabel(row.country),
    countryIso: countryIso(row.country),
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
  }))
}

export function task3DisplayResultsToProfiles(rows: readonly Task3DisplayResult[]): Record<string, ResultProfile> {
  return Object.fromEntries(rows.map((row) => {
    const reasons = toReasonTuple(buildCardReasons(row))
    const website = row.domain || row.website || "官网待确认"
    const publicSources = publicProviderLabels(row.dataSources)
    return [
      row.id,
      {
        discoveryTier: row.discoveryTier,
        employees: "待企业资料 / 官网确认",
        reasons,
        entryPoint: row.outreachAngle || row.fitSummary || reasons[0],
        europeGrid: null,
        website,
        city: row.location,
        revenue: "待企业资料 / 官网确认",
        intro: row.fitSummary || `${row.company} 已通过真实数据闭环发现，等待进一步人工核对。`,
        tags: [
          ...publicSources,
          row.buyingLikelihood ? `采购可能性${row.buyingLikelihood}` : "",
        ].filter(Boolean),
        contacts: [
          {
            name: row.contact,
            title: row.whoToContact || row.title,
            channel: "email",
            value: row.email || "邮箱待补全",
            phone: row.phone,
            verified: Boolean(row.email),
          },
          {
            name: row.contact,
            title: row.title || "采购 / 负责人",
            channel: "linkedin",
            value: row.linkedinUrl || row.drafts.linkedin || "LinkedIn 资料待补全",
            verified: Boolean(row.linkedinUrl),
          },
        ],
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
      } satisfies ResultProfile,
    ]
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
    const evidence = uniqueStrings([
      ...row.evidenceSummary,
      ...row.whyMatches,
      ...row.reasons,
    ]).map(redactProviderNames)
    const contactFound = hasKnownContact(row)
    const score = row.priority || row.credibility
    const dossier: BuyerDossierViewModel = {
      buyerId: row.id,
      buyerName: row.company,
      sourceBadge: "真实数据闭环",
      opportunityScore: score,
      confidenceLabel: row.buyingLikelihood ? `采购可能性${row.buyingLikelihood}` : "采购可能性待确认",
      freshnessLabel: publicSources.length > 0 ? `能力：${publicSources.join(" / ")}` : "能力待确认",
      tradeMetrics: [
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
      ],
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

function hasKnownContact(row: Task3DisplayResult): boolean {
  return Boolean(row.contact && row.contact !== "待补全联系人")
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
  const requestedRegion = buildStrategy(input.query).region
  return {
    industry: input.query,
    role: first?.title || first?.whoToContact || "采购 / 负责人",
    scale: "按真实供应商数据和联系人可达性筛选",
    // Keep the market requested by the user. Search results are often only
    // geo-coded to a country, which otherwise turns a city query into a
    // country-level map and loses the intended focus.
    region: requestedRegion === "目标市场" ? first?.country || "目标市场" : requestedRegion,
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

function finiteNumberValue(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return 0
}

function arrayOfStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(stringValue).filter(Boolean) : []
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

const COUNTRY_LABELS: Record<string, { label: string; iso: string }> = {
  "united states": { label: "美国", iso: "US" },
  "united states of america": { label: "美国", iso: "US" },
  "usa": { label: "美国", iso: "US" },
  "us": { label: "美国", iso: "US" },
  "america": { label: "美国", iso: "US" },
  "china": { label: "中国", iso: "CN" },
  "canada": { label: "加拿大", iso: "CA" },
  "mexico": { label: "墨西哥", iso: "MX" },
  "germany": { label: "德国", iso: "DE" },
  "united kingdom": { label: "英国", iso: "GB" },
  "uk": { label: "英国", iso: "GB" },
  "france": { label: "法国", iso: "FR" },
  "italy": { label: "意大利", iso: "IT" },
  "spain": { label: "西班牙", iso: "ES" },
  "poland": { label: "波兰", iso: "PL" },
  "netherlands": { label: "荷兰", iso: "NL" },
  "japan": { label: "日本", iso: "JP" },
  "south korea": { label: "韩国", iso: "KR" },
  "australia": { label: "澳大利亚", iso: "AU" },
  "brazil": { label: "巴西", iso: "BR" },
  "india": { label: "印度", iso: "IN" },
  "vietnam": { label: "越南", iso: "VN" },
  "thailand": { label: "泰国", iso: "TH" },
  "united arab emirates": { label: "阿联酋", iso: "AE" },
  "uae": { label: "阿联酋", iso: "AE" },
}

function countryLabel(value: string): string {
  const normalized = value.trim().toLowerCase()
  return COUNTRY_LABELS[normalized]?.label ?? (value || "待确认")
}

function countryIso(value: string): string {
  const normalized = value.trim().toLowerCase()
  const known = COUNTRY_LABELS[normalized]?.iso
  if (known) return known
  return normalized.slice(0, 2).toUpperCase() || "--"
}

function buyingLikelihoodScore(value: string, fallback: number): number {
  if (value === "高") return 90
  if (value === "中") return 68
  if (value === "低") return 42
  return fallback
}
