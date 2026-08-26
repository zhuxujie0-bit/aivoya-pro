/**
 * Website enrichment: given a company's homepage, extract social-media links and let the configured
 * OpenAI model summarize what the company does (industry / products / buyer fit). Fills
 * Company.socialLinks (JSON) and Company.description (the AI profile). Best-effort — returns whatever
 * it can (socials without AI, or vice-versa); returns null only when the homepage can't be fetched.
 */

const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
const FETCH_TIMEOUT_MS = 12_000
const OPENAI_TIMEOUT_MS = 30_000

export interface CompanySocialLinks {
  linkedin?: string
  facebook?: string
  instagram?: string
  twitter?: string
  youtube?: string
  tiktok?: string
  xing?: string
}

export interface WebsiteEnrichment {
  socialLinks?: CompanySocialLinks
  summary?: string
}

const SOCIAL_PATTERNS: Array<{ key: keyof CompanySocialLinks; re: RegExp; requireNameMatch: boolean }> = [
  // requireNameMatch: only accept when the URL mentions a company-name token — rejects third-party
  // widgets (e.g. an embedded payment provider's socials). YouTube handles are opaque channel IDs
  // that can't name-match, so it accepts the first non-junk candidate instead.
  { key: "linkedin", re: /https?:\/\/([a-z]{2,3}\.)?linkedin\.com\/(company|in|school)\/[^\s"'<>)]+/iu, requireNameMatch: true },
  { key: "facebook", re: /https?:\/\/(www\.)?facebook\.com\/[^\s"'<>)]+/iu, requireNameMatch: true },
  { key: "instagram", re: /https?:\/\/(www\.)?instagram\.com\/[^\s"'<>)]+/iu, requireNameMatch: true },
  { key: "twitter", re: /https?:\/\/(www\.)?(twitter|x)\.com\/[^\s"'<>)]+/iu, requireNameMatch: true },
  { key: "youtube", re: /https?:\/\/(www\.)?youtube\.com\/(channel|c|user|@)[^\s"'<>)]+/iu, requireNameMatch: false },
  { key: "tiktok", re: /https?:\/\/(www\.)?tiktok\.com\/@[^\s"'<>)]+/iu, requireNameMatch: true },
  { key: "xing", re: /https?:\/\/(www\.)?xing\.com\/[^\s"'<>)]+/iu, requireNameMatch: true },
]

// Non-profile paths on social domains (privacy/share/login/intent buttons etc.) — never a company page.
const JUNK_SOCIAL_PATH = /\/(privacy|policies|policy|terms|tos|login|signup|sharer?|share|intent|dialog|help|about|home|hashtag|search|explore|app\/share|i\/|tr\/?$)/iu
const SOCIAL_STOPWORDS = new Set(["gmbh", "co", "kg", "ltd", "inc", "llc", "corp", "corporation", "company", "companies", "group", "the", "and", "und", "srl", "spa", "sarl", "bv", "gruppe", "holding", "mbh", "ohg", "ag", "se", "plc",
  "north", "south", "east", "west", "america", "americas", "mexico", "canada", "europe", "europa", "germany", "deutschland", "france", "italy", "italia", "spain", "espana", "austria", "japan", "china", "asia", "global", "worldwide", "international", "solutions", "technologies", "technology", "systems", "services", "industries", "industrie", "gmbhcokg"])

function companyTokens(name: string): string[] {
  return name.toLowerCase().split(/[^a-z0-9]+/u).filter((w) => w.length >= 3 && !SOCIAL_STOPWORDS.has(w))
}

function cleanSocialUrl(raw: string): string | null {
  const url = raw.replace(/&(amp|#0?38);/giu, "&").replace(/["'\\).,;]+$/u, "")
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const path = parsed.pathname.replace(/\/+$/u, "")
  if (path.length === 0) return null // bare social-domain root, not a company page
  if (JUNK_SOCIAL_PATH.test(path + "/")) return null
  // Facebook placeholder /profile.php is only a real page when it carries an id.
  if (/\/profile\.php$/iu.test(path) && !/\bid=\d/iu.test(parsed.search)) return null
  return url
}

function extractSocialLinks(html: string, name: string): CompanySocialLinks {
  const tokens = companyTokens(name)
  const links: CompanySocialLinks = {}
  for (const { key, re, requireNameMatch } of SOCIAL_PATTERNS) {
    const global = new RegExp(re.source, "giu")
    const candidates: string[] = []
    let match: RegExpExecArray | null
    while ((match = global.exec(html)) && candidates.length < 10) {
      let cleaned: string | null = null
      try { cleaned = cleanSocialUrl(match[0]) } catch { cleaned = null }
      if (cleaned && !candidates.includes(cleaned)) candidates.push(cleaned)
    }
    if (candidates.length === 0) continue
    const named = tokens.length ? candidates.find((u) => tokens.some((t) => u.toLowerCase().includes(t))) : undefined
    if (named) links[key] = named
    // Fall back to the first candidate when name-matching isn't required, OR when the company name
    // has no usable tokens to match on (e.g. a short acronym) — otherwise we'd drop real socials.
    else if (!requireNameMatch || tokens.length === 0) links[key] = candidates[0]!
    // else: name has tokens but none matched → likely a third-party widget → skip (precision).
  }
  return links
}

function htmlToText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&nbsp;/giu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&[a-z]+;/giu, " ")
    .replace(/\s+/gu, " ")
    .trim()
}

function metaDescription(html: string): string {
  const m = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/iu.exec(html)
    ?? /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/iu.exec(html)
  return m?.[1]?.trim() ?? ""
}

async function fetchHomepage(website: string): Promise<string | null> {
  try {
    const response = await fetch(website, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const type = response.headers.get("content-type") ?? ""
    if (type && !/text\/html|application\/xhtml/iu.test(type)) return null
    return (await response.text()).slice(0, 200_000)
  } catch {
    return null
  }
}

async function summarizeCompany(input: {
  name: string
  text: string
  env: Record<string, string | undefined>
}): Promise<string | null> {
  const apiKey = input.env.OPENAI_API_KEY
  if (!apiKey || !input.text) return null
  const baseUrl = (input.env.OPENAI_BASE_URL || "https://api.openai.com").replace(/\/+$/u, "")
  const model = input.env.OPENAI_MODEL || "gpt-4o"
  const system = "你是 B2B 采购情报分析师。根据公司官网正文，判断这家公司是做什么的。"
    + "只依据给定文本，不虚构。只输出 JSON：{\"summary\":string(中文,2-3句,说明主营业务/产品),\"industry\":string,\"products\":[string],\"buyerFit\":string(中文,一句话:作为我方潜在买家的契合点或采购角色)}。"
  const user = `公司名：${input.name}\n官网正文（截断）：\n${input.text.slice(0, 6000)}`
  try {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        max_completion_tokens: 700,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
      }),
      signal: AbortSignal.timeout(OPENAI_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const payload = await response.json() as { choices?: { message?: { content?: string } }[] }
    const content = payload.choices?.[0]?.message?.content?.trim()
    if (!content) return null
    try {
      const parsed = JSON.parse(content) as { summary?: string; industry?: string; products?: string[]; buyerFit?: string }
      const bits = [
        parsed.summary,
        parsed.industry ? `行业：${parsed.industry}` : "",
        parsed.products?.length ? `主要产品：${parsed.products.slice(0, 6).join("、")}` : "",
        parsed.buyerFit ? `采购契合：${parsed.buyerFit}` : "",
      ].filter(Boolean)
      return bits.join(" ｜ ") || null
    } catch {
      return content.slice(0, 600)
    }
  } catch {
    return null
  }
}

export async function enrichFromWebsite(input: {
  name: string
  website: string
  env: Record<string, string | undefined>
}): Promise<WebsiteEnrichment | null> {
  const html = await fetchHomepage(input.website)
  if (!html) return null
  const socialLinks = extractSocialLinks(html, input.name)
  const text = [metaDescription(html), htmlToText(html)].filter(Boolean).join(" ")
  const summary = await summarizeCompany({ name: input.name, text, env: input.env })
  const result: WebsiteEnrichment = {}
  if (Object.keys(socialLinks).length > 0) result.socialLinks = socialLinks
  if (summary) result.summary = summary
  return Object.keys(result).length > 0 ? result : null
}

/**
 * Socials-only refresh: fetch the homepage and re-extract social links WITHOUT calling the AI
 * (no cost). Returns the found links (possibly empty), or null if the homepage can't be fetched.
 * Used to overwrite/repair previously-stored socials with the tightened extraction.
 */
export async function extractSocialsFromWebsite(input: {
  name: string
  website: string
}): Promise<CompanySocialLinks | null> {
  const html = await fetchHomepage(input.website)
  if (!html) return null
  return extractSocialLinks(html, input.name)
}
