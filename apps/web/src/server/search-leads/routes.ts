import { isIcpBuyerRole } from "../../lib/search-leads/icp-vocabulary"
import { isEmailSyntaxValid } from "../../lib/email/email-syntax"
import { randomUUID } from "node:crypto"

import { buyerSearchStrategySchema } from "@aivoya/contracts"
import { parseCsvRecords } from "../../lib/csv/rfc4180"
import { normalizeWebsiteUrl } from "../../lib/url/normalize-website-url"
import { normalizeCompleteImportYetiProfile } from "../importyeti-company-profile"
import {
  createInMemoryImportYetiCompanyProfileRepositoryFactory,
  type ImportYetiCompanyProfileRepository,
  type ImportYetiCompanyProfileSnapshot,
} from "../importyeti-company-profile-repository"
import { compileMarketSearchStrategy, MarketSearchStrategyCompileError } from "../market-search-strategy-compiler"
import type { MarketSearchStrategyRepository } from "../market-search-strategy-prisma-repository"
import type { RequestActor } from "../request-actor"
import { createEverifyProvider, VerificationProviderError } from "../everify-provider"
import { createPverifyProvider } from "../pverify-provider"
import { createImportYetiVerificationProvider } from "../importyeti-verification-provider"
import { reserveCredit, QuotaExceededError } from "../quota-gate"
import { handleLeadBuyerReport, type BuyerReportDependencies, type BuyerReportTradeDetail } from '../lead-buyer-report'
import type { BuyerReportSourceStatus } from '../../lib/search-leads/buyer-report'
import type {
  CompanyRecord,
  CompanySocialEnrichmentStatus,
  CompanySocialLinks,
  ContactRecord,
  LeadEvidence,
  LeadPageQuery,
  LeadRecord,
  LeadStageHistory,
  ManualCustomerInput,
  ProviderErrorBody,
  SaveManualCustomerInput,
  SaveManualCustomerResult,
  SearchIcp,
  SearchJobInput,
  SearchJobRecord,
  SearchLeadResult,
  SearchLeadsFetch,
  SearchLeadsRepository,
  SearchLeadsServerContext,
  SearchLeadsServerEnv,
  SearchSource,
  VerificationResult,
  VerificationStatus,
} from "./contracts"
import {
  CONTACT_ENRICHMENT_FRESHNESS_WINDOW_MS,
  LeadAlreadyClaimedError,
  LeadNotFoundError,
  LeadNotListedError,
  ManualCustomerConflictError,
  ManualCustomerIdentityAmbiguityError,
  SEARCH_CACHE_VERSION,
  SOCIAL_ENRICHMENT_RETRY_INTERVAL_MS,
} from "./contracts"
import { createInMemorySearchLeadsRepository, leadScopeForActor } from "./in-memory-repository"
import {
  SearchLeadProviderError,
  createCompanyDiscoveryProvider,
  createOutscraperProvider,
  mergeCompanyCandidate,
  normalizeSearchInputWithAI,
  shouldSkipCompanyCandidate,
} from "./providers-discovery"
import {
  ensureSalesBrief,
  fetchSanitizePersistAndNormalize,
  fuzzyCompanyNameScore,
  isFreshTimestamp,
  latestTimestamp,
  legacyTradeDetailSnapshot,
  loadOrFetchTradeDetail,
  resolveCompanyTradeSlug,
  tradeDetailResponse,
} from "./trade-detail"
import {
  applyCompanyEnrichmentProfile,
  backfillCompanyDomainFromEmail,
  buildSearchEvidence,
  compactSocialLinks,
  createLeadEnrichmentProvider,
  normalizeApolloOrganizationProfile,
  resolveLeadIntelligence,
  scoreLeadCandidate,
  searchStoredLeadsFallback,
  verifySearchContactEmail,
} from "./enrichment"
import {
  ManualCustomerValidationError,
  arrayValue,
  categoryForStatus,
  clampInt,
  cleanString,
  defaultFetch,
  firstString,
  jsonResponse,
  methodNotAllowed,
  normalizeDomain,
  normalizeName,
  normalizeProviderName,
  normalizeUrl,
  numberValue,
  parseLeadStage,
  parseLegacyManualCustomerBody,
  parseManualCustomerBody,
  providerError,
  readJsonBody,
  readRequestId,
  recordValue,
  redact,
  requestIdFromPayload,
  requireMethod,
  retryableStatus,
  safeJson,
  stableHash,
  statusCodeForCategory,
  summarizeUsage,
  uniqueStrings,
  usageEntry,
} from "./shared"

export function createSearchLeadsServerContext(input: {
  actor?: RequestActor
  env?: SearchLeadsServerEnv
  fetch?: SearchLeadsFetch
  now?: () => string
  repository?: SearchLeadsRepository
  importYetiProfileRepository?: ImportYetiCompanyProfileRepository
  marketSearchStrategyRepository?: MarketSearchStrategyRepository
} = {}): SearchLeadsServerContext {
  const actor = input.actor ?? { tenantId: "default", userId: "development-user", role: "sales" as const }
  return {
    actor,
    env: input.env ?? {},
    fetch: input.fetch ?? defaultFetch(),
    now: input.now ?? (() => new Date().toISOString()),
    repository: input.repository ?? createInMemorySearchLeadsRepository(),
    importYetiProfileRepository: input.importYetiProfileRepository
      ?? createInMemoryImportYetiCompanyProfileRepositoryFactory().forTenant(actor.tenantId),
    marketSearchStrategyRepository: input.marketSearchStrategyRepository,
  }
}

export async function handleSearchLeadsApiRequest(
  request: Request,
  context: SearchLeadsServerContext = createSearchLeadsServerContext(),
): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname

  if (request.method === "OPTIONS") return jsonResponse({}, 204)
  if (path === "/api/v1/provider-usage") {
    return requireMethod(request, "GET") ?? handleProviderUsage(context)
  }
  if (path === "/api/v1/provider-credits") {
    return requireMethod(request, "GET") ?? handleProviderCredits(context)
  }
  if (path === "/api/v1/search-jobs") {
    return requireMethod(request, "POST") ?? handleCreateSearchJob(request, context)
  }
  if (path === "/api/v1/search-jobs/strategy-handoff") {
    return requireMethod(request, "POST") ?? handleStrategyHandoff(request, context)
  }
  if (path === "/api/v1/leads/page") {
    if (request.method !== "GET") return methodNotAllowed(["GET"])
    const query = parseLeadPageQuery(url)
    if (!query.ok) return jsonResponse({ ok: false, error: query.error }, 400)
    return handleListLeadPage(query.value, context)
  }
  if (path === "/api/v1/leads/summary") {
    if (request.method !== "GET") return methodNotAllowed(["GET"])
    const query = parseLeadPageQuery(url)
    if (!query.ok) return jsonResponse({ ok: false, error: query.error }, 400)
    return handleLeadPoolSummary(query.value, context)
  }
  if (path === "/api/v1/leads") {
    if (request.method === "GET") return handleListLeads(context)
    if (request.method === "POST") return handleCreateLead(request, context)
    return methodNotAllowed(["GET", "POST"])
  }
  if (path === "/api/v1/leads/imports") {
    return requireMethod(request, "POST") ?? handleImportLeads(request, context)
  }

  if (path === "/api/v1/companies/resolve-trade-detail") {
    return requireMethod(request, "GET") ?? handleResolvedCompanyTradeDetail(url, context)
  }

  const tradeDetailRefreshMatch = path.match(/^\/api\/v1\/companies\/([^/]+)\/trade-detail\/refresh$/)
  if (tradeDetailRefreshMatch) {
    return requireMethod(request, "POST") ?? handleCompanyTradeDetailRefresh(decodeURIComponent(tradeDetailRefreshMatch[1]), request, context)
  }

  const tradeDetailMatch = path.match(/^\/api\/v1\/companies\/([^/]+)\/trade-detail$/)
  if (tradeDetailMatch) {
    return requireMethod(request, "GET") ?? handleCompanyTradeDetail(
      decodeURIComponent(tradeDetailMatch[1]),
      context,
    )
  }

  if (path === "/api/v1/companies/social-enrich") {
    return requireMethod(request, "POST") ?? handleCompanySocialEnrich(request, context)
  }

  const searchResultsMatch = path.match(/^\/api\/v1\/search-jobs\/([^/]+)\/results$/)
  if (searchResultsMatch) {
    return requireMethod(request, "GET") ?? handleSearchJobResults(decodeURIComponent(searchResultsMatch[1]), context)
  }

  const searchJobMatch = path.match(/^\/api\/v1\/search-jobs\/([^/]+)$/)
  if (searchJobMatch) {
    return requireMethod(request, "GET") ?? handleGetSearchJob(decodeURIComponent(searchJobMatch[1]), context)
  }

  const leadVerifyMatch = path.match(/^\/api\/v1\/leads\/([^/]+)\/verify$/)
  if (leadVerifyMatch) {
    return requireMethod(request, "POST") ?? handleVerifyLead(decodeURIComponent(leadVerifyMatch[1]), context)
  }

  if (path === "/api/v1/leads/batch-verify") {
    return requireMethod(request, "POST") ?? handleBatchVerifyLeads(request, context)
  }

  const leadContactMatch = path.match(/^\/api\/v1\/leads\/([^/]+)\/contact$/)
  if (leadContactMatch) {
    return requireMethod(request, "PATCH") ?? handleUpdateLeadContactEmail(decodeURIComponent(leadContactMatch[1]), request, context)
  }

  const leadStageMatch = path.match(/^\/api\/v1\/leads\/([^/]+)\/stage$/)
  if (leadStageMatch) {
    return requireMethod(request, "POST") ?? handleUpdateLeadStage(decodeURIComponent(leadStageMatch[1]), request, context)
  }

  const leadContactsRefreshMatch = path.match(/^\/api\/v1\/leads\/([^/]+)\/contacts\/refresh$/)
  if (leadContactsRefreshMatch) {
    return requireMethod(request, "POST") ?? handleRefreshLeadContacts(decodeURIComponent(leadContactsRefreshMatch[1]), request, context)
  }

  const buyerReportMatch = path.match(/^\/api\/v1\/leads\/([^/]+)\/buyer-report$/)
  if (buyerReportMatch) return handleLeadBuyerReport(request, decodeURIComponent(buyerReportMatch[1]), context, buyerReportDependencies(context))

  const leadClaimMatch = path.match(/^\/api\/v1\/leads\/([^/]+)\/claim$/)
  if (leadClaimMatch) {
    return requireMethod(request, "POST") ?? handleClaimLead(decodeURIComponent(leadClaimMatch[1]), request, context)
  }

  const leadReleaseMatch = path.match(/^\/api\/v1\/leads\/([^/]+)\/release$/)
  if (leadReleaseMatch) {
    return requireMethod(request, "POST") ?? handleReleaseLead(decodeURIComponent(leadReleaseMatch[1]), request, context)
  }

  const leadMatch = path.match(/^\/api\/v1\/leads\/([^/]+)$/)
  if (leadMatch) {
    return requireMethod(request, "GET") ?? handleGetLead(decodeURIComponent(leadMatch[1]), context)
  }

  return jsonResponse({
    ok: false,
    error: providerError("task3", "record_not_found", `No Task 3 route matches ${path}.`, false),
  }, 404)
}


