import { randomUUID } from "node:crypto"
import type {
  CompanyRecord,
  CompanySocialLinks,
  CompanyTradeStats,
  ContactRecord,
  LeadEvidence,
  LeadIntelligence,
  LeadRecord,
  LeadScores,
  ProviderUsageEntry,
  SearchJobInput,
  SearchLeadResult,
  SearchLeadsServerContext,
  SearchLeadsServerEnv,
  SearchSource,
  VerificationResult,
  VerificationStatus,
} from "./contracts"
import { SearchLeadProviderError } from "./providers-discovery"
import { companyIdentityMatches } from "./routes"
import {
  apolloVerificationStatus,
  arrayOfStrings,
  arrayValue,
  categoryForStatus,
  clampInt,
  clampScore,
  cleanString,
  failedSource,
  firstString,
  normalizeDomain,
  normalizeName,
  normalizeProviderName,
  normalizeUrl,
  numberValue,
  providerError,
  readRequestId,
  recordValue,
  retryableStatus,
  safeJson,
  stableHash,
  uniqueStrings,
  unwrapRows,
  usageEntry,
  zeroBounceErrorCategory,
  zeroBounceStatus,
} from "./shared"

type EnrichmentContact = Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">

type CompanyEnrichmentProfile = {
  domain?: string
  website?: string
  socialLinks?: CompanySocialLinks
  employees?: number
  revenue?: string
  industry?: string
  foundedYear?: number
  description?: string
}

type LeadEnrichmentResult = {
  contacts: Array<{ contact: EnrichmentContact; source?: SearchSource }>
  companyProfile?: CompanyEnrichmentProfile
  sources: SearchSource[]
  usage: ProviderUsageEntry[]
}

const PDL_PERSON_SEARCH_URL = "https://api.peopledatalabs.com/v5/person/search"
const DEFAULT_PDL_MAX_CONTACTS_PER_COMPANY = 3
const DEFAULT_PDL_MAX_COMPANIES_PER_SEARCH = 10
const PDL_BUYER_TITLE_TERMS = ["purchasing", "procurement", "sourcing", "supply chain", "import", "owner", "president"]

export function createLeadEnrichmentProvider(context: SearchLeadsServerContext) {
  const configuredProvider = normalizeProviderName(context.env.LEAD_ENRICHMENT_PROVIDER, "manual")
  const apolloProvider = createApolloProvider(context)
  const peopleDataLabsProvider = createPeopleDataLabsProvider(context)

  return {
    async enrich(company: CompanyRecord, input: SearchJobInput, jobId: string): Promise<LeadEnrichmentResult> {
      const apollo = configuredProvider === "apollo"
        ? await apolloProvider.enrich(company, input, jobId)
        : undefined
      const apolloContact = apollo?.contact
      const sources = apollo?.source ? [apollo.source] : []
      const usage = apollo?.usage ? [apollo.usage] : []
      const shouldUsePeopleDataLabs = configuredProvider === "peopledatalabs"
        || (configuredProvider === "apollo" && (!apolloContact || !apolloContact.email))

      if (shouldUsePeopleDataLabs) {
        const pdl = await peopleDataLabsProvider.enrich(company, jobId).catch((error: unknown): Awaited<ReturnType<typeof peopleDataLabsProvider.enrich>> => {
          // An optional email lookup must not discard a contact already retrieved.
          if (!apolloContact) throw error
          const requestId = error instanceof SearchLeadProviderError ? error.requestId : undefined
          const id = requestId || randomUUID()
          sources.push({
            id: `source-pdl-failure:${id}`, providerId: 'peopledatalabs', operation: 'person_search',
            mode: 'live', status: 'failed', capturedAt: context.now(), requestId: id,
            license: 'Contact lookup failed; previously retrieved contact data retained.',
            error: providerError('peopledatalabs', error instanceof SearchLeadProviderError ? error.category : 'provider_unavailable', 'Secondary contact lookup failed.', true),
          })
          usage.push(usageEntry({ providerId: 'peopledatalabs', operation: 'person_search', status: 'failed', totalCallCount: 1, newCallCount: 1, credits: 0, requestId: id, searchJobId: jobId, now: context.now() }))
          return { contacts: [] }
        })
        if (pdl.source) sources.push(pdl.source)
        if (pdl.usage) usage.push(pdl.usage)
        if (pdl.contacts.length > 0) {
          return {
            contacts: pdl.contacts.map((contact) => ({ contact, source: pdl.source })),
            companyProfile: apollo?.companyProfile ?? pdl.companyProfile,
            sources,
            usage,
          }
        }
      }

      return {
        contacts: apolloContact ? [{ contact: apolloContact, source: apollo?.source }] : [],
        companyProfile: apollo?.companyProfile,
        sources,
        usage,
      }
    },
  }
}

