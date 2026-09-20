/**
 * growth-run 的猎影真实买家发现（ImportYeti/OutScraper 海关与地图数据，OpenAI 兜底）。
 *
 * 从 growth-run-api.ts 纯搬迁而来，不改变任何逻辑。
 */

import type { AgentDef } from "./agent-defs"
import type { GrowthAgentKey, GrowthProduct, GrowthRun, GrowthRunContext } from "./types"
import {
  asArray,
  BUYER_INTEL_BASE_URL,
  extractJsonObject,
  isRecord,
  LIEYING_MAX_QUERIES,
  LIEYING_SEARCH_TIMEOUT_MS,
  LIEYING_TARGET_BUYERS,
  parseJson,
  stringValue,
} from "./shared"
import { buildAgentUserContent, callOpenAiJson, runAgentJson } from "./openai-agent"

/**
 * 中文（及常见英文）国家名 → ISO 国家码映射。用于把观澜的目标市场翻译为
 * 买家搜索可识别的国别信号；已是国家码则原样返回。
 */
const COUNTRY_NAME_TO_CODE: Record<string, string> = {
  德国: "DE", 日本: "JP", 美国: "US", 英国: "GB", 法国: "FR",
  意大利: "IT", 西班牙: "ES", 荷兰: "NL", 加拿大: "CA", 墨西哥: "MX",
  巴西: "BR", 印度: "IN", 韩国: "KR", 澳大利亚: "AU", 波兰: "PL",
  土耳其: "TR", 越南: "VN", 泰国: "TH", 印度尼西亚: "ID", 俄罗斯: "RU",
  瑞士: "CH", 瑞典: "SE", 比利时: "BE", 奥地利: "AT", 阿联酋: "AE",
  沙特阿拉伯: "SA", 南非: "ZA", 新加坡: "SG", 马来西亚: "MY",
  germany: "DE", japan: "JP", usa: "US", "united states": "US",
  uk: "GB", "united kingdom": "GB", france: "FR", italy: "IT",
  spain: "ES", netherlands: "NL", canada: "CA", mexico: "MX",
}

/** 把观澜给出的国家名（中/英文或国家码）规范为 ISO 国家码；无法识别则返回 undefined。 */
function toCountryCode(raw: string | undefined): string | undefined {
  const value = stringValue(raw)
  if (!value) return undefined
  if (/^[A-Za-z]{2}$/.test(value)) return value.toUpperCase()
  const key = value.trim().toLowerCase()
  return COUNTRY_NAME_TO_CODE[value.trim()] ?? COUNTRY_NAME_TO_CODE[key]
}

/** ISO 码 → 英文国名（OutScraper/Google Maps 用英文国名召回率远高于中文）。 */
const COUNTRY_CODE_TO_EN: Record<string, string> = {
  DE: "Germany", JP: "Japan", US: "United States", GB: "United Kingdom", FR: "France",
  IT: "Italy", ES: "Spain", NL: "Netherlands", CA: "Canada", MX: "Mexico",
  BR: "Brazil", IN: "India", KR: "South Korea", AU: "Australia", PL: "Poland",
  TR: "Turkey", VN: "Vietnam", TH: "Thailand", ID: "Indonesia", RU: "Russia",
  CH: "Switzerland", SE: "Sweden", BE: "Belgium", AT: "Austria", AE: "United Arab Emirates",
  SA: "Saudi Arabia", ZA: "South Africa", SG: "Singapore", MY: "Malaysia",
}

/** 把观澜给出的国家名转为英文国名供 OutScraper 使用；已是英文则原样返回。 */
function toCountryEnglish(raw: string | undefined): string {
  const value = stringValue(raw) ?? ""
  const code = toCountryCode(value)
  if (code && COUNTRY_CODE_TO_EN[code]) return COUNTRY_CODE_TO_EN[code]
  return value
}

interface LieyingResult {
  output?: Record<string, unknown>
  summary: string
}

/**
 * 猎影买家发现：
 * 1. 从观澜输出提取搜索关键词与目标国家，构建买家情报查询；
 * 2. 调用同服务器真实买家搜索接口（ImportYeti live 海关数据）；
 * 3. 将真实买家映射为猎影输出结构，标注 source:'importyeti-live'；
 * 4. 若 0 结果 / 报错 / 超时，回退 OpenAI（标注 source:'openai-fallback'）。
 */
