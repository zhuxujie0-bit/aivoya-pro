/**
 * Free "company name → official website" lookup via public web-search HTML (no paid API).
 *
 * Primary: DuckDuckGo HTML endpoint (html.duckduckgo.com/html) — scrapable, free, returns result
 * links as `//duckduckgo.com/l/?uddg=<encoded-target>`. Fallback: Bing HTML. We take the first
 * result that isn't a directory/social/marketplace host and treat it as the official site.
 * Best-effort: returns null when nothing plausible is found (caller leaves the field empty).
 */

const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
const REQUEST_TIMEOUT_MS = 15_000

// Hosts that are never a company's own site (directories, social, marketplaces, search, data brokers).
const DIRECTORY_HOSTS: readonly string[] = [
  "linkedin.", "facebook.", "instagram.", "twitter.", "x.com", "youtube.", "tiktok.", "pinterest.",
  "wikipedia.", "wikidata.", "xing.", "kompass.", "europages.", "yellowpages", "yelp.", "indeed.",
  "glassdoor.", "crunchbase.", "bloomberg.", "dnb.com", "dun", "zoominfo.", "apollo.io", "pitchbook.",
  "wlw.de", "dastelefonbuch.", "cylex", "northdata.", "companieshouse", "opencorporates.",
  "amazon.", "ebay.", "alibaba.", "made-in-china.", "google.", "bing.", "duckduckgo.", "maps.",
  "trustpilot.", "gelbeseiten.", "11880.", "meinprospekt.", "yandex.", "baidu.", "reddit.",
  "manta.", "bbb.org", "thomasnet.", "importyeti.", "panjiva.", "tradewheel.", "exporthub.",
]

function isDirectoryHost(host: string): boolean {
  const h = host.toLowerCase()
  return DIRECTORY_HOSTS.some((d) => h.includes(d))
}

// Generic business words that must never become a bare single-word domain guess (too collision-prone).
const GENERIC_STEMS: ReadonlySet<string> = new Set([
  "corporation", "precision", "solutions", "international", "technologies", "technology", "industries",
  "industrial", "systems", "services", "global", "engineering", "manufacturing", "automotive",
  "components", "products", "company", "holding", "mechanical", "electric", "electronics", "metal",
  "plastics", "fahrzeugtechnik", "logistics", "trading", "commercial", "national",
])

function hostFromUrl(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./iu, "").toLowerCase()
  } catch {
    return null
  }
}

/** Meaningful lowercase tokens (letters, length ≥ 4) from a company name, minus legal-form/country noise. */
function nameTokens(name: string): string[] {
  const stop = new Set([
    "gmbh", "co", "kg", "ltd", "inc", "llc", "corp", "company", "group", "the", "and", "und", "srl",
    "spa", "sarl", "bv", "gruppe", "holding", "international", "technologies", "technology", "industries",
    "industrie", "germany", "deutschland", "france", "italy", "italia", "spain", "espana", "austria",
    "schweiz", "switzerland", "japan", "china", "usa", "america", "poland", "polska", "mexico", "czech",
    "europe", "europa", "global", "worldwide",
  ])
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((w) => w.length >= 4 && !stop.has(w))
}