function createPeopleDataLabsProvider(context: SearchLeadsServerContext) {
  let remainingCompanyCalls = clampInt(
    numberValue(context.env.PEOPLEDATALABS_MAX_COMPANIES_PER_SEARCH) ?? DEFAULT_PDL_MAX_COMPANIES_PER_SEARCH,
    1,
    DEFAULT_PDL_MAX_COMPANIES_PER_SEARCH,
  )

  return {
    async enrich(company: CompanyRecord, jobId: string): Promise<{
      contacts: EnrichmentContact[]
      companyProfile?: CompanyEnrichmentProfile
      source?: SearchSource
      usage?: ProviderUsageEntry
    }> {
      const configuredProvider = normalizeProviderName(context.env.LEAD_ENRICHMENT_PROVIDER, "manual")
      const apiKey = cleanString(context.env.PEOPLEDATALABS_API_KEY)
      if (configuredProvider !== "apollo" && configuredProvider !== "peopledatalabs") return { contacts: [] }
      if (!apiKey) {
        return configuredProvider === "peopledatalabs"
          ? { contacts: [], source: failedSource("peopledatalabs", "person_search", "missing_config", jobId, context) }
          : { contacts: [] }
      }
      if (remainingCompanyCalls <= 0) return { contacts: [] }
      if (!context.fetch) throw new SearchLeadProviderError(providerError("peopledatalabs", "provider_unavailable", "No server-side fetch implementation is available.", true))

      remainingCompanyCalls -= 1
      const maxContacts = clampInt(
        numberValue(context.env.PEOPLEDATALABS_MAX_CONTACTS_PER_COMPANY) ?? DEFAULT_PDL_MAX_CONTACTS_PER_COMPANY,
        1,
        10,
      )
      const response = await context.fetch(PDL_PERSON_SEARCH_URL, {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json",
          "X-Api-Key": apiKey,
        },
        body: JSON.stringify({
          size: maxContacts,
          dataset: "email",
          titlecase: true,
          query: buildPeopleDataLabsContactQuery(company),
        }),
      })
      const payload = await safeJson(response)
      const requestId = readRequestId(response) ?? `pdl-${stableHash(`${jobId}:${company.id}`)}`
      if (!response.ok && response.status !== 404) {
        throw new SearchLeadProviderError(providerError("peopledatalabs", categoryForStatus(response.status), `People Data Labs person search returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))
      }

      // PDL uses 404 for a successful search with no matching records.
      const persons = response.status === 404 ? [] : arrayValue(recordValue(payload).data).map(recordValue)
      const matchedPersons = persons.filter(person => companyIdentityMatches(company, {
        name: firstString(person, ['job_company_name']),
        website: firstString(person, ['job_company_website']),
        country: firstString(person, ['job_company_location_country']),
      }))
      const contacts = matchedPersons
        .map((person) => normalizePeopleDataLabsContact(person, company))
        .filter((contact): contact is EnrichmentContact => Boolean(contact))
        .slice(0, maxContacts)
      const pdlCompanyWebsite = matchedPersons.map((person) => firstString(person, ["job_company_website"])).find(Boolean)
      const companyProfile: CompanyEnrichmentProfile | undefined = pdlCompanyWebsite
        ? { domain: normalizeDomain(pdlCompanyWebsite), website: normalizeUrl(pdlCompanyWebsite) }
        : undefined
      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:peopledatalabs:${requestId}:${company.id}`)}`,
        providerId: "peopledatalabs",
        operation: "person_search",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "People Data Labs person-search response; retain normalized contact fields according to provider agreement.",
      }
      return {
        contacts,
        companyProfile,
        source,
        usage: usageEntry({
          providerId: "peopledatalabs",
          operation: "person_search",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          credits: contacts.length,
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

function buildPeopleDataLabsContactQuery(company: CompanyRecord) {
  return {
    bool: {
      must: [
        { match_phrase: { job_company_name: company.name } },
        {
          bool: {
            // A should-only nested bool already requires one match; PDL rejects
            // Elasticsearch's explicit minimum_should_match option.
            should: PDL_BUYER_TITLE_TERMS.map((term) => ({ match_phrase: { job_title: term } })),
          },
        },
      ],
    },
  }
}

function normalizePeopleDataLabsContact(person: Record<string, unknown>, company: CompanyRecord): EnrichmentContact | undefined {
  const companyName = firstString(person, ["job_company_name"])
  if (!companyName || normalizeName(companyName) !== company.normalizedName) return undefined
  const fullName = firstString(person, ["full_name", "name"])
  const email = firstString(person, ["work_email", "email"]) || arrayOfStrings(person.emails)[0] || ""
  if (!fullName && !email) return undefined
  return {
    fullName,
    title: firstString(person, ["job_title", "title"]),
    email,
    phone: firstString(person, ["phone", "mobile_phone"]) || arrayOfStrings(person.phone_numbers)[0],
    linkedinUrl: firstString(person, ["linkedin_url"]),
    verificationStatus: "unknown",
  }
}

function createApolloProvider(context: SearchLeadsServerContext) {
  return {
    async enrich(company: CompanyRecord, _input: SearchJobInput, jobId: string): Promise<{
      contact?: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">
      companyProfile?: CompanyEnrichmentProfile
      source?: SearchSource
      usage?: ProviderUsageEntry
    }> {
      const provider = normalizeProviderName(context.env.LEAD_ENRICHMENT_PROVIDER, "manual")
      if (provider !== "apollo") return {}
      const apiKey = cleanString(context.env.APOLLO_API_KEY)
      if (!apiKey) return { source: failedSource("apollo", "contact_enrichment", "missing_config", jobId, context) }
      if (!context.fetch) throw new SearchLeadProviderError(providerError("apollo", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const url = new URL("https://api.apollo.io/api/v1/mixed_people/api_search")
      if (company.domain) {
        url.searchParams.append("q_organization_domains_list[]", company.domain)
      } else {
        url.searchParams.set("q_keywords", company.name)
      }
      for (const title of [
        "Purchasing Manager",
        "Procurement Manager",
        "Sourcing Manager",
        "Supply Chain Manager",
        "Import Manager",
        "Owner",
        "President",
      ]) {
        url.searchParams.append("person_titles[]", title)
      }
      url.searchParams.set("per_page", "5")
      url.searchParams.set("page", "1")
      const response = await context.fetch(url, {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "x-api-key": apiKey,
        },
      })
      const requestId = readRequestId(response) ?? `apollo-${stableHash(`${jobId}:${company.id}`)}`
      const payload = await safeJson(response)
      if (!response.ok) throw new SearchLeadProviderError(providerError("apollo", categoryForStatus(response.status), `Apollo people search returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))
      const selectedPerson = selectApolloPerson(payload, company)
      let contact = normalizeApolloContact(payload, company)
      let companyProfile = normalizeApolloOrganizationProfile(selectedPerson)
      let totalCallCount = 1
      let requestIds = requestId

      if (contact && shouldEnrichApolloPerson(context.env, contact)) {
        const enriched = await enrichApolloPerson({
          apiKey,
          company,
          contact,
          person: selectedPerson,
          jobId,
          context,
        })
        if (enriched) {
          contact = mergeApolloContact(contact, enriched.contact)
          if (enriched.companyProfile) companyProfile = {
            ...companyProfile,
            ...Object.fromEntries(Object.entries(enriched.companyProfile).filter(([, value]) => value !== undefined && value !== '')),
          }
          totalCallCount += 1
          requestIds = `${requestIds},${enriched.requestId}`
        }
      }
      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:apollo:${requestIds}:${company.id}`)}`,
        providerId: "apollo",
        operation: "contact_enrichment",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId: requestIds,
        license: "Apollo contact enrichment response; use according to provider terms.",
      }
      return {
        source,
        contact,
        companyProfile,
        usage: usageEntry({
          providerId: "apollo",
          operation: "contact_enrichment",
          status: "completed",
          totalCallCount,
          newCallCount: totalCallCount,
          cachedCallCount: 0,
          credits: contact?.email ? 1 : 0,
          requestId: requestIds,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

function createEmailVerifier(context: SearchLeadsServerContext) {
  return {
    async verify(leadId: string, email: string): Promise<{
      source: SearchSource
      verification: VerificationResult
      usage: ProviderUsageEntry
    }> {
      const provider = normalizeProviderName(context.env.EMAIL_VERIFICATION_PROVIDER, "manual")
      if (provider !== "zerobounce") {
        throw new SearchLeadProviderError(providerError("email-verifier", "missing_config", "No live email verification provider is configured.", false))
      }
      const apiKey = cleanString(context.env.ZEROBOUNCE_API_KEY) || cleanString(context.env.EMAIL_VERIFIER_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("zerobounce", "missing_config", "ZeroBounce API key is required for email verification.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("zerobounce", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const url = new URL("https://api.zerobounce.net/v2/validate")
      url.searchParams.set("api_key", apiKey)
      url.searchParams.set("email", email)
      const response = await context.fetch(url)
      const requestId = readRequestId(response) ?? `verify-${stableHash(`${leadId}:${email}`)}`
      const payload = recordValue(await safeJson(response))
      if (!response.ok) throw new SearchLeadProviderError(providerError("zerobounce", categoryForStatus(response.status), `Email verifier returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))
      const providerMessage = cleanString(payload.error)
      if (providerMessage) {
        throw new SearchLeadProviderError(providerError("zerobounce", zeroBounceErrorCategory(providerMessage), providerMessage, false, undefined, requestId))
      }
      const source: SearchSource = {
        id: `source-${stableHash(`${leadId}:zerobounce:${requestId}`)}`,
        providerId: "zerobounce",
        operation: "email_verification",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Email verification result from configured verifier.",
      }
      const verification: VerificationResult = {
        id: `verification-${stableHash(`${leadId}:${email}:${requestId}`)}`,
        leadId,
        providerId: "zerobounce",
        channel: "email",
        status: zeroBounceStatus(cleanString(payload.status)),
        capturedAt: context.now(),
        sourceId: source.id,
      }
      return {
        source,
        verification,
        usage: usageEntry({
          providerId: "zerobounce",
          operation: "email_verification",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          requestId,
          now: context.now(),
        }),
      }
    },
  }
}

export async function verifySearchContactEmail(input: {
  leadKey: string
  email: string
  context: SearchLeadsServerContext
}): Promise<{
  source?: SearchSource
  verification?: VerificationResult
  usage?: ProviderUsageEntry
  status?: VerificationStatus
} | undefined> {
  const provider = normalizeProviderName(input.context.env.EMAIL_VERIFICATION_PROVIDER, "manual")
  if (provider !== "zerobounce") return undefined
  const verifier = createEmailVerifier(input.context)
  const result = await verifier.verify(`search-result-${stableHash(input.leadKey)}`, input.email)
  return {
    source: result.source,
    verification: result.verification,
    usage: result.usage,
    status: result.verification.status,
  }
}

export function normalizeOutscraperCompanies(payload: unknown): Array<Omit<CompanyRecord, "id" | "createdAt" | "updatedAt" | "sourceIds">> {
  return unwrapRows(payload).map((raw) => {
    const row = recordValue(raw)
    const name = firstString(row, ["name", "company_name", "business_name", "title", "display_name"])
    const website = firstString(row, ["site", "website", "domain", "company_domain"])
    const normalizedName = normalizeName(name)
    return {
      name,
      normalizedName,
      domain: normalizeDomain(website),
      website: normalizeUrl(website),
      phone: firstString(row, ["phone", "phone_1", "business_phone"]),
      address: firstString(row, ["full_address", "address"]),
      country: firstString(row, ["country"]),
      state: firstString(row, ["state", "region"]),
      city: firstString(row, ["city"]),
      category: firstString(row, ["type", "category", "subtypes"]),
      rating: numberValue(row.rating),
      reviewCount: numberValue(row.reviews) ?? numberValue(row.review_count),
      socialLinks: compactSocialLinks({
        linkedin: firstString(row, ["linkedin", "linkedin_url"]),
        facebook: firstString(row, ["facebook", "facebook_url"]),
        twitter: firstString(row, ["twitter", "twitter_url"]),
        instagram: firstString(row, ["instagram", "instagram_url"]),
        youtube: firstString(row, ["youtube", "youtube_url"]),
        tiktok: firstString(row, ["tiktok", "tiktok_url"]),
      }),
    }
  }).filter((company) => company.name)
}

function normalizeApolloContact(payload: unknown, company: CompanyRecord): Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId"> | undefined {
  const first = selectApolloPerson(payload, company)
  if (!first) return undefined
  const org = recordValue(first.organization)
  const rawEmail = firstString(first, ["email"])
  const email = /email_not_unlocked|not_unlocked/i.test(rawEmail) ? "" : rawEmail
  return {
    fullName: firstString(first, ["name"]) || [firstString(first, ["first_name"]), firstString(first, ["last_name"])].filter(Boolean).join(" "),
    title: firstString(first, ["title"]),
    email,
    phone: firstString(first, ["phone", "mobile_phone", "sanitized_phone"]) || firstString(org, ["phone", "primary_phone"]),
    linkedinUrl: firstString(first, ["linkedin_url"]),
    verificationStatus: apolloVerificationStatus(firstString(first, ["email_status"]), email),
  }
}

/**
 * Opt-in: Outscraper's "Emails & Contacts" enrichment (domains_service) crawls each
 * business website for emails and social links (facebook/instagram/linkedin/twitter/
 * youtube/tiktok). It bills extra credits per record, so it stays off by default.
 */
export function applyOutscraperContactsEnrichment(url: URL, env: SearchLeadsServerEnv): void {
  if (normalizeProviderName(env.OUTSCRAPER_CONTACTS_ENRICHMENT, "") !== "true") return
  url.searchParams.set("enrichment", "domains_service")
  const fields = url.searchParams.get("fields")
  url.searchParams.set("fields", `${fields},email_1,facebook,instagram,linkedin,twitter,youtube,tiktok`)
}

export function normalizeApolloOrganizationProfile(person: Record<string, unknown> | undefined): CompanyEnrichmentProfile | undefined {
  if (!person) return undefined
  const org = recordValue(person.organization)
  const domain = normalizeDomain(firstString(org, ["primary_domain", "domain", "website_url"]))
  const website = normalizeUrl(firstString(org, ["website_url"]) || domain)
  const socialLinks = compactSocialLinks({
    linkedin: firstString(org, ["linkedin_url"]),
    facebook: firstString(org, ["facebook_url"]),
    twitter: firstString(org, ["twitter_url"]),
  })
  const employees = numberValue(org.estimated_num_employees) || numberValue(org.organization_num_employees) || undefined
  const revenue = cleanString(firstString(org, ["organization_revenue_printed", "annual_revenue_printed"]))
    || formatApolloRevenue(numberValue(org.annual_revenue) ?? numberValue(org.organization_revenue))
  const industry = cleanString(firstString(org, ["industry"]))
  const foundedYear = numberValue(org.founded_year) || undefined
  const description = cleanString(firstString(org, ["short_description", "seo_description"]))
  if (!domain && !website && !socialLinks && !employees && !revenue && !industry && !foundedYear && !description) return undefined
  return {
    domain,
    website,
    socialLinks,
    employees,
    revenue: revenue || undefined,
    industry: industry || undefined,
    foundedYear,
    description: description || undefined,
  }
}

function formatApolloRevenue(value: number | undefined): string {
  if (!value || value <= 0) return ""
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B`
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`
  if (value >= 1_000) return `$${Math.round(value / 1_000)}K`
  return `$${value}`
}

export function compactSocialLinks(input: CompanySocialLinks): CompanySocialLinks | undefined {
  const entries = Object.entries(input).filter(([, value]) => Boolean(cleanString(value)))
  return entries.length > 0 ? Object.fromEntries(entries.map(([key, value]) => [key, cleanString(value)])) : undefined
}

const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "aol.com", "icloud.com", "live.com", "msn.com",
  "gmx.com", "proton.me", "protonmail.com", "yandex.com", "qq.com", "163.com", "126.com", "foxmail.com",
])

export function applyCompanyEnrichmentProfile(company: CompanyRecord, profile: CompanyEnrichmentProfile | undefined): CompanyRecord {
  if (!profile) return company
  const socialLinks = compactSocialLinks({ ...profile.socialLinks, ...company.socialLinks })
  return {
    ...company,
    domain: company.domain || profile.domain,
    website: company.website || profile.website || normalizeUrl(profile.domain),
    socialLinks,
    employees: company.employees ?? profile.employees,
    revenue: company.revenue || profile.revenue,
    industry: company.industry || profile.industry,
    foundedYear: company.foundedYear ?? profile.foundedYear,
    description: company.description || profile.description,
  }
}

export function backfillCompanyDomainFromEmail(company: CompanyRecord, email: string | undefined): CompanyRecord {
  if (company.website || company.domain) return company
  const domain = normalizeDomain(cleanString(email).split("@")[1])
  if (!domain || FREE_EMAIL_DOMAINS.has(domain)) return company
  return { ...company, domain, website: normalizeUrl(domain) }
}

function selectApolloPerson(payload: unknown, company: CompanyRecord): Record<string, unknown> | undefined {
  const people = arrayValue(recordValue(payload).people)
  return people.map(recordValue).find((person) => {
    const org = recordValue(person.organization)
    return companyIdentityMatches(company, { name: firstString(org, ['name']), domain: firstString(org, ['primary_domain', 'domain', 'website_url']), country: firstString(org, ['country']) })
  })
}

function shouldEnrichApolloPerson(
  env: SearchLeadsServerEnv,
  contact: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">,
): boolean {
  if (normalizeProviderName(env.APOLLO_ENABLE_PERSON_ENRICHMENT, "") !== "true") return false
  return !contact.email
}

async function enrichApolloPerson(input: {
  apiKey: string
  company: CompanyRecord
  contact: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">
  person: Record<string, unknown> | undefined
  jobId: string
  context: SearchLeadsServerContext
}): Promise<{
  contact: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">
  companyProfile?: CompanyEnrichmentProfile
  requestId: string
} | undefined> {
  if (!input.context.fetch) return undefined
  const url = new URL("https://api.apollo.io/api/v1/people/match")
  const personId = firstString(recordValue(input.person), ["id"])
  if (personId) url.searchParams.set("id", personId)
  if (input.company.domain) url.searchParams.set("domain", input.company.domain)
  if (input.company.name) url.searchParams.set("organization_name", input.company.name)
  if (input.contact.fullName) url.searchParams.set("name", input.contact.fullName)
  if (input.contact.linkedinUrl) url.searchParams.set("linkedin_url", input.contact.linkedinUrl)
  url.searchParams.set("reveal_personal_emails", "false")
  url.searchParams.set("reveal_phone_number", "false")

  const response = await input.context.fetch(url, {
    method: "POST",
    headers: {
      "Accept": "application/json",
      "x-api-key": input.apiKey,
    },
  })
  const payload = await safeJson(response)
  const requestId = readRequestId(response) ?? firstString(recordValue(payload), ["id"]) ?? `apollo-match-${stableHash(`${input.jobId}:${input.company.id}:${input.contact.fullName}`)}`
  if (!response.ok) return undefined
  const person = recordValue(recordValue(payload).person)
  const org = recordValue(person.organization)
  const hasOrganization = Object.keys(org).length > 0
  const samePerson = Boolean(personId && firstString(person, ['id']) === personId)
  if (hasOrganization ? !selectApolloPerson({ people: [person] }, input.company) : !samePerson) return { contact: input.contact, requestId }
  const enriched = normalizeApolloMatchedContact(payload)
  if (!enriched) return { contact: input.contact, requestId }
  return { contact: enriched, companyProfile: normalizeApolloOrganizationProfile(person), requestId }
}

function normalizeApolloMatchedContact(payload: unknown): Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId"> | undefined {
  const root = recordValue(payload)
  const person = recordValue(root.person)
  const rawEmail = firstString(person, ["email"])
  const email = /email_not_unlocked|not_unlocked/i.test(rawEmail) ? "" : rawEmail
  const fullName = firstString(person, ["name"]) || [firstString(person, ["first_name"]), firstString(person, ["last_name"])].filter(Boolean).join(" ")
  if (!fullName && !email) return undefined
  return {
    fullName,
    title: firstString(person, ["title"]),
    email,
    phone: firstString(person, ["phone", "mobile_phone", "sanitized_phone"]),
    linkedinUrl: firstString(person, ["linkedin_url"]),
    verificationStatus: apolloVerificationStatus(firstString(person, ["email_status"]), email),
  }
}

function mergeApolloContact(
  base: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">,
  enriched: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">,
): Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId"> {
  return {
    fullName: enriched.fullName || base.fullName,
    title: enriched.title || base.title,
    email: enriched.email || base.email,
    phone: enriched.phone || base.phone,
    linkedinUrl: enriched.linkedinUrl || base.linkedinUrl,
    verificationStatus: enriched.email ? enriched.verificationStatus : base.verificationStatus,
  }
}

function importYetiTradeClaim(stats: CompanyTradeStats | undefined): string {
  if (!stats) return ""
  const parts: string[] = []
  if (stats.shipments) parts.push(`${stats.shipments.toLocaleString("en-US")} total US import shipments on record`)
  if (stats.matchedShipments) parts.push(`${stats.matchedShipments} matching this product category`)
  if (stats.products?.length) parts.push(`top imported goods: ${stats.products.slice(0, 3).join(", ")}`)
  if (stats.originPorts?.length) parts.push(`shipped from ${stats.originPorts.slice(0, 3).join(", ")}`)
  if (stats.hsCodes?.length) parts.push(`HS codes ${stats.hsCodes.slice(0, 3).join(", ")}`)
  if (!parts.length) return ""
  return `Customs data shows ${parts.join("; ")}.`
}

export function buildSearchEvidence(input: {
  company: CompanyRecord
  contact?: ContactRecord
  discoverySource: SearchSource
  verificationSource?: SearchSource
  enrichmentSource?: SearchSource
  emailVerificationSource?: SearchSource
  emailVerificationStatus?: VerificationStatus
  now: string
}): LeadEvidence[] {
  const items: LeadEvidence[] = [{
    id: `evidence-${stableHash(`${input.company.id}:${input.discoverySource.id}:discovery`)}`,
    companyId: input.company.id,
    providerId: input.discoverySource.providerId,
    sourceId: input.discoverySource.id,
    claim: input.discoverySource.providerId === "importyeti"
      ? [
        `${input.company.name} appears in US customs import records for the requested product category.`,
        importYetiTradeClaim(input.company.tradeStats),
      ].filter(Boolean).join(" ")
      : `${input.company.name} was found as a business matching the search location and category.`,
    capturedAt: input.now,
    confidence: input.discoverySource.providerId === "importyeti" ? 0.82 : 0.72,
    license: input.discoverySource.license,
  }]
  if (input.verificationSource && input.verificationSource.status === "completed") {
    items.push({
      id: `evidence-${stableHash(`${input.company.id}:${input.verificationSource.id}:business-verification`)}`,
      companyId: input.company.id,
      providerId: input.verificationSource.providerId,
      sourceId: input.verificationSource.id,
      claim: [
        `${input.company.name} has a matching public business profile.`,
        input.company.website ? "Website/domain was confirmed or improved." : "",
        input.company.phone ? "Public phone was found." : "",
        [input.company.city, input.company.state, input.company.country].filter(Boolean).length ? `Location resolved to ${[input.company.city, input.company.state, input.company.country].filter(Boolean).join(", ")}.` : "",
      ].filter(Boolean).join(" "),
      capturedAt: input.now,
      confidence: 0.78,
      license: input.verificationSource.license,
    })
  }
  if (input.contact && input.enrichmentSource) {
    items.push({
      id: `evidence-${stableHash(`${input.contact.id}:${input.enrichmentSource.id}:contact-enrichment`)}`,
      companyId: input.company.id,
      contactId: input.contact.id,
      providerId: input.enrichmentSource.providerId,
      sourceId: input.enrichmentSource.id,
      claim: `${input.contact.fullName} appears as ${input.contact.title || "a contact"} for ${input.company.name}.`,
      capturedAt: input.now,
      confidence: input.contact.email ? 0.78 : 0.62,
      license: input.enrichmentSource.license,
    })
  }
  if (input.contact && input.emailVerificationSource && input.emailVerificationStatus) {
    items.push({
      id: `evidence-${stableHash(`${input.contact.id}:${input.emailVerificationSource.id}:email-verification`)}`,
      companyId: input.company.id,
      contactId: input.contact.id,
      providerId: input.emailVerificationSource.providerId,
      sourceId: input.emailVerificationSource.id,
      claim: `${input.contact.email || "Contact email"} verification status is ${input.emailVerificationStatus}.`,
      capturedAt: input.now,
      confidence: input.emailVerificationStatus === "verified" ? 0.86 : 0.58,
      license: input.emailVerificationSource.license,
    })
  }
  return items
}

export function scoreLeadCandidate(input: {
  company: CompanyRecord
  contact?: ContactRecord
  evidence: LeadEvidence[]
  /** Search intent — drives relevance so the best-matching, most-established buyers rank first. */
  search?: { query?: string; industryKeywords?: string[]; country?: string }
}): LeadScores {
  const company = input.company
  // credibility — legitimacy + reachability
  const credibility = clampScore(
    24 +
    (company.website || company.domain ? 18 : 0) +
    (company.phone ? 14 : 0) +
    (company.description ? 8 : 0) +
    (input.contact?.email ? 14 : 0) +
    (input.contact?.verificationStatus === "verified" ? 12 : 0) +
    Math.min(12, input.evidence.length * 5),
  )
  // maturity — company scale + establishment (uses real Apollo signals: employees, founded year)
  const emp = company.employees ?? 0
  const sizeScore = emp >= 1000 ? 30 : emp >= 200 ? 25 : emp >= 50 ? 19 : emp >= 10 ? 12 : emp > 0 ? 6 : 0
  const age = company.foundedYear ? Math.max(0, new Date().getFullYear() - company.foundedYear) : 0
  const ageScore = age >= 25 ? 15 : age >= 10 ? 11 : age >= 3 ? 6 : 0
  const ratingScore = company.rating && company.rating >= 4 ? 8 : 0
  const maturity = clampScore(
    16 + sizeScore + ageScore + ratingScore +
    (company.industry || company.category ? 8 : 0) +
    (input.contact?.title && /procurement|purchasing|sourcing|owner|president|supply|founder|ceo|import|export/i.test(input.contact.title) ? 15 : 0),
  )
  // relevance — how well the company matches the search intent (name/industry/description hit)
  const relevance = scoreCompanyRelevance(company, input.search)
  // priority (ranking · 匹配度 · 采购可能性): established, legit, on-industry companies rank first
  const priority = clampScore(Math.round(maturity * 0.4 + credibility * 0.3 + relevance * 0.3))
  const reasons = [
    relevance >= 75 ? "公司名/业务高度契合搜索行业" : relevance >= 60 ? "业务与搜索行业相关" : "",
    emp >= 200 ? `规模较大（约 ${emp.toLocaleString()} 人），采购体量可观` : emp >= 50 ? `中型企业（约 ${emp} 人）` : emp > 0 ? `小微企业（约 ${emp} 人）` : "",
    age >= 25 ? `成立 ${age} 年，经营稳定` : age >= 10 ? `成立 ${age} 年` : "",
    company.website || company.domain ? "官网/域名已找到" : "",
    company.phone ? "公开电话可用于电话或 WhatsApp 复核" : "",
    input.contact?.email ? "已找到采购相关联系人邮箱" : "",
    input.contact?.title ? `${input.contact.title} 符合采购/负责人角色` : "",
  ].filter(Boolean)
  return { credibility, maturity, priority, reasons }
}

/** Relevance 0-100: companies all came from the industry search (base 45), name/industry/description
 * keyword hits and target-country match push the best-matching buyers to the top. */
function scoreCompanyRelevance(
  company: CompanyRecord,
  search?: { query?: string; industryKeywords?: string[]; country?: string },
): number {
  if (!search) return 60
  const generic = new Set(["the", "and", "for", "inc", "llc", "ltd", "co", "corp", "group", "company", "international", "global", "usa", "united", "states", "supplier", "suppliers", "manufacturer", "manufacturers", "distributor", "distributors", "services", "solutions"])
  const tokens = uniqueStrings([
    ...(search.industryKeywords ?? []),
    ...(search.query ? [search.query] : []),
  ].flatMap((k) => k.toLowerCase().split(/[^a-z0-9]+/u)).filter((w) => w.length >= 3 && !generic.has(w)))
  if (tokens.length === 0) return 60
  const name = (company.name ?? "").toLowerCase()
  const industry = `${company.industry ?? ""} ${company.category ?? ""}`.toLowerCase()
  const desc = (company.description ?? "").toLowerCase()
  let score = 45 // baseline: the result matched the Apollo industry tag
  if (tokens.some((t) => name.includes(t))) score += 35
  else if (tokens.some((t) => industry.includes(t))) score += 22
  else if (tokens.some((t) => desc.includes(t))) score += 12
  if (search.country && company.country && normalizeName(company.country).includes(normalizeName(search.country))) score += 8
  return clampScore(score)
}


export async function resolveLeadIntelligence(input: {
  input: SearchJobInput
  company: CompanyRecord
  contact?: ContactRecord
  scores: LeadScores
  evidence: LeadEvidence[]
  sources: SearchSource[]
  context: SearchLeadsServerContext
  jobId: string
}): Promise<{
  intelligence: LeadIntelligence
  source?: SearchSource
  usage?: ProviderUsageEntry
}> {
  const fallback = buildLeadIntelligence(input)
  const provider = normalizeProviderName(
    input.context.env.LEAD_INTELLIGENCE_PROVIDER,
    cleanString(input.context.env.OPENAI_API_KEY) ? "openai" : "manual",
  )
  if (provider !== "openai") return { intelligence: fallback }
  const apiKey = cleanString(input.context.env.OPENAI_API_KEY)
  if (!apiKey || !input.context.fetch) return { intelligence: fallback }

  const baseUrl = cleanString(input.context.env.OPENAI_BASE_URL) || "https://api.openai.com"
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}/v1/responses`)
  const response = await input.context.fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: cleanString(input.context.env.OPENAI_MODEL) || "gpt-4.1-mini",
      input: [
        {
          role: "system",
          content: [
            "You interpret buyer intelligence for Chinese factory export sales teams.",
            "Use only the supplied evidence. Do not invent emails, purchase intent, budgets, or supplier problems.",
            "Return valid JSON only with keys: fitSummary, companyOverview, buyingLikelihood, whyMatches, evidenceSummary, whoToContact, outreachAngle, drafts.",
            "company.tradeStats holds REAL US customs import records from bill-of-lading data: shipments = total historical shipments; matchedShipments = shipments matching this product search; teu = container volume; products = imported product categories; hsCodes = customs HS codes; originPorts = the overseas ports the goods ship FROM (Chinese ports here strongly confirm China sourcing); entryPorts = US ports of entry. Treat these as hard facts and cite the concrete numbers.",
            "companyOverview: 1-2 Simplified Chinese sentences describing WHO the company is and what it does. Prefer translating company.description; if that is empty, summarize from industry/category/location/employees. This is the only place you introduce the company's identity.",
            "fitSummary: 1-2 Simplified Chinese sentences. Do NOT repeat the company's name, location, or industry already given in companyOverview. Lead with the concrete buying signal from company.tradeStats (e.g. shipment volume, imported products, China-origin ports) and then who to contact and why it is a fit for a Chinese exporter. If tradeStats is empty, base it on the other evidence instead.",
            "buyingLikelihood must be one of 高, 中, 低. All generated narrative, explanations, outreachAngle, and drafts.email/linkedin/whatsapp must be Simplified Chinese. Keep company names, URLs, product terms, and role titles in their original language only when needed.",
          ].join(" "),
        },
        {
          role: "user",
          content: JSON.stringify({
            search: input.input,
            company: input.company,
            contact: input.contact,
            scores: input.scores,
            evidence: input.evidence.map((item) => ({
              providerId: item.providerId,
              claim: item.claim,
              confidence: item.confidence,
              capturedAt: item.capturedAt,
            })),
          }),
        },
      ],
    }),
  })
  const payload = await safeJson(response)
  const requestId = readRequestId(response) ?? firstString(recordValue(payload), ["id"]) ?? `openai-${stableHash(`${input.jobId}:${input.company.id}`)}`
  const source: SearchSource = {
    id: `source-${stableHash(`${input.jobId}:openai:${requestId}:${input.company.id}`)}`,
    providerId: "openai",
    operation: "lead_intelligence_interpretation",
    mode: "live",
    status: response.ok ? "completed" : "failed",
    capturedAt: input.context.now(),
    requestId,
    license: "OpenAI-generated interpretation from normalized provider evidence; not an independent factual source.",
    ...(response.ok ? {} : { error: providerError("openai", categoryForStatus(response.status), `OpenAI interpretation returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId) }),
  }
  const usage = usageEntry({
    providerId: "openai",
    operation: "lead_intelligence_interpretation",
    status: response.ok ? "completed" : "failed",
    totalCallCount: 1,
    newCallCount: 1,
    cachedCallCount: 0,
    requestId,
    searchJobId: input.jobId,
    now: input.context.now(),
  })
  if (!response.ok) return { intelligence: fallback, source, usage }

  const interpreted = parseOpenAiLeadIntelligence(payload, fallback, [...input.sources, source])
  return { intelligence: interpreted, source, usage }
}

/**
 * Backup discovery: when every external provider (ImportYeti, Outscraper,
 * Apollo) is down or out of credits, return the best-matching leads already
 * stored in our own database so a search still yields results.
 */
export async function searchStoredLeadsFallback(
  input: SearchJobInput,
  context: SearchLeadsServerContext,
): Promise<SearchLeadResult[]> {
  let leads: Array<LeadRecord & { company: CompanyRecord; contact?: ContactRecord; evidence: LeadEvidence[] }>
  try {
    // Discovery fallback is tenant-wide on purpose: surfacing existing matches for a NEW
    // search is a discovery concern, not the owned/assigned pool view (which listLeads scopes
    // via the /api/v1/leads handler). Leaving this unscoped keeps discovery behavior intact.
    leads = await context.repository.listLeads()
  } catch {
    return []
  }
  const terms = fallbackQueryTerms(input)
  const country = normalizeName(input.country ?? "")
  const scored = leads
    .map((lead) => ({ lead, score: fallbackRelevance(lead, terms, country) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, clampInt(input.limit, 1, 100))

  return scored.map(({ lead }) => {
    const evidence = lead.evidence ?? []
    const scores = lead.scores ?? scoreLeadCandidate({ company: lead.company, contact: lead.contact, evidence })
    const intelligence = buildLeadIntelligence({
      input,
      company: lead.company,
      contact: lead.contact,
      scores,
      evidence,
      sources: [],
    })
    return {
      id: `fallback-${lead.id}`,
      company: lead.company,
      contact: lead.contact,
      scores,
      evidence,
      matchReasons: scores.reasons,
      intelligence,
      verification: {
        phone: lead.company.phone ? "risky" : "unknown",
        email: lead.contact?.verificationStatus ?? "unknown",
        reverseEvidence: "risky",
      },
    }
  })
}

function fallbackQueryTerms(input: SearchJobInput): string[] {
  const raw = [input.query, input.buyerType].filter(Boolean).join(" ")
  return uniqueStrings(
    normalizeName(raw)
      .split(/\s+/)
      .filter((term) => term.length >= 3 && !FALLBACK_STOPWORDS.has(term)),
  )
}

const FALLBACK_STOPWORDS = new Set([
  "the", "and", "for", "with", "near", "around", "importers", "distributors", "buyers", "wholesalers",
  "suppliers", "manufacturers", "companies", "usa", "united", "states", "america",
])

function fallbackRelevance(
  lead: { company: CompanyRecord; contact?: ContactRecord },
  terms: string[],
  country: string,
): number {
  const haystack = normalizeName([
    lead.company.name,
    lead.company.category,
    lead.company.city,
    lead.company.state,
    lead.company.industry,
    lead.contact?.title,
  ].filter(Boolean).join(" "))
  let score = terms.length === 0 ? 1 : 0
  for (const term of terms) if (haystack.includes(term)) score += 2
  if (country && normalizeName(lead.company.country ?? "").includes(country)) score += 1
  return score
}

function buildLeadIntelligence(input: {
  input: SearchJobInput
  company: CompanyRecord
  contact?: ContactRecord
  scores: LeadScores
  evidence: LeadEvidence[]
  sources: SearchSource[]
}): LeadIntelligence {
  const productNeed = input.input.query
  const contactName = input.contact?.fullName || "采购负责人"
  const contactTitle = input.contact?.title || recommendedFallbackTitle(input.input)
  const firstName = firstToken(contactName)
  const evidenceSummary = input.evidence.map((item) => item.claim).filter(Boolean).slice(0, 4)
  const whyMatches = uniqueStrings([
    ...input.scores.reasons,
    input.company.category ? `${input.company.category} 与目标客户类型相符` : "",
    input.company.country ? `目标市场位置：${[input.company.city, input.company.state, input.company.country].filter(Boolean).join(", ")}` : "",
  ]).slice(0, 4)
  const buyingLikelihood = input.scores.priority >= 80 ? "高" : input.scores.priority >= 60 ? "中" : "低"
  const outreachAngle = buildOutreachAngle(input.company, input.contact, productNeed)
  const emailIntro = input.contact
    ? `${firstName} 您好，`
    : `${input.company.name} 团队您好，`

  return {
    fitSummary: `${input.company.name} 匹配“${productNeed}”：系统已把贸易发现、公开商家资料和联系人线索合并为同一家公司。`,
    companyOverview: "",
    buyingLikelihood,
    whyMatches,
    evidenceSummary,
    whoToContact: input.contact
      ? `${contactName} · ${contactTitle}`
      : `${contactTitle} 或 Owner / President`,
    outreachAngle,
    drafts: {
      email: [
        `主题：给 ${input.company.name} 的供应商备选方案`,
        "",
        `${emailIntro}`,
        `我们注意到 ${input.company.name} 与「${productNeed}」相关。我们是中国制造企业，可以配合贵司做供应商对比、样品确认、MOQ、交期和稳定供货方案。`,
        "如果方便，我可以先发一份简短目录和报价范围给您内部评估。",
      ].join("\n"),
      linkedin: `${firstName}，您好。我这边对接中国制造工厂，想给 ${input.company.name} 提供一个「${productNeed}」相关的供应商备选方案。方便连接后发您一份简短产品资料吗？`,
      whatsapp: `${firstName}，您好。我们可以为 ${input.company.name} 提供「${productNeed}」相关的出口目录、样品、MOQ、交期和报价范围，方便您做供应商对比。需要我先发一份简短资料吗？`,
    },
    dataSources: uniqueStrings(input.sources.map((source) => source.providerId)),
  }
}

function parseOpenAiLeadIntelligence(
  payload: unknown,
  fallback: LeadIntelligence,
  sources: SearchSource[],
): LeadIntelligence {
  const text = extractOpenAiOutputText(payload)
  const parsed = recordValue(parseJsonText(text))
  const drafts = recordValue(parsed.drafts)
  const buyingLikelihood = cleanString(parsed.buyingLikelihood)
  const next: LeadIntelligence = {
    fitSummary: preferChinese(cleanString(parsed.fitSummary), fallback.fitSummary),
    companyOverview: preferChinese(cleanString(parsed.companyOverview), fallback.companyOverview),
    buyingLikelihood: ["高", "中", "低"].includes(buyingLikelihood)
      ? buyingLikelihood as LeadIntelligence["buyingLikelihood"]
      : fallback.buyingLikelihood,
    whyMatches: preferChineseList(arrayOfStrings(parsed.whyMatches), fallback.whyMatches).slice(0, 5),
    evidenceSummary: arrayOfStrings(parsed.evidenceSummary).length ? arrayOfStrings(parsed.evidenceSummary).slice(0, 5) : fallback.evidenceSummary,
    whoToContact: cleanString(parsed.whoToContact) || fallback.whoToContact,
    outreachAngle: preferChinese(cleanString(parsed.outreachAngle), fallback.outreachAngle),
    drafts: {
      email: preferChinese(cleanString(drafts.email), fallback.drafts.email),
      linkedin: preferChinese(cleanString(drafts.linkedin), fallback.drafts.linkedin),
      whatsapp: preferChinese(cleanString(drafts.whatsapp), fallback.drafts.whatsapp),
    },
    dataSources: uniqueStrings(sources.map((source) => source.providerId)),
  }
  return next
}

function preferChinese(value: string, fallback: string): string {
  if (!value) return fallback
  return hasChinese(value) ? value : fallback
}

function preferChineseList(values: readonly string[], fallback: readonly string[]): string[] {
  const chineseValues = values.filter(hasChinese)
  return chineseValues.length > 0 ? chineseValues : [...fallback]
}

function hasChinese(value: string): boolean {
  return /[\u4e00-\u9fff]/.test(value)
}

function extractOpenAiOutputText(payload: unknown): string {
  const root = recordValue(payload)
  const direct = cleanString(root.output_text)
  if (direct) return direct
  for (const output of arrayValue(root.output)) {
    for (const content of arrayValue(recordValue(output).content)) {
      const row = recordValue(content)
      const text = firstString(row, ["text", "output_text"])
      if (text) return text
    }
  }
  return ""
}

function parseJsonText(text: string): unknown {
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    const match = text.match(/\{[\s\S]*\}/)
    if (!match) return {}
    try {
      return JSON.parse(match[0])
    } catch {
      return {}
    }
  }
}

function recommendedFallbackTitle(input: SearchJobInput): string {
  const buyerType = normalizeName(input.buyerType ?? "")
  if (/retail|brand|private label/.test(buyerType)) return "Buyer / Category Manager"
  if (/small|owner|distributor/.test(buyerType)) return "Owner / Purchasing Manager"
  return "Procurement / Sourcing Manager"
}

function buildOutreachAngle(company: CompanyRecord, contact: ContactRecord | undefined, productNeed: string): string {
  const role = contact?.title ? `${contact.title} 角色` : "采购团队"
  const proof = company.phone || company.website
    ? "先用已验证的官网/电话做轻量触达"
    : "先用贸易匹配证据做低压介绍"
  return `${role}适合收到关于 ${productNeed} 的供应商备选方案；${proof}，重点讲样品、交期、MOQ 和稳定供货。`
}

function firstToken(value: string): string {
  return value.trim().split(/\s+/)[0] || value
}