async function handleStrategyHandoff(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  if (!context.marketSearchStrategyRepository) return jsonResponse({ ok: false, error: providerError("task3", "missing_config", "Market search strategy persistence is required for strategy handoff.", false) }, 503)
  const body = recordValue(await readJsonBody(request))
  const productId = cleanString(body.productId)
  const strategyVersion = cleanString(body.strategyVersion)
  const strategyFingerprint = cleanString(body.strategyFingerprint)
  const productProfileVersion = cleanString(body.productProfileVersion)
  const productProfileFingerprint = cleanString(body.productProfileFingerprint)
  const marketBriefVersion = cleanString(body.marketBriefVersion)
  const marketBriefFingerprint = cleanString(body.marketBriefFingerprint)
  const asOf = cleanString(body.asOf)
  const discoveryRunId = cleanString(body.discoveryRunId)
  const estimatedProviderCalls = numberValue(body.estimatedProviderCalls)
  const evidence = arrayValue(body.evidence).flatMap((value) => {
    const item = recordValue(value)
    const id = cleanString(item.id)
    const type = cleanString(item.type)
    return id && type ? [{ id, type }] : []
  })
  if (!productId || !strategyVersion || !strategyFingerprint || !productProfileVersion || !productProfileFingerprint || !marketBriefVersion || !marketBriefFingerprint || !asOf || !discoveryRunId || estimatedProviderCalls === undefined) {
    return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", "Strategy handoff requires exact artifact identities, asOf, evidence, provider estimate, and discoveryRunId.", false) }, 400)
  }
  const stored = await context.marketSearchStrategyRepository.getBuyerSearchStrategy({ tenantId: context.actor.tenantId, productId, version: strategyVersion, fingerprint: strategyFingerprint })
  if (!stored) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", "The requested buyer search strategy was not found for this tenant.", false) }, 404)
  const parsed = buyerSearchStrategySchema.safeParse(stored.canonicalJson)
  if (!parsed.success || parsed.data.fingerprint !== stored.fingerprint) return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", "Stored buyer search strategy is not a valid immutable public contract.", false) }, 409)
  try {
    const handoff = compileMarketSearchStrategy({ strategy: parsed.data, tenantId: context.actor.tenantId, productId, productProfileVersion, productProfileFingerprint, marketBriefVersion, marketBriefFingerprint, asOf, evidence, estimatedProviderCalls })
    const binding = await context.marketSearchStrategyRepository.bindDiscovery({ id: `discovery-binding-${stableHash(`${context.actor.tenantId}:${discoveryRunId}`)}`, tenantId: context.actor.tenantId, discoveryRunId, productId, productProfileVersion, productProfileFingerprint, marketBriefVersion, marketBriefFingerprint, strategyVersion, strategyFingerprint })
    return jsonResponse({ ok: true, handoff, binding }, 200)
  } catch (error) {
    const message = error instanceof MarketSearchStrategyCompileError || error instanceof Error ? error.message : "Strategy handoff failed."
    return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", message, false) }, 409)
  }
}

