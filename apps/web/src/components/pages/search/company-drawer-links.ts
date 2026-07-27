const LINKEDIN_URL_PATTERN = /https?:\/\/(?:[\w-]+\.)?linkedin\.com\/[^\s,，)）]+/i

export function normalizeExternalUrl(value: string): string | null {
  const clean = value.trim()
  if (!clean || /待确认|待核验|未确认/.test(clean)) return null
  if (/^(mailto|javascript|data):/i.test(clean)) return null
  const url = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
    const normalized = parsed.toString()
    return parsed.pathname === "/" && !parsed.search && !parsed.hash ? normalized.replace(/\/$/, "") : normalized
  } catch {
    return null
  }
}

export function extractLinkedInUrl(value: string): string | null {
  const match = value.match(LINKEDIN_URL_PATTERN)
  return match?.[0] ?? null
}

export function linkedinSearchUrl(input: { name: string; company: string }): string {
  const keywords = [input.name, input.company].map((value) => value.trim()).filter(Boolean).join(" ")
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(keywords)}`
}