async function fetchSerpUrls(searchUrl: string): Promise<string[]> {
  let response: Response
  try {
    response = await fetch(searchUrl, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    return []
  }
  if (!response.ok) return []
  const html = await response.text()
  const urls: string[] = []
  // DuckDuckGo redirect links: uddg=<encoded target>
  const ddg = /uddg=([^"&]+)/gu
  let m: RegExpExecArray | null
  while ((m = ddg.exec(html))) {
    try {
      const decoded = decodeURIComponent(m[1]!)
      if (/^https?:\/\//iu.test(decoded)) urls.push(decoded)
    } catch { /* skip */ }
  }
  // Bing / generic: direct result hrefs
  if (urls.length === 0) {
    const href = /<a[^>]+href="(https?:\/\/[^"]+)"/giu
    while ((m = href.exec(html))) urls.push(m[1]!)
  }
  return urls
}

export async function findCompanyWebsite(input: {
  name: string
  country?: string
}): Promise<{ domain: string; website: string } | null> {
  const query = [input.name, input.country].filter(Boolean).join(" ").trim()
  if (!query) return null
  const tokens = nameTokens(input.name)

  // Strategy 1 — free web search (works when not rate-limited/blocked).
  let urls = await fetchSerpUrls(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`)
  if (urls.length === 0) {
    urls = await fetchSerpUrls(`https://www.bing.com/search?q=${encodeURIComponent(query)}`)
  }
  const candidates: string[] = []
  for (const url of urls) {
    const host = hostFromUrl(url)
    if (!host || !host.includes(".") || isDirectoryHost(host)) continue
    candidates.push(host)
  }
  if (candidates.length > 0) {
    const matched = candidates.find((host) => tokens.some((t) => host.replace(/[.-]/gu, "").includes(t)))
    const host = matched ?? candidates[0]!
    return { domain: host, website: `https://${host}` }
  }

  // Strategy 2 — guess likely domains from the name and verify the live page mentions the company.
  // Free, no search engine, so it isn't rate-limited. Requires a name-token match on the page to
  // avoid parked/squatter domains.
  for (const domain of candidateDomains(input.name, input.country)) {
    if (await verifyDomain(domain, tokens)) return { domain, website: `https://${domain}` }
  }
  return null
}

// country → common ccTLD(s) for domain guessing.
const COUNTRY_TLDS: Record<string, string[]> = {
  germany: ["de"], deutschland: ["de"], de: ["de"],
  austria: ["at"], switzerland: ["ch"], france: ["fr"], italy: ["it"], spain: ["es"],
  netherlands: ["nl"], belgium: ["be"], poland: ["pl"], "czech republic": ["cz"], czechia: ["cz"],
  "united kingdom": ["co.uk", "uk"], uk: ["co.uk"], sweden: ["se"], denmark: ["dk"], norway: ["no"],
  finland: ["fi"], portugal: ["pt"], turkey: ["com.tr"], mexico: ["com.mx"], brazil: ["com.br"],
  japan: ["co.jp", "jp"], china: ["com.cn", "cn"], india: ["in", "co.in"],
  "united states": ["com"], usa: ["com"], canada: ["ca", "com"],
}

function candidateDomains(name: string, country: string | undefined): string[] {
  const tokens = nameTokens(name)
  if (tokens.length === 0) return []
  const cc = COUNTRY_TLDS[(country ?? "").trim().toLowerCase()] ?? []
  const tlds = [...new Set([...cc, "com", "de"])].slice(0, 3)
  const stems = new Set<string>()
  stems.add(tokens.join(""))
  stems.add(tokens.join("-"))
  stems.add(tokens.slice(0, 2).join(""))
  stems.add(tokens.slice(0, 2).join("-"))
  // Bare single-word domain only when that word is distinctive (≥7 chars) AND not a generic
  // business word — avoids guessing "precision"→precision.com or "corporation"→corporation.com.
  if (tokens[0]!.length >= 7 && !GENERIC_STEMS.has(tokens[0]!)) stems.add(tokens[0]!)
  const domains: string[] = []
  for (const stem of stems) {
    if (stem.length < 3) continue
    for (const tld of tlds) domains.push(`${stem}.${tld}`)
  }
  return [...new Set(domains)].slice(0, 10)
}

async function verifyDomain(domain: string, tokens: string[]): Promise<boolean> {
  let response: Response
  try {
    response = await fetch(`https://${domain}`, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(8_000),
    })
  } catch {
    return false
  }
  if (!response.ok) return false
  let html: string
  try {
    html = (await response.text()).toLowerCase().slice(0, 30_000)
  } catch {
    return false
  }
  if (/domain (is )?for sale|parked (free|domain)|buy this domain|godaddy\.com\/domainsearch|sedoparking/u.test(html)) return false
  // Confidence: the live page mentions the company's most distinctive (longest) token. Candidate
  // domains are already built from distinctive name stems, so this is enough to reject parked pages
  // and wrong-brand collisions without over-rejecting real sites.
  const longest = [...tokens].sort((a, b) => b.length - a.length)[0]
  return Boolean(longest) && longest!.length >= 5 && html.includes(longest!)
}