async function handleCreateSearchJob(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const parsed = await parseSearchJobInput(request)
  if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, 400)

  // Preprocess Chinese/natural-language queries into English industry terms + a country, so
  // discovery matches real companies instead of falling back to generic mega-corps.
  parsed.input = await normalizeSearchInputWithAI(parsed.input, context)

  const idempotencyKey = cleanString(request.headers.get("Idempotency-Key")) || `search:${stableHash(JSON.stringify(parsed.input))}`
  const existingJobId = await context.repository.getJobIdByIdempotencyKey(idempotencyKey)
  if (existingJobId) {
    const existing = await context.repository.getJob(existingJobId)
    if (existing) {
      const results = await context.repository.getResults(existing.id)
      await activateSearchResultRelations(results, context)
      return jsonResponse({ ok: true, job: { ...existing, cacheState: "idempotency_hit" }, results }, 200)
    }
  }

  const cacheKey = `search:${SEARCH_CACHE_VERSION}:${stableHash(JSON.stringify(canonicalSearchInput(parsed.input)))}`
  const cachedJobId = await context.repository.getJobIdByCacheKey(cacheKey)
  if (cachedJobId) {
    const cached = await context.repository.getJob(cachedJobId)
    if (cached) {
      await context.repository.saveIdempotencyKey(idempotencyKey, cached.id)
      const results = await context.repository.getResults(cached.id)
      await activateSearchResultRelations(results, context)
      await context.repository.appendUsage(usageEntry({
        providerId: "search-cache",
        operation: "search_cache",
        status: "cached",
        cachedCallCount: 1,
        newCallCount: 0,
        requestId: idempotencyKey,
        searchJobId: cached.id,
        now: context.now(),
      }))
      return jsonResponse({ ok: true, job: { ...cached, cacheState: "search_cache_hit" }, results }, 200)
    }
  }

  let reservation
  try {
    reservation = await reserveCredit({ tenantId: context.actor.tenantId, actorId: context.actor.userId, entitlementKey: "lead.search", amount: 1 })
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      return jsonResponse({ ok: false, error: providerError("quota", "credit_exhausted", "额度不足，请购买额度或升级套餐", false) }, 402)
    }
    throw error
  }

  const discoveryProvider = createCompanyDiscoveryProvider(context, parsed.input)
  const verificationProvider = createOutscraperProvider(context)
  const enrichmentProvider = createLeadEnrichmentProvider(context)
  const jobId = `search-job-${stableHash(`${parsed.input.query}:${idempotencyKey}`)}`
  const sourceIds: string[] = []

  try {
    const discovery = await discoveryProvider.search(parsed.input, jobId)
    sourceIds.push(discovery.source.id)
    await context.repository.appendSource(discovery.source)
    await context.repository.appendUsage(discovery.usage)

    const results: SearchLeadResult[] = []
    const processedCompanyIds = new Set<string>()
    const processDiscovery = async (currentDiscovery: typeof discovery): Promise<void> => {
      for (const candidate of currentDiscovery.companies) {
        if (shouldSkipCompanyCandidate(candidate, parsed.input)) continue
        // Discovery-only mode: persist the company and return it immediately, skipping the
        // expensive per-company contact/email/AI enrichment. This is what the buyer-discovery
        // fan-out (猎影) uses to aggregate ~100 real companies quickly and cheaply.
        if (parsed.input.detailLevel === "discovery") {
          const companyResult = await context.repository.upsertCompany({
            ...candidate,
            sourceIds: [currentDiscovery.source.id],
          })
          if (processedCompanyIds.has(companyResult.company.id)) continue
          processedCompanyIds.add(companyResult.company.id)
          const scores = scoreLeadCandidate({
            company: companyResult.company,
            contact: undefined,
            evidence: [],
            search: { query: parsed.input.query, industryKeywords: parsed.input.icp?.industryKeywords, country: parsed.input.country },
          })
          // Auto-persist every discovered company into the lead pool (线索池) so found customers
          // are durably saved and visible even without later enrichment stages.
          const leadResult = await context.repository.upsertLeadWithRelation({
            companyId: companyResult.company.id,
            stage: "new",
            sourceIds: [currentDiscovery.source.id],
            evidenceIds: [],
            scores,
            verificationStatus: "unknown",
            squareStatus: "LISTED",
            createdByUserId: context.actor.userId,
          }, { userId: context.actor.userId, relationType: "SEARCHED", now: context.now() }).catch(() => undefined)
          results.push({
            id: `result-${stableHash(`${jobId}:${companyResult.company.id}:company`)}`,
            company: companyResult.company,
            ...(leadResult?.lead ? { lead: leadResult.lead } : {}),
            scores,
            evidence: [],
            matchReasons: scores.reasons,
            verification: {
              phone: companyResult.company.phone ? "risky" : "unknown",
              email: "unknown",
              reverseEvidence: currentDiscovery.source.providerId === "importyeti" ? "verified" : "risky",
            },
          })
          continue
        }
        const resultSourceIds = [currentDiscovery.source.id]
        const verification = currentDiscovery.source.providerId === "outscraper"
          ? {}
          : await verificationProvider.verifyCompany(candidate, parsed.input, jobId)
        if (verification.source) {
          sourceIds.push(verification.source.id)
          resultSourceIds.push(verification.source.id)
          await context.repository.appendSource(verification.source)
        }
        if (verification.usage) {
          await context.repository.appendUsage(verification.usage)
        }
        const mergedCandidate = mergeCompanyCandidate(candidate, verification.company)
        if (shouldSkipCompanyCandidate(mergedCandidate, parsed.input)) continue
        const companyResult = await context.repository.upsertCompany({
          ...mergedCandidate,
          sourceIds: uniqueStrings(resultSourceIds),
        })
        if (processedCompanyIds.has(companyResult.company.id)) continue
        processedCompanyIds.add(companyResult.company.id)
        const enrichment = await enrichmentProvider.enrich(companyResult.company, parsed.input, jobId)
        for (const source of enrichment.sources) {
          sourceIds.push(source.id)
          resultSourceIds.push(source.id)
          await context.repository.appendSource(source)
        }
        for (const usage of enrichment.usage) await context.repository.appendUsage(usage)

        const contacts = enrichment.contacts.length > 0 ? enrichment.contacts : [undefined]
        for (const enrichedContact of contacts) {
          let contactResult = enrichedContact
            ? await context.repository.upsertContact({
              ...enrichedContact.contact,
              companyId: companyResult.company.id,
              sourceIds: enrichedContact.source ? [enrichedContact.source.id] : [currentDiscovery.source.id],
              enrichedAt: context.now(),
            })
            : undefined
          const emailVerification = contactResult?.contact.email
            ? await verifySearchContactEmail({
              leadKey: `${jobId}:${companyResult.company.id}:${contactResult.contact.id}`,
              email: contactResult.contact.email,
              context,
            })
            : undefined
          if (emailVerification?.source) {
            sourceIds.push(emailVerification.source.id)
            resultSourceIds.push(emailVerification.source.id)
            await context.repository.appendSource(emailVerification.source)
          }
          if (emailVerification?.usage) await context.repository.appendUsage(emailVerification.usage)
          if (emailVerification?.verification) await context.repository.appendVerification(emailVerification.verification)
          if (emailVerification?.status && contactResult?.contact) {
            contactResult = await context.repository.upsertContact({
              companyId: companyResult.company.id,
              fullName: contactResult.contact.fullName,
              title: contactResult.contact.title,
              email: contactResult.contact.email,
              phone: contactResult.contact.phone,
              linkedinUrl: contactResult.contact.linkedinUrl,
              verificationStatus: emailVerification.status,
              sourceIds: uniqueStrings([...contactResult.contact.sourceIds, ...(emailVerification.source ? [emailVerification.source.id] : [])]),
            })
          }
          const resultCompany = backfillCompanyDomainFromEmail(
            applyCompanyEnrichmentProfile(
              { ...companyResult.company, tradeStats: companyResult.company.tradeStats ?? mergedCandidate.tradeStats },
              enrichment.companyProfile,
            ),
            contactResult?.contact.email,
          )
          const evidenceItems = buildSearchEvidence({
            company: resultCompany,
            contact: contactResult?.contact,
            discoverySource: currentDiscovery.source,
            verificationSource: verification.source,
            enrichmentSource: enrichedContact?.source,
            emailVerificationSource: emailVerification?.source,
            emailVerificationStatus: emailVerification?.status,
            now: context.now(),
          })
          for (const item of evidenceItems) await context.repository.appendEvidence(item)
          const scores = scoreLeadCandidate({
            company: resultCompany,
            contact: contactResult?.contact,
            evidence: evidenceItems,
            search: { query: parsed.input.query, industryKeywords: parsed.input.icp?.industryKeywords, country: parsed.input.country },
          })
          const intelligenceResult = await resolveLeadIntelligence({
            input: parsed.input,
            company: resultCompany,
            contact: contactResult?.contact,
            scores,
            evidence: evidenceItems,
            sources: [currentDiscovery.source, verification.source, enrichedContact?.source, emailVerification?.source].filter((source): source is SearchSource => Boolean(source)),
            context,
            jobId,
          })
          if (intelligenceResult.source) {
            sourceIds.push(intelligenceResult.source.id)
            resultSourceIds.push(intelligenceResult.source.id)
            await context.repository.appendSource(intelligenceResult.source)
          }
          if (intelligenceResult.usage) await context.repository.appendUsage(intelligenceResult.usage)
          const leadResult = await context.repository.upsertLeadWithRelation({
            companyId: companyResult.company.id,
            contactId: contactResult?.contact.id,
            stage: "new",
            sourceIds: uniqueStrings(resultSourceIds),
            evidenceIds: evidenceItems.map((item) => item.id),
            scores,
            verificationStatus: contactResult?.contact.verificationStatus ?? "unknown",
            squareStatus: "LISTED",
            createdByUserId: context.actor.userId,
          }, { userId: context.actor.userId, relationType: "SEARCHED", now: context.now() })
          results.push({
            id: `result-${stableHash(`${jobId}:${companyResult.company.id}:${contactResult?.contact.id ?? "company"}`)}`,
            company: resultCompany,
            contact: contactResult?.contact,
            lead: leadResult.lead,
            scores,
            evidence: evidenceItems,
            matchReasons: scores.reasons,
            intelligence: intelligenceResult.intelligence,
            verification: {
              phone: resultCompany.phone ? "risky" : "unknown",
              email: contactResult?.contact.verificationStatus ?? "unknown",
              reverseEvidence: currentDiscovery.source.providerId === "importyeti" ? "verified" : "risky",
            },
          })
        }
      }
    }
    await processDiscovery(discovery)
    if (results.length === 0 && discovery.source.providerId === "importyeti" && normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock") === "outscraper") {
      const fallbackDiscovery = await verificationProvider.search(parsed.input, jobId)
      sourceIds.push(fallbackDiscovery.source.id)
      await context.repository.appendSource(fallbackDiscovery.source)
      await context.repository.appendUsage(fallbackDiscovery.usage)
      await processDiscovery(fallbackDiscovery)
    }

    // Rank best buyers first (priority = maturity/credibility/relevance) so page 1 shows the
    // strongest matches even across a 1000-company discovery batch.
    results.sort((a, b) => (b.scores?.priority ?? 0) - (a.scores?.priority ?? 0))

    const job: SearchJobRecord = {
      id: jobId,
      query: parsed.input,
      status: "completed",
      cacheState: "miss",
      resultCount: results.length,
      sourceIds: uniqueStrings(sourceIds),
      createdAt: context.now(),
      completedAt: context.now(),
    }
    await context.repository.saveJob(job, results)
    // Only cache NON-EMPTY searches. A 0-result search (transient provider blip, or one run before a
    // relevance/location fix shipped) must stay retryable — caching it pins the browser's
    // deterministic Idempotency-Key to a stale empty response, so re-searching returns 0 forever.
    if (results.length > 0) {
      await context.repository.saveCacheKey(cacheKey, job.id)
      await context.repository.saveIdempotencyKey(idempotencyKey, job.id)
    }

    await reservation.commit()
    return jsonResponse({ ok: true, job, results }, 201)
  } catch (error) {
    if (error instanceof SearchLeadProviderError) {
      const body = providerError(error.providerId, error.category, error.message, error.retryable, error.statusCode, error.requestId)
      // External providers are down or out of credits — fall back to leads
      // already saved in our own database so the search still returns something.
      const fallbackResults = await searchStoredLeadsFallback(parsed.input, context)
      if (fallbackResults.length > 0) {
        const job: SearchJobRecord = {
          id: jobId,
          query: parsed.input,
          status: "completed",
          cacheState: "provider_fallback",
          resultCount: fallbackResults.length,
          sourceIds: uniqueStrings(sourceIds),
          createdAt: context.now(),
          completedAt: context.now(),
        }
        await context.repository.saveJob(job, fallbackResults)
        await activateSearchResultRelations(fallbackResults, context)
        await reservation.commit()
        return jsonResponse({
          ok: true,
          job,
          results: fallbackResults,
          notice: "外部数据源暂不可用（额度不足或服务中断），已从数据库返回历史线索。",
        }, 200)
      }
      const job: SearchJobRecord = {
        id: jobId,
        query: parsed.input,
        status: "failed",
        cacheState: "miss",
        resultCount: 0,
        sourceIds,
        error: body,
        createdAt: context.now(),
        completedAt: context.now(),
      }
      await context.repository.saveJob(job, [])
      await reservation.release()
      return jsonResponse({ ok: false, job, error: body }, statusCodeForCategory(error.category, error.statusCode))
    }
    const message = error instanceof Error
      ? `Search job failed: ${redact(error.message)}`
      : "Search job failed before a safe provider response was available."
    const body = providerError("task3", "unknown_provider_error", message, true)
    await reservation.release()
    return jsonResponse({ ok: false, error: body }, 502)
  }
}

async function activateSearchResultRelations(results: readonly SearchLeadResult[], context: SearchLeadsServerContext): Promise<void> {
  await Promise.all(results.flatMap((result) => result.lead?.id
    ? [context.repository.activateLeadRelation(result.lead.id, context.actor.userId, "SEARCHED", context.now())]
    : []))
}

async function handleGetSearchJob(jobId: string, context: SearchLeadsServerContext): Promise<Response> {
  const job = await context.repository.getJob(jobId)
  if (!job) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Search job ${jobId} was not found.`, false) }, 404)
  return jsonResponse({ ok: true, job })
}

async function handleSearchJobResults(jobId: string, context: SearchLeadsServerContext): Promise<Response> {
  const job = await context.repository.getJob(jobId)
  if (!job) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Search job ${jobId} was not found.`, false) }, 404)
  return jsonResponse({ ok: true, job, results: await context.repository.getResults(jobId) })
}

async function handleProviderCredits(context: SearchLeadsServerContext): Promise<Response> {
  // This endpoint is intentionally read-only. Provider-side balances are account-scoped and
  // cannot be truthfully displayed as a tenant quota; the UI exposes only the durable ledger.
  const usage = await context.repository.listUsage()
  const usageCredits = (providerIds: readonly string[]) => {
    const entries = usage.filter((entry) => providerIds.includes(entry.providerId))
    return {
      kind: "usage" as const,
      unit: "credits" as const,
      used: entries.reduce((sum, entry) => sum + entry.credits, 0),
      updatedAt: entries.at(-1)?.recordedAt ?? context.now(),
    }
  }
  return jsonResponse({
    ok: true,
    credits: {
      importyeti: usageCredits(["importyeti"]),
      outscraper: usageCredits(["outscraper"]),
      apollo: usageCredits(["apollo", "peopledatalabs"]),
      openai: usageCredits(["openai"]),
    },
  })
}