export async function runLieyingDiscovery(input: {
  def: AgentDef
  run: GrowthRun
  priorOutputs: Array<{ cnName: string; name: string; output: unknown }>
  baseUrl: string
  model: string
  apiKey: string
  context: GrowthRunContext
  sessionCookie?: string
}): Promise<LieyingResult> {
  const { def, run, priorOutputs, baseUrl, model, apiKey, context, sessionCookie } = input
  const fetchImpl = context.fetch
  if (!fetchImpl) {
    if (run.autonomy?.realDataOnly) return { summary: "本轮没有产出：真实买家数据服务不可用。" }
    return lieyingOpenAiFallback({ def, run, priorOutputs, baseUrl, model, apiKey, fetchImpl: fetch, reason: "无可用 fetch" })
  }

  // 观澜(guanlan) 的输出（在猎影之前已产出）。
  const guanlan = priorOutputs.find((p) => p.cnName === "观澜")?.output
  const g = isRecord(guanlan) ? guanlan : {}
  const keywords = asArray(g.searchKeywords)
    .map((k) => stringValue(k))
    .filter((k): k is string => Boolean(k))
  const marketCountries = asArray(g.targetMarkets)
    .filter(isRecord)
    .map((m) => stringValue(m.country))
    .filter((c): c is string => Boolean(c))
  const countryCode = toCountryCode(marketCountries[0])

  // 组合「关键词 × 目标市场」多路查询，聚合去重以拿到 100+ 真实买家（单次 Google Maps 查询仅 ~20-30 条）。
  // Google Maps 对中文关键词召回≈0，故用 OpenAI 从产品派生英文检索词（不依赖观澜关键词质量）。
  const kwList = (await deriveEnglishSearchTerms({ product: run.product, guanlanKeywords: keywords, baseUrl, model, apiKey, fetchImpl })).slice(0, 6)
  // OutScraper 用英文国名召回率远高于中文；观澜无市场则默认几个主要汽车/制造业市场。
  const marketEn = (marketCountries.length ? marketCountries.map(toCountryEnglish) : []).filter(Boolean)
  const marketList = (marketEn.length ? marketEn : ["Germany", "United States", "Japan"]).slice(0, 3)
  const queries: Array<{ query: string; country: string }> = []
  for (const kw of kwList) {
    for (const country of marketList) {
      if (queries.length >= LIEYING_MAX_QUERIES) break
      queries.push({ query: kw, country })
    }
    if (queries.length >= LIEYING_MAX_QUERIES) break
  }

  try {
    const buyers = await aggregateRealBuyers({
      fetchImpl,
      queries,
      perQueryLimit: 200,
      targetTotal: Math.min(LIEYING_TARGET_BUYERS, run.autonomy?.contactLimit ?? LIEYING_TARGET_BUYERS),
      sessionCookie,
    })
    if (buyers.length === 0) {
      if (run.autonomy?.realDataOnly) return { summary: "本轮没有产出：真实买家搜索没有返回可核验结果。" }
      return lieyingOpenAiFallback({ def, run, priorOutputs, baseUrl, model, apiKey, fetchImpl, reason: "真实搜索返回 0 家买家" })
    }
    const mapped = buyers.map((b) => mapBuyerToLieying(b, countryCode))
    const output: Record<string, unknown> = {
      buyers: mapped,
      source: "apollo-live",
      count: mapped.length,
      queries: queries.map((q) => `${q.query}${q.country ? " · " + q.country : ""}`),
    }
    const names = mapped.map((m) => m.company).filter(Boolean)
    const summary = `通过企业数据库跨 ${queries.length} 组查询发现 ${mapped.length} 家真实买家${names.length ? `（如 ${names.slice(0, 2).join("、")}）` : ""}，已写入线索池。`
    return { output, summary }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    if (run.autonomy?.realDataOnly) {
      console.warn(`[growth-run] 自主运行未取得真实买家数据：${reason}`)
      return { summary: "本轮没有产出：真实买家数据服务暂时不可用。" }
    }
    return lieyingOpenAiFallback({ def, run, priorOutputs, baseUrl, model, apiKey, fetchImpl, reason })
  }
}

export function autonomousNoOutputReason(
  key: GrowthAgentKey,
  run: GrowthRun,
  priorOutputs: Array<{ cnName: string; name: string; output: unknown }>,
): string | undefined {
  if (key === "guanlan") {
    const evidenceCount = run.product.knowledge.facts.length + run.product.knowledge.credibility.length
    return evidenceCount > 0 ? undefined : "产品没有可核验的事实证据。"
  }
  const outputOf = (cnName: string) => priorOutputs.find((item) => item.cnName === cnName)?.output
  const hasArray = (cnName: string, field: string) => {
    const output = outputOf(cnName)
    return isRecord(output) && asArray(output[field]).length > 0
  }
  if (key === "lieying" && !hasArray("观澜", "searchKeywords")) return "市场研判没有形成真实搜索条件。"
  if (key === "zhiyin" && !hasArray("猎影", "buyers")) return "没有取得真实买家数据，无法做价值匹配。"
  if (key === "zhibi" && !hasArray("知音", "scored")) return "没有基于真实买家的匹配结果，无法生成触达内容。"
  if (key === "shouheng" && !hasArray("执笔", "outreach")) return "没有真实依据的触达内容可供审查。"
  if (key === "feishu" && !hasArray("执笔", "outreach")) return "没有通过真实数据链路形成可执行内容。"
  if (key === "fupan" && !hasArray("拾节", "plan")) return "本轮没有形成真实数据支撑的触达计划。"
  return undefined
}

