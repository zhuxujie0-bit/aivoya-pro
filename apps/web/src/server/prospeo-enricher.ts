/**
 * Prospeo company enrichment (https://api.prospeo.io/enrich-company).
 *
 * One call returns a company's domain, website, ALL social profiles (LinkedIn / X / Facebook /
 * Instagram / YouTube / Crunchbase), HQ phone, address, industry, employee count, revenue range and
 * tech stack — accurate, from Prospeo's DB. Free tier = 100 credits/month (1 credit per matched
 * company; no charge on no-match or re-enrich within 90 days), so this is for PREMIUM/targeted
 * deep-enrichment of high-value leads, not bulk.
 *
 * Auth: header `X-KEY`. Body: { data: { company_website | company_name | company_linkedin_url } }.
 */

export interface ProspeoCompanyEnrichment {
  domain?: string
  website?: string
  socialLinks?: Record<string, string>
  phone?: string
  city?: string
  state?: string
  country?: string
  address?: string
  industry?: string
  employees?: number
  revenue?: string
  /** Short firmographic line built from industry/size/revenue for Company.description. */
  description?: string
  /** Prospeo billed a credit for this call (false = free: no match or re-enrich within 90 days). */
  charged?: boolean
}

const REQUEST_TIMEOUT_MS = 30_000

function s(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

export async function enrichCompanyViaProspeo(input: {
  domain?: string
  name?: string
  linkedinUrl?: string
  env: Record<string, string | undefined>
}): Promise<ProspeoCompanyEnrichment | null> {
  const apiKey = input.env.PROSPEO_API_KEY
  if (!apiKey) return null
  const baseUrl = (input.env.PROSPEO_BASE_URL || "https://api.prospeo.io").replace(/\/+$/u, "")

  const data: Record<string, string> = {}
  if (input.domain) data.company_website = input.domain.replace(/^https?:\/\//u, "").replace(/^www\./u, "").replace(/\/.*$/u, "")
  else if (input.linkedinUrl) data.company_linkedin_url = input.linkedinUrl
  else if (input.name) data.company_name = input.name
  if (Object.keys(data).length === 0) return null

  let response: Response
  try {
    response = await fetch(`${baseUrl}/enrich-company`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-KEY": apiKey },
      body: JSON.stringify({ data }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    return null
  }
  const payload = await response.json().catch(() => null) as
    | { error?: unknown; error_code?: string; free_enrichment?: boolean; company?: Record<string, unknown> }
    | null
  if (!payload) return null
  // NO_MATCH / rate-limit / invalid → no company. Treat as "nothing found" (not an exception).
  if (!payload.company || (payload.error && payload.error !== false)) return null

  const c = payload.company
  const social: Record<string, string> = {}
  for (const [key, field] of [
    ["linkedin", "linkedin_url"], ["twitter", "twitter_url"], ["facebook", "facebook_url"],
    ["instagram", "instagram_url"], ["youtube", "youtube_url"], ["crunchbase", "crunchbase_url"],
  ] as const) {
    const v = s(c[field])
    if (v) social[key] = v
  }
  const loc = (c.location && typeof c.location === "object" ? c.location : {}) as Record<string, unknown>
  const phoneHq = (c.phone_hq && typeof c.phone_hq === "object" ? c.phone_hq : {}) as Record<string, unknown>
  const employees = typeof c.employee_count === "number" ? c.employee_count : undefined
  const industry = s(c.industry)
  const revenue = s(c.revenue_range_printed)
  const descriptionBits = [
    industry,
    employees ? `${employees} 员工` : "",
    revenue ? `营收 ${revenue}` : "",
  ].filter(Boolean)

  return {
    domain: s(c.domain),
    website: s(c.website),
    socialLinks: Object.keys(social).length ? social : undefined,
    phone: s(phoneHq.phone_hq) ?? s(phoneHq.phone_hq_international),
    city: s(loc.city),
    state: s(loc.state),
    country: s(loc.country),
    address: s(loc.raw_address),
    industry,
    employees,
    revenue,
    description: descriptionBits.length ? `【Prospeo】${descriptionBits.join(" · ")}` : undefined,
    charged: payload.free_enrichment === false,
  }
}

export interface ProspeoPersonEnrichment {
  fullName?: string
  title?: string
  linkedinUrl?: string
  email?: string
  emailStatus?: string
  mobile?: string
  companyName?: string
  companyDomain?: string
  charged?: boolean
}

/**
 * Prospeo person reveal (verified email + optional mobile). Email match = 1 credit; mobile = 10
 * credits — so mobile is opt-in (includeMobile). Use only for decision-makers you'll actually
 * contact. Match with (first+last | full_name) + company, OR a LinkedIn URL, OR an email.
 */
export async function enrichPersonViaProspeo(input: {
  firstName?: string
  lastName?: string
  fullName?: string
  linkedinUrl?: string
  email?: string
  companyName?: string
  companyDomain?: string
  includeMobile?: boolean
  env: Record<string, string | undefined>
}): Promise<ProspeoPersonEnrichment | null> {
  const apiKey = input.env.PROSPEO_API_KEY
  if (!apiKey) return null
  const baseUrl = (input.env.PROSPEO_BASE_URL || "https://api.prospeo.io").replace(/\/+$/u, "")

  const data: Record<string, string> = {}
  if (input.linkedinUrl) data.linkedin_url = input.linkedinUrl
  else if (input.email) data.email = input.email
  else {
    if (input.fullName) data.full_name = input.fullName
    if (input.firstName) data.first_name = input.firstName
    if (input.lastName) data.last_name = input.lastName
    if (input.companyDomain) data.company_website = input.companyDomain.replace(/^https?:\/\//u, "").replace(/^www\./u, "").replace(/\/.*$/u, "")
    if (input.companyName) data.company_name = input.companyName
  }
  if (Object.keys(data).length === 0) return null

  const requestBody: Record<string, unknown> = { data }
  if (input.includeMobile) { requestBody.enrich_mobile = true }

  let response: Response
  try {
    response = await fetch(`${baseUrl}/enrich-person`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-KEY": apiKey },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    return null
  }
  const payload = await response.json().catch(() => null) as
    | { error?: unknown; free_enrichment?: boolean; person?: Record<string, unknown>; company?: Record<string, unknown> }
    | null
  if (!payload || !payload.person || (payload.error && payload.error !== false)) return null
  const p = payload.person
  const emailObj = (p.email && typeof p.email === "object" ? p.email : {}) as Record<string, unknown>
  const mobileObj = (p.mobile && typeof p.mobile === "object" ? p.mobile : {}) as Record<string, unknown>
  const company = (payload.company && typeof payload.company === "object" ? payload.company : {}) as Record<string, unknown>
  return {
    fullName: s(p.full_name),
    title: s(p.current_job_title),
    linkedinUrl: s(p.linkedin_url),
    email: s(emailObj.email),
    emailStatus: s(emailObj.status),
    mobile: s(mobileObj.mobile) ?? s(mobileObj.mobile_international),
    companyName: s(company.name),
    companyDomain: s(company.domain),
    charged: payload.free_enrichment === false,
  }
}