async function handleCompanyTradeDetail(slug: string, context: SearchLeadsServerContext): Promise<Response> {
  const result = await loadOrFetchTradeDetail(slug, context)
  if ("error" in result) {
    return jsonResponse({ ok: false, error: result.error }, statusCodeForCategory(result.error.category, result.error.statusCode))
  }
  if (result.legacyDetail) {
    return jsonResponse({
      ok: true,
      detail: result.legacyDetail,
      cacheState: result.cacheState,
      fetchedAt: result.legacyDetail.capturedAt,
      schemaVersion: "legacy-company-trade-detail",
    })
  }
  if (!result.snapshot) {
    return jsonResponse({ ok: false, error: providerError("importyeti", "record_not_found", "No trade detail found.", false) }, 404)
  }
  const snapshot = await ensureSalesBrief(result.snapshot, context)
  return jsonResponse(tradeDetailResponse(snapshot, result.cacheState, context))
}

async function handleResolvedCompanyTradeDetail(url: URL, context: SearchLeadsServerContext): Promise<Response> {
  const name = cleanString(url.searchParams.get("name"))
  const website = cleanString(url.searchParams.get("website"))
  const country = cleanString(url.searchParams.get("country"))
  if (!name && !website) {
    return jsonResponse({
      ok: false,
      error: providerError("importyeti", "validation_failed", "Company name or website is required.", false),
    }, 400)
  }
  const resolved = await resolveCompanyTradeSlug({ name, website, country }, context)
  if ("error" in resolved) {
    return jsonResponse(
      { ok: false, error: resolved.error },
      statusCodeForCategory(resolved.error.category, resolved.error.statusCode),
    )
  }
  if (!resolved.slug) {
    return jsonResponse({
      ok: false,
      error: providerError("importyeti", "record_not_found", "No matching customs profile was found.", false),
    }, 404)
  }
  return jsonResponse({ ok: true, slug: resolved.slug })
}

async function handleCompanyTradeDetailRefresh(
  slug: string,
  request: Request,
  context: SearchLeadsServerContext,
): Promise<Response> {
  const body = recordValue(await readJsonBody(request))
  if (body.confirmPaidRefresh !== true) {
    return jsonResponse({ ok: false, error: providerError("importyeti", "validation_failed", "确认后将消耗 1 credit。", false) }, 409)
  }
  const idempotencyKey = cleanString(request.headers.get("Idempotency-Key"))
  if (!idempotencyKey) {
    return jsonResponse({ ok: false, error: providerError("importyeti", "validation_failed", "Idempotency-Key is required for paid refresh.", false) }, 400)
  }

  const clean = cleanString(slug).toLowerCase()
  const cached = clean ? await context.importYetiProfileRepository.getBySlug(clean) : null
  if (cached?.lastRefreshIdempotencyKey === idempotencyKey) {
    return jsonResponse(tradeDetailResponse(await ensureSalesBrief(cached, context), "idempotency_hit", context))
  }

  const result = await fetchSanitizePersistAndNormalize(slug, context, idempotencyKey)
  if ("error" in result) {
    return jsonResponse({ ok: false, error: result.error }, statusCodeForCategory(result.error.category, result.error.statusCode))
  }
  if (!result.snapshot) {
    return jsonResponse({ ok: false, error: providerError("importyeti", "record_not_found", "No trade detail found.", false) }, 404)
  }
  return jsonResponse(tradeDetailResponse(await ensureSalesBrief(result.snapshot, context), "miss", context))
}

/**
 * On-demand social-link enrichment: crawls a company's website via Outscraper's
 * paid Emails & Contacts service, persists the social links onto the company,
 * and returns them. Triggered by an explicit user action (spends credits).
 */