/** 用 OpenAI 从产品派生 3-5 个英文 Google Maps 检索词（中文关键词在地图检索几乎无召回）。 */
async function deriveEnglishSearchTerms(input: {
  product: GrowthProduct
  guanlanKeywords: string[]
  baseUrl: string
  model: string
  apiKey: string
  fetchImpl: typeof fetch
}): Promise<string[]> {
  const { product, guanlanKeywords, baseUrl, model, apiKey, fetchImpl } = input
  const system =
    "你是 B2B 采购检索专家。基于产品信息，给出用于 Google Maps 检索潜在买家/经销商/制造商的【英文】行业检索词。" +
    "只输出 JSON：{\"terms\":[string]}，包含 6-8 个多样化的简短英文检索词（覆盖 distributor/supplier/manufacturer/importer/wholesaler 等不同买家角色，例：'automotive stamping supplier'、'precision metal parts distributor'、'tier 1 auto parts manufacturer'、'metal components importer'）。禁止出现中文。"
  const k = product.knowledge
  const userContent =
    `产品名：${product.productName}\n概要：${product.summary}\n` +
    `适用角色：${JSON.stringify(k.roles)}\n应用场景：${JSON.stringify(k.scenarios)}\n能力优势：${JSON.stringify(k.advantages)}\n` +
    `观澜关键词（可能含中文，仅供参考）：${JSON.stringify(guanlanKeywords)}`
  try {
    const raw = await callOpenAiJson({ baseUrl, model, apiKey, fetchImpl, system, userContent })
    const obj = raw ? extractJsonObject(raw) : null
    const terms = obj
      ? asArray(obj.terms).map((t) => stringValue(t)).filter((t): t is string => typeof t === "string" && /[A-Za-z]/.test(t))
      : []
    if (terms.length) return terms
  } catch {
    /* 忽略，走兜底 */
  }
  const base = /[A-Za-z]/.test(product.productName) ? product.productName.replace(/[^\p{ASCII}]+/gu, "").trim() || "precision metal parts" : "precision metal parts"
  return [base, `${base} distributor`, `${base} supplier`, `${base} manufacturer`, `${base} importer`, "auto parts wholesaler"]
}

/** 多路 OutScraper 查询并发聚合、按公司名去重，直到达到目标数量或查询用尽。 */
async function aggregateRealBuyers(input: {
  fetchImpl: typeof fetch
  queries: Array<{ query: string; country: string }>
  perQueryLimit: number
  targetTotal: number
  sessionCookie?: string
}): Promise<Array<Record<string, unknown>>> {
  const { fetchImpl, queries, perQueryLimit, targetTotal, sessionCookie } = input
  const byName = new Map<string, Record<string, unknown>>()
  const CONCURRENCY = 4
  for (let i = 0; i < queries.length; i += CONCURRENCY) {
    const batch = queries.slice(i, i + CONCURRENCY)
    const settled = await Promise.allSettled(
      batch.map((q) => fetchRealBuyers({
        fetchImpl,
        query: q.query,
        country: q.country,
        limit: perQueryLimit,
        sessionCookie,
      })),
    )
    for (const s of settled) {
      if (s.status !== "fulfilled") continue
      for (const buyer of s.value) {
        // search-jobs 结果结构：{ id, company:{name,phone,country,city,category,rating}, scores, evidence, ... }
        const company = isRecord(buyer.company) ? buyer.company : buyer
        const name = stringValue(company.name) ?? stringValue(company.normalizedName)
        if (!name) continue
        const key = name.trim().toLowerCase()
        if (!byName.has(key)) byName.set(key, buyer)
      }
    }
    if (byName.size >= targetTotal) break
  }
  return [...byName.values()].slice(0, targetTotal)
}