async function handleCompanySocialEnrich(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const body = recordValue(await readJsonBody(request))
  const domain = normalizeDomain(cleanString(body.domain) || cleanString(body.website))
  const name = cleanString(body.name)
  const force = body.force === true
  if (!domain) {
    return jsonResponse({ ok: false, error: providerError("outscraper", "validation_failed", "A company domain is required to enrich social links.", false) }, 422)
  }

  const existing = await context.repository.getCompanyByDomain(domain)
  const now = context.now()
  const retryAtMs = existing?.socialEnrichmentRetryAt ? Date.parse(existing.socialEnrichmentRetryAt) : Number.NaN
  const nowMs = Date.parse(now)
  if (!force && Number.isFinite(retryAtMs) && Number.isFinite(nowMs) && retryAtMs > nowMs) {
    const existingSocials = existing?.socialLinks ?? {}
    return jsonResponse({
      ok: true,
      socials: existingSocials,
      saved: Object.keys(existingSocials).length > 0,
      status: existing?.socialEnrichmentStatus ?? (Object.keys(existingSocials).length > 0 ? "found" : "no_match"),
      checkedAt: existing?.socialEnrichmentCheckedAt,
      retryAt: existing?.socialEnrichmentRetryAt,
      skipped: true,
      charged: false,
    })
  }

  const apiKey = cleanString(context.env.OUTSCRAPER_API_KEY)
  if (!apiKey) {
    return jsonResponse({ ok: false, error: providerError("outscraper", "missing_config", "Outscraper API key is required for social enrichment.", false) }, 422)
  }
  if (!context.fetch) {
    return jsonResponse({ ok: false, error: providerError("outscraper", "provider_unavailable", "No server-side fetch implementation is available.", true) }, 502)
  }

  const url = new URL("https://api.outscraper.cloud/emails-and-contacts")
  url.searchParams.set("query", domain)
  url.searchParams.set("async", "false")
  let socials: CompanySocialLinks | undefined
  let requestId = `outscraper-social-${stableHash(domain)}`
  try {
    const response = await context.fetch(url, { method: "GET", headers: { "X-API-KEY": apiKey } })
    const payload = await safeJson(response)
    requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? requestId
    if (!response.ok) {
      return jsonResponse({ ok: false, error: providerError("outscraper", categoryForStatus(response.status), `Outscraper social enrichment returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId) }, statusCodeForCategory(categoryForStatus(response.status), response.status))
    }
    const row = recordValue(arrayValue(recordValue(payload).data)[0])
    const raw = recordValue(row.socials)
    socials = compactSocialLinks({
      linkedin: cleanString(raw.linkedin),
      facebook: cleanString(raw.facebook),
      twitter: cleanString(raw.twitter),
      instagram: cleanString(raw.instagram),
      youtube: cleanString(raw.youtube),
      tiktok: cleanString(raw.tiktok),
    })
  } catch (error) {
    return jsonResponse({ ok: false, error: providerError("outscraper", "unknown_provider_error", `Social enrichment failed: ${redact(error instanceof Error ? error.message : "unknown error")}`, true, undefined, requestId) }, 502)
  }

  // Record the credit spend.
  const source: SearchSource = {
    id: `source-${stableHash(`outscraper-social:${requestId}:${domain}`)}`,
    providerId: "outscraper",
    operation: "social_enrichment",
    mode: "live",
    status: "completed",
    capturedAt: context.now(),
    requestId,
    license: "Outscraper Emails & Contacts crawl of the company website; retain per provider terms.",
  }
  await context.repository.appendSource(source)
  await context.repository.appendUsage(usageEntry({
    providerId: "outscraper",
    operation: "social_enrichment",
    status: "completed",
    totalCallCount: 1,
    newCallCount: 1,
    cachedCallCount: 0,
    credits: 1,
    requestId,
    now: context.now(),
  }))

  // Persist onto the company (merges into the existing row when the domain matches).
  // An empty result is deliberately persisted as no_match so automatic drawer opens do not
  // purchase the same negative lookup again until the retry window expires.
  const checkedAt = context.now()
  const checkedAtMs = Date.parse(checkedAt)
  const retryAt = Number.isFinite(checkedAtMs)
    ? new Date(checkedAtMs + SOCIAL_ENRICHMENT_RETRY_INTERVAL_MS).toISOString()
    : undefined
  const status: CompanySocialEnrichmentStatus = socials ? "found" : "no_match"
  await context.repository.upsertCompany({
    name: name || domain,
    normalizedName: normalizeName(name || domain),
    domain,
    website: normalizeUrl(domain),
    ...(socials ? { socialLinks: socials } : {}),
    socialEnrichmentStatus: status,
    socialEnrichmentCheckedAt: checkedAt,
    ...(retryAt ? { socialEnrichmentRetryAt: retryAt } : {}),
    sourceIds: [source.id],
  })

  return jsonResponse({ ok: true, socials: socials ?? {}, saved: Boolean(socials), status, checkedAt, retryAt, skipped: false, charged: true })
}

export function parseLeadPageQuery(url: URL): { ok: true; value: LeadPageQuery } | { ok: false; error: ProviderErrorBody } {
  const pageRaw = url.searchParams.get("page") ?? "1"
  const pageSizeRaw = url.searchParams.get("pageSize") ?? "20"
  const page = Number(pageRaw)
  const pageSize = Number(pageSizeRaw)
  if (!Number.isInteger(page) || page < 1 || page > 100_000 || ![20, 50, 100].includes(pageSize)) {
    return { ok: false, error: providerError("task3", "validation_failed", "分页参数无效。", false) }
  }
  const oneOf = <T extends string>(key: string, allowed: readonly T[], fallback: T): T | null => {
    const value = (url.searchParams.get(key) ?? fallback) as T
    return allowed.includes(value) ? value : null
  }
  const tab = oneOf("tab", ["pool", "all", "pending", "risk"] as const, "pool")
  const view = oneOf("view", ["square", "mine"] as const, "mine")
  const relationParam = url.searchParams.get("relation")
  const relation = relationParam
    ? ({ searched: "SEARCHED", claimed: "CLAIMED", imported: "IMPORTED" } as const)[relationParam as "searched" | "claimed" | "imported"]
    : undefined
  const groupRaw = (url.searchParams.get("group") ?? "").trim()
  const group = groupRaw && groupRaw.length <= 256 ? groupRaw : undefined
  const scoreBand = oneOf("scoreBand", ["all", "high", "mid", "low"] as const, "all")
  // 默认按导入/更新时间倒序——最新进客户库的一批必须在第一页看得见。
  const sort = oneOf("sort", ["priority", "company", "recent"] as const, "recent")
  const dir = oneOf("dir", ["asc", "desc"] as const, "desc")
  const verificationValues = url.searchParams.getAll("verify")
  if (!tab || !view || (relationParam && !relation) || !scoreBand || !sort || !dir || !verificationValues.every((value) => ["phone", "email", "customs"].includes(value))) {
    return { ok: false, error: providerError("task3", "validation_failed", "线索筛选参数无效。", false) }
  }
  const uniqueBounded = (key: string): string[] => uniqueStrings(
    url.searchParams.getAll(key).map((value) => value.trim()).filter(Boolean),
  ).slice(0, 50)
  return {
    ok: true,
    value: {
      page,
      pageSize: pageSize as LeadPageQuery["pageSize"],
      q: (url.searchParams.get("q") ?? "").trim().slice(0, 200),
      tab,
      view,
      relation,
      group,
      countries: uniqueBounded("country"),
      stages: uniqueBounded("stage"),
      sources: uniqueBounded("source"),
      verifications: uniqueStrings(verificationValues) as LeadPageQuery["verifications"],
      scoreBand,
      sort,
      dir,
    },
  }
}

/**
 * 只返回这一页的行，**不再捎带全库统计**。
 *
 * 两件事的成本差了一个数量级：列表是 LIMIT 20 走索引，而统计要全表扫一遍 Lead，
 * 且每行还要对 VerificationResult 做三次 EXISTS 子查询（执行计划确认是 Seq Scan +
 * 逐行 Bitmap Index Scan）。二十几万条时那就是数万次行扫加十万量级的子查询。
 * 原来两者用 Promise.all 并行，看似聪明，实则让**整个响应等最慢的那个**——
 * 用户等的从来不是那 20 行，是他此刻根本没在看的统计数字。
 *
 * 拆开之后列表先到先渲染，统计由 /api/v1/leads/summary 单独取、后到后补。
 * 前端本来就写着 `response.summary ?? EMPTY_SUMMARY`，所以这里省略该字段不会让它崩。
 */
async function handleListLeadPage(query: LeadPageQuery, context: SearchLeadsServerContext): Promise<Response> {
  const result = await context.repository.listLeadPage(query, context.actor.userId)
  return jsonResponse({ ok: true, ...result })
}

async function handleLeadPoolSummary(query: LeadPageQuery, context: SearchLeadsServerContext): Promise<Response> {
  const scope = query.view === "square" ? null : leadScopeForActor(context.actor)
  return jsonResponse({ ok: true, summary: await context.repository.getLeadPoolSummary(scope) })
}

async function handleListLeads(context: SearchLeadsServerContext): Promise<Response> {
  const scope = leadScopeForActor(context.actor)
  const [leads, summary] = await Promise.all([
    context.repository.listLeads(scope),
    context.repository.getLeadPoolSummary(scope),
  ])
  return jsonResponse({ ok: true, leads, summary })
}

async function handleGetLead(leadId: string, context: SearchLeadsServerContext): Promise<Response> {
  const lead = await context.repository.getLead(leadId, context.actor.userId)
  if (!lead) return leadContractError("LEAD_NOT_FOUND", 404)
  return jsonResponse({ ok: true, lead, history: await context.repository.listStageHistory(leadId) })
}

async function handleClaimLead(leadId: string, request: Request, context: SearchLeadsServerContext): Promise<Response> {
  if (!cleanString(request.headers.get("Idempotency-Key"))) return leadContractError("IDEMPOTENCY_KEY_REQUIRED", 400)
  try {
    const result = await context.repository.claimLead(leadId, context.actor.userId, context.now())
    return jsonResponse({ ok: true, leadId, ...result }, 200)
  } catch (error) {
    if (error instanceof LeadNotFoundError) return leadContractError("LEAD_NOT_FOUND", 404)
    if (error instanceof LeadNotListedError) return leadContractError("LEAD_NOT_LISTED", 409)
    if (error instanceof LeadAlreadyClaimedError) return leadContractError("LEAD_ALREADY_CLAIMED", 409)
    throw error
  }
}

async function handleReleaseLead(leadId: string, request: Request, context: SearchLeadsServerContext): Promise<Response> {
  if (!cleanString(request.headers.get("Idempotency-Key"))) return leadContractError("IDEMPOTENCY_KEY_REQUIRED", 400)
  try {
    const result = await context.repository.releaseLead(leadId, context.actor.userId, context.now())
    return jsonResponse({ ok: true, leadId, ...result, squareStatus: "LISTED" }, 200)
  } catch (error) {
    if (error instanceof LeadNotFoundError) return leadContractError("LEAD_NOT_FOUND", 404)
    throw error
  }
}


const contactRefreshInFlight = new Map<string, Promise<void>>()

function buyerReportDependencies(context: SearchLeadsServerContext): BuyerReportDependencies {
  // Bound every external request, including polling and contact fallbacks.
  const fetch = context.fetch
  if (fetch) context = { ...context, fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) }) }
  const connected = providerConnected
  return {
    async company(lead) {
      const states: BuyerReportSourceStatus[] = []
      states.push(await retrieveBuyerCompany(lead, context).catch(() => 'failed' as const))
      const current = await context.repository.getLead(lead.id, context.actor.userId)
      if (current) states.push(await retrieveBuyerOrganization(current, context).catch(() => 'failed' as const))
      return states.includes('failed') ? 'failed' : states.includes('ready') ? 'ready' : states.includes('cached') ? 'cached' : states.includes('no_match') ? 'no_match' : 'not_configured'
    },
    async contacts(lead) {
      const provider = context.env.LEAD_ENRICHMENT_PROVIDER || (context.env.APOLLO_API_KEY ? 'apollo' : 'peopledatalabs')
      if (!(connected(provider, 'apollo', context.env.APOLLO_API_KEY) || connected(provider, 'peopledatalabs', context.env.PEOPLEDATALABS_API_KEY))) return 'not_configured'
      const response = await handleRefreshLeadContacts(lead.id, new Request('https://internal.test/contacts/refresh', { method: 'POST' }), { ...context, env: { ...context.env, LEAD_ENRICHMENT_PROVIDER: provider } })
      const body = await response.json() as { ok: boolean; skipped?: boolean; contacts?: ContactRecord[] }
      return !body.ok ? 'failed' : !body.contacts?.length ? 'no_match' : body.skipped ? 'cached' : 'ready'
    },
    async trade(lead) {
      if (!connected(context.env.TRADE_DATA_PROVIDER, 'importyeti', context.env.IMPORTYETI_API_KEY)) return 'not_configured'
      const resolved = lead.company.importYetiSlug ? { slug: lead.company.importYetiSlug } : await resolveCompanyTradeSlug({ name: lead.company.name, website: lead.company.website || lead.company.domain || '', country: lead.company.country || '' }, context)
      if ('error' in resolved) return 'failed'
      if (!resolved.slug) return 'no_match'
      const result = await loadOrFetchTradeDetail(resolved.slug, context, false)
      if ('error' in result) return result.error.category === 'record_not_found' ? 'no_match' : 'failed'
      const snapshot = result.snapshot ?? (result.legacyDetail ? legacyTradeDetailSnapshot(result.legacyDetail, context.actor.tenantId) : null)
      if (!snapshot) return 'no_match'
      const detail = buyerTradeDetail(snapshot, context.now())
      if (!tradeIdentityMatches(lead.company, detail)) return 'no_match'
      await context.repository.updateCompanyProfile(lead.companyId, { importYetiSlug: resolved.slug, ...(detail.totalShipments !== undefined ? { tradeStats: { ...lead.company.tradeStats, shipments: detail.totalShipments }, tradeCapturedAt: snapshot.fetchedAt } : {}) })
      await context.repository.appendSource({ id: detail.sourceId, providerId: 'importyeti', operation: 'company_profile', mode: 'live', status: 'completed', capturedAt: snapshot.fetchedAt, license: 'Cached customs company profile.' })
      return result.cacheState === 'durable_hit' ? 'cached' : 'ready'
    },
    async cachedTrade(lead) {
      if (!lead.company.importYetiSlug) return null
      let snapshot = await context.importYetiProfileRepository.getBySlug(lead.company.importYetiSlug)
      if (!snapshot) {
        const legacy = await context.repository.getCompanyTradeDetail(lead.company.importYetiSlug)
        if (legacy) snapshot = legacyTradeDetailSnapshot(legacy, context.actor.tenantId)
      }
      if (!snapshot) return null
      const detail = buyerTradeDetail(snapshot, context.now())
      return tradeIdentityMatches(lead.company, detail) ? detail : null
    },
  }
}

function providerConnected(configured: string | undefined, expected: string, key: string | undefined): boolean {
  return Boolean(key?.trim()) && (!configured || configured === expected)
}

function buyerTradeDetail(snapshot: ImportYetiCompanyProfileSnapshot, now: string): BuyerReportTradeDetail {
  return { ...normalizeCompleteImportYetiProfile({ slug: snapshot.slug, profileData: snapshot.profileData, now }), capturedAt: snapshot.fetchedAt, sourceId: `trade-profile:${stableHash(`${snapshot.slug}:${snapshot.fetchedAt}`)}` }
}

function tradeIdentityMatches(company: CompanyRecord, detail: BuyerReportTradeDetail): boolean {
  const identity = detail.profile.identity
  const domain = normalizeDomain(detail.profile.contacts?.website)
  const expectedDomain = normalizeDomain(company.domain || company.website)
  if (domain && expectedDomain && domain !== expectedDomain) return false
  if (countryConflicts(company.country, identity?.countryCode || identity?.country)) return false
  return !identity?.title || fuzzyCompanyNameScore(company.name, identity.title) !== undefined
}

function countryConflicts(expected: string | undefined, actual: string | undefined): boolean {
  if (!expected || !actual) return false
  const normalize = (value: string) => {
    const aliases: Record<string, string> = { usa: 'US', 'united states of america': 'US', 美国: 'US', uk: 'GB', 英国: 'GB', china: 'CN', 中国: 'CN', germany: 'DE', 德国: 'DE', vietnam: 'VN', 越南: 'VN' }
    const raw = value.trim().toLowerCase()
    const code = aliases[raw] || (/^[a-z]{2}$/.test(raw) ? raw.toUpperCase() : '')
    return normalizeName(code ? new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || raw : raw)
  }
  return normalize(expected) !== normalize(actual)
}

export function companyIdentityMatches(expected: CompanyRecord, actual: { name?: string; domain?: string; website?: string; country?: string }): boolean {
  const expectedDomain = normalizeDomain(expected.domain || expected.website)
  const actualDomain = normalizeDomain(actual.domain || actual.website)
  if (expectedDomain && actualDomain && expectedDomain !== actualDomain) return false
  if (countryConflicts(expected.country, actual.country)) return false
  if (actual.name && fuzzyCompanyNameScore(expected.name, actual.name) === undefined) return false
  return Boolean((expectedDomain && actualDomain && expectedDomain === actualDomain) || (actual.name && fuzzyCompanyNameScore(expected.name, actual.name) !== undefined))
}

async function retrieveBuyerCompany(lead: NonNullable<Awaited<ReturnType<SearchLeadsRepository['getLead']>>>, context: SearchLeadsServerContext): Promise<BuyerReportSourceStatus> {
  if (!providerConnected(context.env.LEAD_SEARCH_PROVIDER, 'outscraper', context.env.OUTSCRAPER_API_KEY)) return 'not_configured'
  const previous = await Promise.all(lead.company.sourceIds.map(id => context.repository.getSource(id)))
  if (lead.company.website && previous.some(source => source?.operation === 'business_verification' && source.status === 'completed' && isFreshTimestamp(source.capturedAt, context.now(), CONTACT_ENRICHMENT_FRESHNESS_WINDOW_MS))) return 'cached'
  const reservation = await reserveCredit({ tenantId: context.actor.tenantId, actorId: context.actor.userId, entitlementKey: 'lead.verify', amount: 1 })
  let settled = false
  try {
    const result = await createOutscraperProvider({ ...context, env: { ...context.env, LEAD_SEARCH_PROVIDER: 'outscraper' } }).verifyCompany(lead.company, { query: lead.company.name, country: lead.company.country, limit: 1 }, `buyer-report-company:${lead.id}:${randomUUID()}`)
    if (result.source) await context.repository.appendSource(result.source)
    if (result.usage) await context.repository.appendUsage(result.usage)
    if (result.usage?.newCallCount) await reservation.commit()
    else await reservation.release()
    settled = true
    if (!result.company || !result.source || result.source.status !== 'completed') return 'no_match'
    if (!companyIdentityMatches(lead.company, result.company)) return 'no_match'
    await context.repository.updateCompanyProfile(lead.companyId, { ...result.company, sourceIds: [result.source.id] })
    return 'ready'
  } catch (error) { if (!settled) await reservation.release(); throw error }
}

async function retrieveBuyerOrganization(lead: NonNullable<Awaited<ReturnType<SearchLeadsRepository['getLead']>>>, context: SearchLeadsServerContext): Promise<BuyerReportSourceStatus> {
  if (!providerConnected(context.env.LEAD_ENRICHMENT_PROVIDER, 'apollo', context.env.APOLLO_API_KEY)) return 'not_configured'
  const previous = await Promise.all(lead.company.sourceIds.map(id => context.repository.getSource(id)))
  if (previous.some(source => source?.providerId === 'apollo' && source.operation === 'company_enrichment' && source.mode === 'live' && source.status === 'completed' && isFreshTimestamp(source.capturedAt, context.now(), CONTACT_ENRICHMENT_FRESHNESS_WINDOW_MS))) return 'cached'
  const domain = normalizeDomain(lead.company.domain || lead.company.website)
  if (!domain) return 'no_match'
  if (!context.fetch) return 'failed'
  const reservation = await reserveCredit({ tenantId: context.actor.tenantId, actorId: context.actor.userId, entitlementKey: 'lead.verify', amount: 1 })
  let settled = false
  try {
    const url = new URL('https://api.apollo.io/api/v1/organizations/enrich')
    url.searchParams.set('domain', domain)
    url.searchParams.set('name', lead.company.name)
    const response = await context.fetch(url, { headers: { Accept: 'application/json', 'x-api-key': context.env.APOLLO_API_KEY! } })
    const payload = recordValue(await safeJson(response))
    const org = recordValue(payload.organization)
    const requestId = readRequestId(response) || randomUUID()
    await context.repository.appendUsage(usageEntry({ providerId: 'apollo', operation: 'company_enrichment', status: response.ok ? 'completed' : 'failed', totalCallCount: 1, newCallCount: 1, cachedCallCount: 0, credits: response.ok && Object.keys(org).length ? 1 : 0, requestId, searchJobId: `buyer-report-company:${lead.id}`, now: context.now() }))
    if (response.ok && Object.keys(org).length) await reservation.commit()
    else await reservation.release()
    settled = true
    if (!response.ok) return response.status === 404 ? 'no_match' : 'failed'
    if (!companyIdentityMatches(lead.company, { name: firstString(org, ['name']), domain: firstString(org, ['primary_domain', 'domain', 'website_url']), country: firstString(org, ['country']) })) return 'no_match'
    const profile = normalizeApolloOrganizationProfile({ organization: org })
    if (!profile) return 'no_match'
    const source: SearchSource = { id: `source-company:${randomUUID()}`, providerId: 'apollo', operation: 'company_enrichment', mode: 'live', status: 'completed', capturedAt: context.now(), requestId, license: 'Apollo organization enrichment; normalized company fields.' }
    await context.repository.appendSource(source)
    await context.repository.updateCompanyProfile(lead.companyId, { ...profile, sourceIds: [source.id] })
    return 'ready'
  } catch (error) { if (!settled) await reservation.release(); throw error }
}


async function handleRefreshLeadContacts(leadId: string, request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const force = recordValue(await readJsonBody(request)).force === true
  const provider = normalizeProviderName(context.env.LEAD_ENRICHMENT_PROVIDER, "manual")
  const lockKey = `${context.actor.tenantId}:${leadId}:${provider}`
  let forceThisAttempt = force

  // The durable freshness check below covers deploys and multiple processes. This small lock
  // closes the remaining same-process race where two tabs arrive before the first write lands.
  while (true) {
    const pending = contactRefreshInFlight.get(lockKey)
    if (pending) {
      await pending
      // Two simultaneous explicit refreshes are one user action in practice; do not buy twice.
      forceThisAttempt = false
      continue
    }

    const operation = performLeadContactRefresh(leadId, context, forceThisAttempt)
    const settled = operation.then(() => undefined, () => undefined)
    contactRefreshInFlight.set(lockKey, settled)
    try {
      return await operation
    } finally {
      if (contactRefreshInFlight.get(lockKey) === settled) contactRefreshInFlight.delete(lockKey)
    }
  }
}

async function performLeadContactRefresh(leadId: string, context: SearchLeadsServerContext, force: boolean): Promise<Response> {
  const lead = await context.repository.getLead(leadId, context.actor.userId)
  if (!lead) return leadContractError("LEAD_NOT_FOUND", 404)
  const now = context.now()
  const contacts = await context.repository.listCompanyContacts(lead.companyId)
  const latestContactEnrichment = latestTimestamp(contacts.map((contact) => contact.enrichedAt))
  const refreshMarker = `contact-refresh:${leadId}`
  const recentRefresh = (await context.repository.listUsage())
    .filter((entry) => entry.status === "completed" && entry.searchJobId === refreshMarker)
    .filter((entry) => entry.providerId === normalizeProviderName(context.env.LEAD_ENRICHMENT_PROVIDER, "manual")
      || (normalizeProviderName(context.env.LEAD_ENRICHMENT_PROVIDER, "manual") === "apollo" && entry.providerId === "peopledatalabs"))
    .some((entry) => isFreshTimestamp(entry.recordedAt, now, CONTACT_ENRICHMENT_FRESHNESS_WINDOW_MS))

  if (!force && (isFreshTimestamp(latestContactEnrichment, now, CONTACT_ENRICHMENT_FRESHNESS_WINDOW_MS) || recentRefresh)) {
    if (contacts[0]) await context.repository.setLeadPrimaryContact(leadId, contacts[0].id, now)
    return jsonResponse({
      ok: true,
      leadId,
      contacts: contacts.slice(0, 3),
      totalContacts: contacts.length,
      completedAt: now,
      skipped: true,
      charged: false,
    })
  }

  let reservation
  try {
    reservation = await reserveCredit({ tenantId: context.actor.tenantId, actorId: context.actor.userId, entitlementKey: "lead.enrich", amount: 1 })
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      return jsonResponse({ ok: false, error: providerError("quota", "credit_exhausted", "额度不足，请购买额度或升级套餐", false) }, 402)
    }
    throw error
  }

  try {
    const enrichment = await createLeadEnrichmentProvider(context).enrich(lead.company, {
      query: lead.company.name,
      limit: 3,
      country: lead.company.country,
      detailLevel: "full",
    }, refreshMarker)
    for (const source of enrichment.sources) await context.repository.appendSource(source)
    if (enrichment.companyProfile) {
      await context.repository.updateCompanyProfile(lead.companyId, {
        ...enrichment.companyProfile,
        sourceIds: uniqueStrings([...lead.company.sourceIds, ...enrichment.sources.filter(source => source.status === 'completed').map(source => source.id)]),
      })
    }
    for (const item of enrichment.contacts) {
      await context.repository.upsertContact({
        ...item.contact,
        companyId: lead.companyId,
        sourceIds: item.source ? [item.source.id] : [],
        enrichedAt: now,
      })
    }
    const updatedContacts = await context.repository.listCompanyContacts(lead.companyId)
    if (updatedContacts[0]) await context.repository.setLeadPrimaryContact(leadId, updatedContacts[0].id, now)
    for (const usage of enrichment.usage) await context.repository.appendUsage(usage)
    const charged = enrichment.usage.some((entry) => entry.credits > 0)
    // Only consume a quota credit when the provider actually billed us; a no-op
    // enrichment (no new contacts / no credits) releases the reservation instead.
    if (charged) await reservation.commit()
    else await reservation.release()
    return jsonResponse({
      ok: true,
      leadId,
      contacts: updatedContacts.slice(0, 3),
      totalContacts: updatedContacts.length,
      completedAt: now,
      skipped: false,
      charged,
    })
  } catch (error) {
    await reservation.release()
    throw error
  }
}

function leadContractError(code: "LEAD_NOT_FOUND" | "LEAD_NOT_LISTED" | "LEAD_ALREADY_CLAIMED" | "IDEMPOTENCY_KEY_REQUIRED", status: number): Response {
  return jsonResponse({ ok: false, error: { code } }, status)
}

async function handleCreateLead(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const body = await readJsonBody(request)
  const row = recordValue(body)
  let customer: ManualCustomerInput
  try {
    customer = typeof row.company === "string"
      ? parseLegacyManualCustomerBody(row)
      : parseManualCustomerBody(body)
  } catch (error) {
    if (error instanceof ManualCustomerValidationError) {
      return jsonResponse({
        ok: false,
        error: providerError("task3", "validation_failed", `${error.field}: ${error.message}`, false),
      }, 400)
    }
    throw error
  }

  const createdAt = context.now()
  const license = "User provided business contact; tenant is responsible for source permission."
  const source: SearchSource = {
    id: `source-manual-${randomUUID()}`,
    providerId: "manual",
    operation: "manual_customer_entry",
    mode: "manual",
    status: "completed",
    capturedAt: createdAt,
    license,
  }
  const evidence: SaveManualCustomerInput["evidence"] = {
    id: `evidence-manual-${randomUUID()}`,
    providerId: "manual",
    sourceId: source.id,
    claim: "Customer and primary contact supplied manually by an authorized tenant user.",
    capturedAt: createdAt,
    confidence: 0.58,
    license,
  }
  let result: SaveManualCustomerResult
  try {
    result = await context.repository.saveManualCustomer({
      actor: context.actor,
      customer,
      source,
      evidence,
      createdAt,
    })
  } catch (error) {
    if (error instanceof ManualCustomerConflictError) {
      return jsonResponse({
        ok: false,
        error: providerError("task3", "duplicate_request", "Contact email is already assigned to another company.", false),
      }, 409)
    }
    if (error instanceof ManualCustomerIdentityAmbiguityError) {
      return jsonResponse({
        ok: false,
        error: providerError("task3", "duplicate_request", "Manual customer matches multiple existing records.", false),
      }, 409)
    }
    throw error
  }
  return jsonResponse({ ok: true, lead: result.lead, duplicate: result.duplicate }, result.duplicate ? 200 : 201)
}

async function handleImportLeads(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const text = await request.text()
  const rows = parseCsv(text)
  const errors: Array<{ row: number; reason: string }> = []
  let imported = 0
  let skipped = 0

  for (const row of rows) {
    const result = await persistImportedRow(row.value, row.row, row.value.source || "csv", context)
    if (result.error) {
      errors.push({ row: row.row, reason: result.error })
      skipped += 1
    } else if (result.lead) {
      if (result.duplicate) skipped += 1
      else imported += 1
    }
  }

  return jsonResponse({ ok: true, imported, skipped, errors }, imported > 0 ? 201 : 200)
}

async function persistImportedRow(
  row: CsvLeadRow,
  rowNumber: number,
  sourceLabel: string,
  context: SearchLeadsServerContext,
): Promise<{ lead?: LeadRecord; duplicate: boolean; error?: string }> {
  if (!row.company) return { duplicate: false, error: `Row ${rowNumber} is missing company.` }
  // Manual entry already refuses any scheme other than http(s); use the same helper here
  // rather than normalizeUrl(), which prefixes `javascript:alert(1)` with `https://` and
  // stores a string that merely looks like a URL. The row still imports — only the
  // unusable value is left out, so a bad website never blocks the rest of the file.
  const rawWebsite = cleanString(row.website)
  const website = rawWebsite ? normalizeWebsiteUrl(rawWebsite) ?? undefined : undefined
  const domain = normalizeDomain(website)
  const email = cleanString(row.email).toLowerCase() || undefined
  const existingLead = await context.repository.findLeadByImportIdentity({ domain: domain || undefined, email })
  const source: SearchSource = {
    id: `source-${stableHash(`import:${sourceLabel}:${row.company}:${row.email}`)}`,
    providerId: sourceLabel.toLowerCase() === "csv" ? "csv" : sourceLabel,
    operation: "lead_import",
    mode: "manual",
    status: "completed",
    capturedAt: context.now(),
    license: "User provided import; user is responsible for source permission.",
  }
  await context.repository.appendSource(source)
  const companyResult = await context.repository.upsertCompany({
    name: existingLead?.company.name || row.company,
    normalizedName: existingLead?.company.normalizedName || normalizeName(row.company),
    importYetiSlug: cleanString(row.importYetiSlug) || existingLead?.company.importYetiSlug,
    domain: existingLead?.company.domain || domain,
    website: website || existingLead?.company.website,
    phone: cleanString(row.phone) || existingLead?.company.phone,
    country: cleanString(row.country) || existingLead?.company.country,
    state: cleanString(row.state) || existingLead?.company.state,
    city: cleanString(row.city) || existingLead?.company.city,
    sourceIds: [source.id],
  })
  const contactResult = existingLead?.contact
    ? await context.repository.upsertContact({
      companyId: companyResult.company.id,
      fullName: row.contact || existingLead.contact.fullName,
      title: cleanString(row.title) || existingLead.contact.title,
      email: email || existingLead.contact.email,
      phone: cleanString(row.phone) || existingLead.contact.phone,
      linkedinUrl: existingLead.contact.linkedinUrl,
      verificationStatus: existingLead.contact.verificationStatus,
      sourceIds: [source.id],
    })
    : row.contact || row.email
    ? await context.repository.upsertContact({
      companyId: companyResult.company.id,
      fullName: row.contact || "联系人待确认",
      title: cleanString(row.title),
      email,
      phone: cleanString(row.phone),
      verificationStatus: "unknown",
      sourceIds: [source.id],
    })
    : undefined
  const evidenceItem: LeadEvidence = {
    id: `evidence-${stableHash(`${source.id}:${companyResult.company.id}:${contactResult?.contact.id ?? "company"}`)}`,
    companyId: companyResult.company.id,
    contactId: contactResult?.contact.id,
    providerId: source.providerId,
    sourceId: source.id,
    claim: `Lead imported from ${sourceLabel}.`,
    capturedAt: context.now(),
    confidence: 0.58,
    license: source.license,
  }
  await context.repository.appendEvidence(evidenceItem)
  const scores = scoreLeadCandidate({
    company: companyResult.company,
    contact: contactResult?.contact,
    evidence: [evidenceItem],
  })
  const leadResult = await context.repository.upsertLeadWithRelation({
    companyId: companyResult.company.id,
    contactId: contactResult?.contact.id,
    stage: "new",
    sourceIds: [source.id],
    evidenceIds: [evidenceItem.id],
    scores,
    verificationStatus: contactResult?.contact.verificationStatus ?? "unknown",
    squareStatus: "LISTED",
    createdByUserId: context.actor.userId,
  }, { userId: context.actor.userId, relationType: "IMPORTED", now: context.now() })
  return { lead: leadResult.lead, duplicate: Boolean(existingLead) || leadResult.duplicate }
}

async function verifyLeadsThreeLevel(leadIds: string[], context: SearchLeadsServerContext) {
  const scope = leadScopeForActor(context.actor)
  const visible = new Map((await context.repository.getLeadsForVerification(leadIds, scope)).map((lead) => [lead.id, lead]))
  const leads = leadIds.flatMap((id) => visible.get(id) ? [visible.get(id)!] : [])
  const reservation = await reserveCredit({ tenantId: context.actor.tenantId, actorId: context.actor.userId, entitlementKey: "lead.verify", amount: leads.length })
  try {
  const errorsByLead = new Map<string, Array<{ channel: VerificationResult["channel"]; message: string }>>()
  const pushError = (leadId: string, channel: VerificationResult["channel"], message: string) => {
    errorsByLead.set(leadId, [...(errorsByLead.get(leadId) ?? []), { channel, message }])
  }
  const now = context.now()
  const write = async (leadId: string, channel: VerificationResult["channel"], status: VerificationStatus, providerId: string, sourceId: string) => {
    await context.repository.appendVerification({ id: `verification-${channel}-${leadId}`, leadId, channel, status, providerId, sourceId, capturedAt: now })
  }

  const emailInputs = leads.flatMap((lead) => lead.contact?.email ? [{ leadId: lead.id, email: lead.contact.email }] : [])
  const phoneInputs = leads.flatMap((lead) => {
    const phone = lead.company.phone || lead.contact?.phone
    return phone ? [{ leadId: lead.id, phone }] : []
  })
  const [emailSettled, phoneSettled] = await Promise.allSettled([
    createEverifyProvider({ env: context.env, fetch: context.fetch }).verifyBatch(emailInputs),
    createPverifyProvider({ env: context.env, fetch: context.fetch }).verifyBatch(phoneInputs),
  ])
  if (emailSettled.status === "fulfilled") {
    for (const outcome of emailSettled.value.outcomes) await write(outcome.leadId, "email", outcome.status, "everify", `source-everify-${stableHash(now)}`)
    if (emailSettled.value.errors.length) for (const input of emailInputs) pushError(input.leadId, "email", emailSettled.value.errors[0]?.message ?? "Email verification failed.")
  } else for (const input of emailInputs) pushError(input.leadId, "email", safeVerificationError(emailSettled.reason))
  if (phoneSettled.status === "fulfilled") {
    for (const outcome of phoneSettled.value.outcomes) await write(outcome.leadId, "phone", outcome.status, "pverify", `source-pverify-${stableHash(now)}`)
    if (phoneSettled.value.errors.length) for (const input of phoneInputs) pushError(input.leadId, "phone", phoneSettled.value.errors[0]?.message ?? "Phone verification failed.")
  } else for (const input of phoneInputs) pushError(input.leadId, "phone", safeVerificationError(phoneSettled.reason))

  const importYeti = createImportYetiVerificationProvider({ env: context.env, fetch: context.fetch })
  const customsSettled = await Promise.all(leads.map(async (lead) => {
    try {
      const outcome = await importYeti.verify({ lead, company: lead.company, now })
      if (outcome.source) await context.repository.appendSource(outcome.source)
      if (outcome.evidence) await context.repository.appendEvidence(outcome.evidence)
      if (outcome.usage) await context.repository.appendUsage(outcome.usage)
      await write(lead.id, "reverse_evidence", outcome.status, "importyeti", outcome.source?.id ?? "")
    } catch (error) { pushError(lead.id, "reverse_evidence", safeVerificationError(error)) }
  }))
  await Promise.all(customsSettled)

  const refreshed = new Map((await context.repository.listLeads(scope)).map((lead) => [lead.id, lead]))
  const results = leadIds.flatMap((leadId) => {
    const lead = refreshed.get(leadId)
    if (!lead) return []
    const verification = lead.verification ?? { email: "unknown", phone: "unknown", reverseEvidence: "unknown" }
    const errors = errorsByLead.get(leadId) ?? []
    return [{ leadId, verification, ...(errors.length ? { errors } : {}) }]
  })
  let completed = 0, partial = 0, failed = 0
  for (const result of results) {
    const count = [result.verification.email, result.verification.phone, result.verification.reverseEvidence].filter((status) => status !== "unknown").length
    if (count === 3 && !result.errors) completed += 1
    else if (count > 0) partial += 1
    else failed += 1
  }
  await reservation.commit()
  return { results, summary: { requested: leadIds.length, completed, partial, failed } }
  } catch (error) {
    await reservation.release()
    throw error
  }
}

function safeVerificationError(error: unknown): string {
  if (error instanceof VerificationProviderError) return error.message
  return "Verification provider failed; previous result was preserved."
}

async function handleVerifyLead(leadId: string, context: SearchLeadsServerContext): Promise<Response> {
  let result
  try {
    result = await verifyLeadsThreeLevel([leadId], context)
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      return jsonResponse({ ok: false, error: providerError("quota", "credit_exhausted", "额度不足，请购买额度或升级套餐", false) }, 402)
    }
    throw error
  }
  const leadResult = result.results[0]
  if (!leadResult) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Lead ${leadId} was not found.`, false) }, 404)
  return jsonResponse({ ok: true, ...leadResult, summary: result.summary })
}

async function handleBatchVerifyLeads(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const body = recordValue(await readJsonBody(request))
  if (!Array.isArray(body.leadIds)) return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", "leadIds must be an array.", false) }, 400)
  const ids = uniqueStrings(body.leadIds.filter((value): value is string => typeof value === "string" && Boolean(value.trim())).map((value) => value.trim()))
  if (ids.length === 0) return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", "At least one leadId is required.", false) }, 400)
  if (ids.length > 100) return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", "At most 100 leads can be verified per request.", false) }, 422)
  let result
  try {
    result = await verifyLeadsThreeLevel(ids, context)
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      return jsonResponse({ ok: false, error: providerError("quota", "credit_exhausted", "额度不足，请购买额度或升级套餐", false) }, 402)
    }
    throw error
  }
  return jsonResponse({ ok: true, ...result })
}

async function handleUpdateLeadStage(leadId: string, request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const lead = await context.repository.getLead(leadId)
  if (!lead) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Lead ${leadId} was not found.`, false) }, 404)
  const body = recordValue(await readJsonBody(request))
  const nextStage = parseLeadStage(body.stage)
  if (!nextStage) return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", "Invalid lead stage.", false) }, 400)
  const reason = cleanString(body.reason) || "Manual stage update."
  const updated = await context.repository.updateLeadStage(leadId, nextStage, context.now())
  const history: LeadStageHistory = {
    id: `stage-${stableHash(`${lead.id}:${lead.stage}:${nextStage}:${context.now()}`)}`,
    leadId,
    fromStage: lead.stage,
    toStage: nextStage,
    reason,
    changedAt: context.now(),
  }
  await context.repository.appendStageHistory(history)
  return jsonResponse({ ok: true, lead: updated, history: await context.repository.listStageHistory(leadId) })
}

/**
 * 改联系人邮箱。之前填错一个字母就只能重建线索——公司、评分、证据、认领关系全部重来。
 */
async function handleUpdateLeadContactEmail(leadId: string, request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const lead = await context.repository.getLead(leadId)
  if (!lead) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Lead ${leadId} was not found.`, false) }, 404)
  const body = recordValue(await readJsonBody(request))
  const email = cleanString(body.email)?.toLowerCase()
  // 只挡明显不是邮箱的输入。真送不送得达由验证那一步回答，不在这里预判。
  if (!email || !isEmailSyntaxValid(email)) {
    return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", "A valid contact email is required.", false) }, 400)
  }
  const updated = await context.repository.updateLeadContactEmail(leadId, email, context.now())
  if (!updated) {
    return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Lead ${leadId} has no contact to update.`, false) }, 404)
  }
  return jsonResponse({ ok: true, lead: updated.lead, contact: updated.contact })
}

function handleProviderUsage(context: SearchLeadsServerContext): Promise<Response> {
  return context.repository.listUsage().then((records) => jsonResponse({
    ok: true,
    records,
    summary: summarizeUsage(records),
  }))
}


function parseCsv(text: string): Array<{ row: number; value: CsvLeadRow }> {
  const records = parseCsvRecords(text)
  if (records.length < 2) return []
  const headers = records[0].values.map((value) => value.toLowerCase().trim())
  return records.slice(1).map((record) => {
    const row: Record<string, string> = {}
    headers.forEach((header, index) => {
      row[header] = record.values[index]?.trim() ?? ""
    })
    return { row: record.row, value: csvRowFromRecord(row) }
  })
}

interface CsvLeadRow {
  company: string
  website: string
  importYetiSlug: string
  contact: string
  email: string
  title: string
  phone: string
  country: string
  city: string
  state: string
  source: string
}

function csvRowFromRecord(row: Record<string, unknown>): CsvLeadRow {
  return {
    company: firstString(row, ["company", "company_name", "公司"]),
    website: firstString(row, ["website", "domain", "site", "官网"]),
    importYetiSlug: firstString(row, ["importyetislug", "import_yeti_slug", "company_slug", "slug"]),
    contact: firstString(row, ["contact", "name", "full_name", "联系人"]),
    email: firstString(row, ["email", "邮箱"]),
    title: firstString(row, ["title", "position", "职位"]),
    phone: firstString(row, ["phone", "电话"]),
    country: firstString(row, ["country", "国家"]),
    city: firstString(row, ["city", "城市"]),
    state: firstString(row, ["state", "region", "州"]),
    source: firstString(row, ["source", "来源"]) || "csv",
  }
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const values = value.map(cleanString).filter((item): item is string => Boolean(item))
  return values.length ? [...new Set(values)].slice(0, 32) : undefined
}