/** 调用真实 OutScraper（Google Maps/Search）搜索并取回公司列表；带 ~30s 超时。 */
async function fetchRealBuyers(input: {
  fetchImpl: typeof fetch
  query: string
  country: string
  limit: number
  sessionCookie?: string
}): Promise<Array<Record<string, unknown>>> {
  const { fetchImpl, query, country, limit, sessionCookie } = input
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LIEYING_SEARCH_TIMEOUT_MS)
  try {
    const createRes = await fetchImpl(`${BUYER_INTEL_BASE_URL}/api/v1/search-jobs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(sessionCookie ? { Cookie: sessionCookie } : {}),
      },
      body: JSON.stringify({
        query,
        ...(country ? { country } : {}),
        limit,
        // 猎影只需要真实企业发现；联系人补全、邮箱验证和逐条 AI 解读
        // 属于后续步骤，不能阻塞这一阶段返回真实买家。
        detailLevel: "discovery",
      }),
      signal: controller.signal,
    })
    const createRaw = await createRes.text()
    if (!createRes.ok) {
      throw new Error(`企业数据搜索失败 HTTP ${createRes.status}：${createRaw.slice(0, 200)}`)
    }
    const created = parseJson(createRaw)
    // /api/v1/search-jobs 的创建响应同步内联 results。
    let buyers = asArray(created.results).filter(isRecord)
    if (buyers.length === 0) {
      const job = isRecord(created.job) ? created.job : {}
      const jobId = stringValue(job.id)
      if (jobId) {
        const resultsRes = await fetchImpl(
          `${BUYER_INTEL_BASE_URL}/api/v1/search-jobs/${encodeURIComponent(jobId)}/results`,
          {
            method: "GET",
            headers: sessionCookie ? { Cookie: sessionCookie } : undefined,
            signal: controller.signal,
          },
        )
        const resultsRaw = await resultsRes.text()
        if (resultsRes.ok) {
          const resultsBody = parseJson(resultsRaw)
          buyers = asArray(resultsBody.results).filter(isRecord)
        }
      }
    }
    return buyers
  } finally {
    clearTimeout(timer)
  }
}

/** 把一条真实买家记录映射为猎影输出的 buyer 结构。 */
function mapBuyerToLieying(
  buyer: Record<string, unknown>,
  fallbackCountry: string | undefined,
): { company: string; country: string; role: string; whyFit: string; contactHint: string } {
  // search-jobs 结果：真实公司数据在 buyer.company（OutScraper/Google Maps），外层 buyer.scores 为评分。
  const c = isRecord(buyer.company) ? buyer.company : buyer
  const scores = isRecord(buyer.scores) ? buyer.scores : {}
  const company = stringValue(c.name) ?? "（未命名买家）"
  const country = stringValue(c.country) ?? fallbackCountry ?? "未知"
  const city = stringValue(c.city)
  const state = stringValue(c.state)
  const category = stringValue(c.category)
  const role = category ?? "distributor"
  const rating = typeof c.rating === "number" ? c.rating : undefined
  const reviewCount = typeof c.reviewCount === "number" ? c.reviewCount : undefined
  const priority = typeof scores.priority === "number" ? scores.priority : undefined
  const locality = [city, state].filter(Boolean).join("，")
  const whyFit =
    [
      category ? `主营「${category}」` : "",
      locality ? `位于 ${locality}` : "",
      rating ? `Google 评分 ${rating}${reviewCount ? `（${reviewCount} 条评价）` : ""}` : "",
      priority ? `优先级评分 ${priority}` : "",
    ]
      .filter(Boolean)
      .join(" · ") || "Google Maps 匹配到的相关企业"

  // contactHint：优先用公司电话；否则用公司名做官网/LinkedIn 检索。
  const phone = stringValue(c.phone)
  const website = stringValue(c.website) ?? stringValue(c.site)
  const contactHint = phone
    ? `电话 ${phone}${website ? ` · 官网 ${website}` : ""}`
    : website
      ? `官网 ${website}`
      : "可据公司名做官网/LinkedIn 检索"

  return { company, country, role, whyFit, contactHint }
}

/** 猎影 OpenAI 回退：沿用原 runAgentJson，但在输出上标注 source:'openai-fallback'。 */
async function lieyingOpenAiFallback(input: {
  def: AgentDef
  run: GrowthRun
  priorOutputs: Array<{ cnName: string; name: string; output: unknown }>
  baseUrl: string
  model: string
  apiKey: string
  fetchImpl: typeof fetch
  reason: string
}): Promise<LieyingResult> {
  const { def, run, priorOutputs, baseUrl, model, apiKey, fetchImpl, reason } = input
  console.warn(`[growth-run] 猎影真实买家搜索不可用，回退 OpenAI：${reason}`)
  const userContent = buildAgentUserContent(def, run.product, priorOutputs)
  const parsed = await runAgentJson({ def, baseUrl, model, apiKey, fetchImpl, userContent })
  const output: Record<string, unknown> = { ...parsed.output, source: "openai-fallback" }
  return { output, summary: parsed.summary }
}