function parseSearchIcp(value: unknown): SearchIcp | undefined {
  const body = recordValue(value)
  const annual = recordValue(body.annualPurchaseMin)
  const amount = numberValue(annual.amount)
  const currency = cleanString(annual.currency)
  const annualPurchaseMin: SearchIcp["annualPurchaseMin"] = amount && amount > 0 && (currency === "EUR" || currency === "USD" || currency === "CNY")
    ? { amount, currency: currency as "EUR" | "USD" | "CNY" }
    : undefined
  const icp: SearchIcp = {
    ...(isIcpBuyerRole(body.role) ? { role: body.role } : {}),
    industryKeywords: stringArray(body.industryKeywords),
    countries: stringArray(body.countries),
    personTitles: stringArray(body.personTitles),
    seniorities: stringArray(body.seniorities),
    employeeRanges: stringArray(body.employeeRanges),
    departments: stringArray(body.departments),
    annualPurchaseMin,
  }
  return Object.values(icp).some((value) => value !== undefined && (Array.isArray(value) ? value.length > 0 : true)) ? icp : undefined
}

export function parseSearchJobInputResult(value: unknown): { ok: true; input: SearchJobInput } | { ok: false; error: ProviderErrorBody } {
  const body = recordValue(value)
  const query = cleanString(body.query)
  if (!query) return { ok: false, error: providerError("task3", "validation_failed", "Search query is required.", false) }
  const detailLevel = cleanString(body.detailLevel) === "discovery" ? "discovery" : undefined
  return {
    ok: true,
    input: {
      query,
      // Discovery is cheap (company-only, no per-company enrichment) so it can pull up to 1000 real
      // companies per query via Apollo pagination. Full mode stays capped at 100 (each company runs
      // ~24s of enrichment — a larger batch would overrun the gateway timeout).
      limit: clampInt(numberValue(body.limit) ?? 20, 1, detailLevel === "discovery" ? 1000 : 100),
      location: cleanString(body.location),
      radiusMiles: numberValue(body.radiusMiles),
      country: cleanString(body.country),
      countries: stringArray(body.countries),
      buyerType: cleanString(body.buyerType),
      icp: parseSearchIcp(body.icp),
      detailLevel,
    },
  }
}

async function parseSearchJobInput(request: Request): Promise<{ ok: true; input: SearchJobInput } | { ok: false; error: ProviderErrorBody }> {
  return parseSearchJobInputResult(await readJsonBody(request))
}

function canonicalSearchInput(input: SearchJobInput): SearchJobInput {
  return {
    query: normalizeName(input.query),
    limit: input.limit,
    location: normalizeName(input.location ?? ""),
    radiusMiles: input.radiusMiles,
    country: normalizeName(input.country ?? ""),
    countries: input.countries?.map(normalizeName).filter(Boolean),
    buyerType: normalizeName(input.buyerType ?? ""),
    icp: input.icp,
  }
}


