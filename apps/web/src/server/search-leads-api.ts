import { isIcpBuyerRole, type IcpBuyerRole } from "../lib/search-leads/icp-vocabulary"
import { apolloBuyerVocabulary } from "./icp-provider-mapping"
import { isEmailSyntaxValid } from "../lib/email/email-syntax"
import { randomUUID } from "node:crypto"

import { buyerSearchStrategySchema } from "@aivoya/contracts"
import type { ProviderErrorCategory } from "../lib/buyer-intelligence/contracts"
import { parseCsvRecords } from "../lib/csv/rfc4180"
import { normalizeWebsiteUrl } from "../lib/url/normalize-website-url"
import {
  normalizeCompleteImportYetiProfile,
  sanitizeImportYetiProfileData,
} from "./importyeti-company-profile"
import type { CompanyTradeDetail as ImportYetiCompanyTradeDetail } from "./importyeti-company-profile"
import {
  createInMemoryImportYetiCompanyProfileRepositoryFactory,
  type SafeProviderValue,
  type ImportYetiCompanyProfileRepository,
  type ImportYetiCompanyProfileSnapshot,
} from "./importyeti-company-profile-repository"
import { generateImportYetiSalesBrief } from "./importyeti-sales-brief"
import { compileMarketSearchStrategy, MarketSearchStrategyCompileError } from "./market-search-strategy-compiler"
import type { MarketSearchStrategyRepository } from "./market-search-strategy-prisma-repository"
import type { RequestActor } from "./request-actor"
import { createEverifyProvider, VerificationProviderError } from "./everify-provider"
import { createPverifyProvider } from "./pverify-provider"
import { createImportYetiVerificationProvider } from "./importyeti-verification-provider"
import { reserveCredit, QuotaExceededError } from "./quota-gate"
import { handleLeadBuyerReport, type BuyerReportDependencies, type BuyerReportTradeDetail } from './lead-buyer-report'
import type { BuyerReportSourceStatus, LeadBuyerReport } from '../lib/search-leads/buyer-report'

export type {
  CompanyTradeDetail as ImportYetiCompanyTradeDetail,
  CompleteImportYetiCompanyProfile,
  ImportYetiHsCodeNode,
  ImportYetiProfileRow,
} from "./importyeti-company-profile"

export interface SearchLeadsServerEnv {
  TRADE_DATA_PROVIDER?: string
  IMPORTYETI_API_KEY?: string
  IMPORTYETI_BASE_URL?: string
  IMPORTYETI_SEARCH_URL?: string
  IMPORTYETI_SEARCH_CREDIT_COST?: string
  LEAD_SEARCH_PROVIDER?: string
  OUTSCRAPER_API_KEY?: string
  OUTSCRAPER_CONTACTS_ENRICHMENT?: string
  COMPANY_DISCOVERY_PROVIDER?: string
  LEAD_ENRICHMENT_PROVIDER?: string
  APOLLO_API_KEY?: string
  APOLLO_ENABLE_PERSON_ENRICHMENT?: string
  PEOPLEDATALABS_API_KEY?: string
  PEOPLEDATALABS_MAX_CONTACTS_PER_COMPANY?: string
  PEOPLEDATALABS_MAX_COMPANIES_PER_SEARCH?: string
  EMAIL_VERIFICATION_PROVIDER?: string
  EMAIL_VERIFIER_API_KEY?: string
  ZEROBOUNCE_API_KEY?: string
  EMAIL_VERIFY_MCP_URL?: string
  EMAIL_VERIFY_MCP_TOKEN?: string
  PHONE_VERIFY_MCP_URL?: string
  PHONE_VERIFY_MCP_TOKEN?: string
  LEAD_INTELLIGENCE_PROVIDER?: string
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
}

export type SearchLeadsFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

const SEARCH_CACHE_VERSION = "task3-provider-chain-v4-enriched"
const MANUAL_CUSTOMER_LICENSE = "User provided business contact; tenant is responsible for source permission."
export const SOCIAL_ENRICHMENT_RETRY_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000
const IMPORTYETI_DISCOVERY_RESULT_CAP = 3

export interface SearchLeadsServerContext {
  actor: RequestActor
  env: SearchLeadsServerEnv
  fetch?: SearchLeadsFetch
  now: () => string
  repository: SearchLeadsRepository
  importYetiProfileRepository: ImportYetiCompanyProfileRepository
  marketSearchStrategyRepository?: MarketSearchStrategyRepository
}

export type TradeDetailCacheState = "miss" | "durable_hit" | "idempotency_hit"

export interface CompanyTradeDetailResponse {
  ok: true
  detail: ImportYetiCompanyTradeDetail
  cacheState: TradeDetailCacheState
  fetchedAt: string
  requestCost?: number
  schemaVersion: string
}

export type LeadStage = "new" | "verified" | "qualified" | "in_campaign" | "disqualified"
export type VerificationStatus = "verified" | "risky" | "undeliverable" | "unknown"
export type SourceMode = "mock" | "live" | "manual" | "cached"
export type LeadSquareStatus = "LISTED" | "HIDDEN"
export type UserLeadRelationType = "SEARCHED" | "CLAIMED" | "IMPORTED"
export type UserLeadRelationStatus = "ACTIVE" | "RELEASED"
export type LeadClaimState = "AVAILABLE" | "ALREADY_IN_MY_LEADS" | "CLAIMED_BY_OTHER"

export interface MyLeadRelation {
  relationType: UserLeadRelationType
  status: UserLeadRelationStatus
  claimedAt?: string
  releasedAt?: string
  updatedAt: string
  version: number
}

export interface SearchIcp {
  /** 我们自己的角色枚举。供应商词汇在 icp-provider-mapping 里翻译，不进这个接口。 */
  role?: IcpBuyerRole
  industryKeywords?: string[]
  countries?: string[]
  personTitles?: string[]
  seniorities?: string[]
  employeeRanges?: string[]
  departments?: string[]
  annualPurchaseMin?: { amount: number; currency: "EUR" | "USD" | "CNY" }
}

export interface SearchJobInput {
  query: string
  limit: number
  location?: string
  radiusMiles?: number
  country?: string
  countries?: string[]
  buyerType?: string
  /** "discovery" returns company-only results fast (skips per-company contact/email/AI enrichment). */
  detailLevel?: "discovery" | "full"
  /** Ideal-customer-profile filters (extracted from the query) — drives Apollo People discovery. */
  icp?: SearchIcp
}

type CompanyCandidate = Omit<CompanyRecord, "id" | "createdAt" | "updatedAt" | "sourceIds">

export interface SearchSource {
  id: string
  providerId: string
  operation: string
  mode: SourceMode
  status: "completed" | "failed"
  capturedAt: string
  requestId?: string
  license: string
  error?: ProviderErrorBody
}

export interface CompanySocialLinks {
  linkedin?: string
  facebook?: string
  twitter?: string
  instagram?: string
  youtube?: string
  tiktok?: string
}

export type CompanySocialEnrichmentStatus = "found" | "no_match"

/** Real US import records from ImportYeti (customs bill-of-lading data). */
export interface CompanyTradeStats {
  shipments?: number
  matchedShipments?: number
  teu?: number
  products?: string[]
  hsCodes?: string[]
  originPorts?: string[]
  entryPorts?: string[]
}

export interface TradeSupplier {
  name: string
  country?: string
  shipments12m?: number
  businessLength?: string
  isNew?: boolean
}

/**
 * Deep buyer intelligence from ImportYeti's per-company detail endpoint
 * (1 credit/company on a cache miss or forced refresh). Loaded when a buyer card is opened.
 */
export interface CompanyTradeDetail {
  slug: string
  capturedAt: string
  lastShipmentDate?: string
  firstShipmentDate?: string
  activeYears?: number
  monthsSinceLastShipment?: number
  trend?: "increasing" | "declining" | "steady"
  monthlyTeuRecent?: number
  monthlyTeuPrior?: number
  totalShipments?: number
  chinaShipmentSharePct?: number
  suppliers?: TradeSupplier[]
  newSupplierSignal?: boolean
}
export interface CompanyRecord {
  id: string
  name: string
  normalizedName: string
  importYetiSlug?: string
  domain?: string
  website?: string
  phone?: string
  address?: string
  country?: string
  state?: string
  city?: string
  category?: string
  rating?: number
  reviewCount?: number
  socialLinks?: CompanySocialLinks
  socialEnrichmentStatus?: CompanySocialEnrichmentStatus
  socialEnrichmentCheckedAt?: string
  socialEnrichmentRetryAt?: string
  employees?: number
  revenue?: string
  industry?: string
  foundedYear?: number
  description?: string
  tradeStats?: CompanyTradeStats
  tradeCapturedAt?: string
  sourceIds: string[]
  createdAt: string
  updatedAt: string
}

/**
 * 改邮箱的结果。改完必须把验证状态退回 unknown：旧地址验过不代表新地址收得到，
 * 沿用旧徽章会让人以为这封一定送得达。
 */
export interface UpdateLeadContactEmailResult {
  lead: LeadRecord
  contact: ContactRecord
}

export interface ContactRecord {
  id: string
  companyId: string
  fullName: string
  title?: string
  email?: string
  phone?: string
  linkedinUrl?: string
  verificationStatus: VerificationStatus
  sourceIds: string[]
  enrichedAt?: string
  createdAt: string
  updatedAt: string
}

export interface LeadEvidence {
  id: string
  leadId?: string
  companyId: string
  contactId?: string
  providerId: string
  sourceId: string
  claim: string
  capturedAt: string
  observedAt?: string
  confidence: number
  license: string
}

export interface LeadScores {
  credibility: number
  maturity: number
  priority: number
  reasons: string[]
}

export interface LeadRecord {
  id: string
  companyId: string
  contactId?: string
  stage: LeadStage
  sourceIds: string[]
  evidenceIds: string[]
  scores: LeadScores
  verificationStatus: VerificationStatus
  squareStatus?: LeadSquareStatus
  createdByUserId?: string
  /** WorkspaceMember id this lead is assigned to (线索归属), when assigned. */
  ownerMemberId?: string
  /** Assigned owner's display name, batch-resolved for list rendering. */
  ownerName?: string
  createdAt: string
  updatedAt: string
}

export interface SearchLeadResult {
  id: string
  company: CompanyRecord
  contact?: ContactRecord
  lead?: LeadRecord
  scores: LeadScores
  evidence: LeadEvidence[]
  matchReasons: string[]
  /** Present for full-detail results; omitted for fast discovery-only results. */
  intelligence?: LeadIntelligence
  buyerReport?: LeadBuyerReport
  verification: {
    phone: VerificationStatus
    email: VerificationStatus
    reverseEvidence: VerificationStatus
  }
}

export interface LeadOutreachDrafts {
  email: string
  linkedin: string
  whatsapp: string
}

export interface LeadIntelligence {
  fitSummary: string
  companyOverview: string
  buyingLikelihood: "高" | "中" | "低"
  whyMatches: string[]
  evidenceSummary: string[]
  whoToContact: string
  outreachAngle: string
  drafts: LeadOutreachDrafts
  dataSources: string[]
}

export interface SearchJobRecord {
  id: string
  query: SearchJobInput
  status: "completed" | "failed"
  cacheState: "miss" | "search_cache_hit" | "idempotency_hit" | "provider_fallback"
  resultCount: number
  sourceIds: string[]
  error?: ProviderErrorBody
  createdAt: string
  completedAt?: string
}

export interface ProviderUsageEntry {
  id: string
  providerId: string
  operation: string
  credits: number
  totalCallCount: number
  cachedCallCount: number
  newCallCount: number
  status: "completed" | "failed" | "cached"
  requestId?: string
  searchJobId?: string
  recordedAt: string
}

/** Contact data changes faster than company/social/trade data; keep paid results for one week. */
export const CONTACT_ENRICHMENT_FRESHNESS_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export interface LeadVerificationChannels {
  email: VerificationStatus
  phone: VerificationStatus
  reverseEvidence: VerificationStatus
}

export interface VerificationResult {
  id: string
  leadId: string
  providerId: string
  channel: "email" | "phone" | "reverse_evidence"
  status: VerificationStatus
  capturedAt: string
  sourceId: string
}

export interface LeadStageHistory {
  id: string
  leadId: string
  fromStage: LeadStage
  toStage: LeadStage
  reason: string
  changedAt: string
}

export interface ProviderErrorBody {
  providerId: string
  category: ProviderErrorCategory
  message: string
  retryable: boolean
  statusCode?: number
  requestId?: string
}

export interface ManualCustomerInput {
  company: {
    name: string
    website?: string
    category?: string
    country?: string
    state?: string
    city?: string
    address?: string
    phone?: string
  }
  contact: {
    fullName: string
    title?: string
    email?: string
    phone?: string
    linkedinUrl?: string
  }
}

export interface SaveManualCustomerInput {
  actor: RequestActor
  customer: ManualCustomerInput
  source: SearchSource
  evidence: Omit<LeadEvidence, "companyId" | "contactId" | "leadId">
  createdAt: string
}

export interface SaveManualCustomerResult {
  lead: LeadRecord & {
    company: CompanyRecord
    contact: ContactRecord
    evidence: LeadEvidence[]
  }
  duplicate: boolean
}

export class ManualCustomerConflictError extends Error {
  constructor() {
    super("Contact email is already assigned to another company.")
    this.name = "ManualCustomerConflictError"
  }
}

export class ManualCustomerIdentityAmbiguityError extends Error {
  constructor() {
    super("Manual customer identity is ambiguous")
    this.name = "ManualCustomerIdentityAmbiguityError"
  }
}

export class LeadNotFoundError extends Error {}
export class LeadNotListedError extends Error {}
export class LeadAlreadyClaimedError extends Error {}

export interface LeadPoolSummary {
  /** All persisted Lead rows for the tenant (not the paged/capped list). */
  leadCount: number
  /** All persisted Company rows for the tenant. */
  companyCount: number
  pendingCount: number
  highRiskCount: number
  fullyVerifiedCount: number
  fullyVerifiedRate: number
  verificationPassRate: number
  averageCredibility: number
  averagePriority: number
  highPriorityCount: number
}

function latestLeadVerification(
  leadId: string,
  verifications: ReadonlyArray<VerificationResult>,
): LeadVerificationChannels {
  const latest = new Map<VerificationResult["channel"], VerificationResult>()
  for (const item of verifications) {
    if (item.leadId !== leadId) continue
    const prior = latest.get(item.channel)
    if (!prior || Date.parse(item.capturedAt) >= Date.parse(prior.capturedAt)) latest.set(item.channel, item)
  }
  return {
    email: latest.get("email")?.status ?? "unknown",
    phone: latest.get("phone")?.status ?? "unknown",
    reverseEvidence: latest.get("reverse_evidence")?.status ?? "unknown",
  }
}

/** Pure aggregate used by both the in-memory and Prisma repositories. */
export function summarizeLeadPool(
  leads: Array<Pick<LeadRecord, "id" | "stage" | "scores" | "verificationStatus">>,
  companyCount: number,
  verifications: Array<Pick<VerificationResult, "leadId" | "channel" | "status" | "capturedAt">>,
): LeadPoolSummary {
  const latest = new Map<string, Pick<VerificationResult, "leadId" | "channel" | "status" | "capturedAt">>()
  for (const item of verifications) {
    const key = `${item.leadId}:${item.channel}`
    const prior = latest.get(key)
    if (!prior || Date.parse(item.capturedAt) >= Date.parse(prior.capturedAt)) latest.set(key, item)
  }
  let pendingCount = 0
  let highRiskCount = 0
  let fullyVerifiedCount = 0
  let credibility = 0
  let priority = 0
  let highPriorityCount = 0
  let verifiedLeadCount = 0
  for (const lead of leads) {
    if (lead.verificationStatus === "verified") verifiedLeadCount++
    else if (lead.verificationStatus !== "undeliverable") pendingCount++
    if (lead.verificationStatus === "undeliverable" || lead.stage === "disqualified") highRiskCount++
    const channels = ["email", "phone", "reverse_evidence"] as const
    if (channels.every((channel) => latest.get(`${lead.id}:${channel}`)?.status === "verified")) fullyVerifiedCount++
    credibility += Number.isFinite(lead.scores.credibility) ? lead.scores.credibility : 0
    priority += Number.isFinite(lead.scores.priority) ? lead.scores.priority : 0
    if (lead.scores.priority >= 80) highPriorityCount++
  }
  const leadCount = leads.length
  return {
    leadCount,
    companyCount,
    pendingCount,
    highRiskCount,
    fullyVerifiedCount,
    fullyVerifiedRate: leadCount > 0 ? (fullyVerifiedCount / leadCount) * 100 : 0,
    verificationPassRate: leadCount > 0 ? (verifiedLeadCount / leadCount) * 100 : 0,
    averageCredibility: leadCount > 0 ? credibility / leadCount : 0,
    averagePriority: leadCount > 0 ? priority / leadCount : 0,
    highPriorityCount,
  }
}

export interface LeadPageQuery {
  page: number
  pageSize: 20 | 50 | 100
  q: string
  tab: "pool" | "all" | "pending" | "risk"
  view: "square" | "mine"
  relation?: UserLeadRelationType
  /** Restrict to members of this Customer Group. Ownership is enforced against the caller's userId. */
  group?: string
  countries: string[]
  stages: string[]
  sources: string[]
  verifications: Array<"phone" | "email" | "customs">
  scoreBand: "all" | "high" | "mid" | "low"
  sort: "priority" | "company" | "recent"
  dir: "asc" | "desc"
}

export interface LeadPageMetadata {
  page: number
  pageSize: number
  total: number
  totalPages: number
  startItem: number
  endItem: number
}

export interface LeadPageResult {
  leads: Array<LeadRecord & {
    company: CompanyRecord
    contact?: ContactRecord
    evidence: LeadEvidence[]
    verification?: LeadVerificationChannels
    sourceCategory: "搜索" | "手动添加" | "桌面端导入" | "海外线索"
    myRelations: MyLeadRelation[]
    claimState: LeadClaimState
  }>
  page: LeadPageMetadata
  facets: { countries: string[] }
}

/**
 * Restricts a lead read to a single user's visible pool: leads they created
 * (`createdByUserId`) OR leads assigned to a WorkspaceMember linked to their account.
 * A null scope (admins) sees the whole tenant.
 */
export interface LeadOwnershipScope {
  userId: string
}

/** Admins see the full tenant pool; everyone else is scoped to own + assigned leads. */
export function leadScopeForActor(actor: RequestActor): LeadOwnershipScope | null {
  return actor.role === "admin" ? null : { userId: actor.userId }
}

export interface SearchLeadsRepository {
  getJob(id: string): Promise<SearchJobRecord | null>
  saveJob(job: SearchJobRecord, results: SearchLeadResult[]): Promise<void>
  getResults(jobId: string): Promise<SearchLeadResult[]>
  getJobIdByIdempotencyKey(key: string): Promise<string | null>
  saveIdempotencyKey(key: string, jobId: string): Promise<void>
  getJobIdByCacheKey(key: string): Promise<string | null>
  saveCacheKey(key: string, jobId: string): Promise<void>
  appendSource(source: SearchSource): Promise<void>
  getSource(id: string): Promise<SearchSource | null>
  upsertCompany(input: Omit<CompanyRecord, "id" | "createdAt" | "updatedAt">): Promise<{ company: CompanyRecord; duplicate: boolean }>
  getCompanyByDomain(domain: string): Promise<CompanyRecord | null>
  updateCompanyProfile(id: string, patch: Partial<CompanyRecord>): Promise<CompanyRecord | null>
  findLeadByImportIdentity(input: { domain?: string; email?: string }): Promise<(LeadRecord & { company: CompanyRecord; contact?: ContactRecord; evidence: LeadEvidence[] }) | null>
  updateCompanyTradeSnapshot(importYetiSlug: string, tradeStats: CompanyTradeStats, capturedAt: string): Promise<number>
  getCompanyTradeDetail(importYetiSlug: string): Promise<CompanyTradeDetail | null>
  saveCompanyTradeDetail(detail: CompanyTradeDetail, usage?: ProviderUsageEntry): Promise<void>
  upsertContact(input: Omit<ContactRecord, "id" | "createdAt" | "updatedAt">): Promise<{ contact: ContactRecord; duplicate: boolean }>
  upsertLead(input: Omit<LeadRecord, "id" | "createdAt" | "updatedAt">): Promise<{ lead: LeadRecord; duplicate: boolean }>
  upsertLeadWithRelation(input: Omit<LeadRecord, "id" | "createdAt" | "updatedAt">, relation: { userId: string; relationType: UserLeadRelationType; now: string }): Promise<{ lead: LeadRecord; duplicate: boolean }>
  activateLeadRelation(leadId: string, userId: string, relationType: UserLeadRelationType, now: string): Promise<MyLeadRelation | null>
  getLead(id: string, userId?: string): Promise<(LeadRecord & { company: CompanyRecord; contact?: ContactRecord; contacts?: ContactRecord[]; evidence: LeadEvidence[]; verification?: LeadVerificationChannels; myRelations?: MyLeadRelation[]; claimState?: LeadClaimState }) | null>
  getLeadsForVerification(ids: readonly string[], scope?: LeadOwnershipScope | null): Promise<Array<LeadRecord & { company: CompanyRecord; contact?: ContactRecord; evidence: LeadEvidence[]; verification?: LeadVerificationChannels }>>
  listLeads(scope?: LeadOwnershipScope | null): Promise<Array<LeadRecord & { company: CompanyRecord; contact?: ContactRecord; evidence: LeadEvidence[]; verification?: LeadVerificationChannels }>>
  listLeadPage(input: LeadPageQuery, userId: string): Promise<LeadPageResult>
  getLeadPoolSummary(scope?: LeadOwnershipScope | null): Promise<LeadPoolSummary>
  appendEvidence(evidence: LeadEvidence): Promise<void>
  appendUsage(entry: ProviderUsageEntry): Promise<void>
  listUsage(): Promise<ProviderUsageEntry[]>
  appendVerification(result: VerificationResult): Promise<void>
  appendStageHistory(entry: LeadStageHistory): Promise<void>
  listStageHistory(leadId: string): Promise<LeadStageHistory[]>
  updateLeadStage(leadId: string, stage: LeadStage, now: string): Promise<LeadRecord | null>
  updateLeadContactEmail(leadId: string, email: string, now: string): Promise<UpdateLeadContactEmailResult | null>
  saveManualCustomer(input: SaveManualCustomerInput): Promise<SaveManualCustomerResult>
  claimLead(leadId: string, userId: string, now: string): Promise<{ outcome: "CLAIMED" | "REACTIVATED" | "ALREADY_IN_MY_LEADS"; relation: MyLeadRelation | null; claimState: LeadClaimState }>
  releaseLead(leadId: string, userId: string, now: string): Promise<{ outcome: "RELEASED" | "ALREADY_RELEASED"; releasedRelationTypes: UserLeadRelationType[]; releasedAt?: string }>
  listCompanyContacts(companyId: string): Promise<ContactRecord[]>
  setLeadPrimaryContact(leadId: string, contactId: string, now: string): Promise<void>
}

export interface SearchLeadsRepositoryFactory {
  forTenant(tenantId: string): SearchLeadsRepository
}

export function createInMemorySearchLeadsRepository(
  seed: { groups?: ReadonlyArray<{ id: string; userId: string; leadIds: readonly string[] }> } = {},
): SearchLeadsRepository {
  // Optional Customer Group seed so the group filter (and its per-owner isolation) is unit-testable
  // without a database. Read live (not copied) so a test can seed leads first, capture their ids,
  // then populate a group's leadIds before querying. In production these tables live in Prisma.
  const groupSeed = seed.groups ?? []
  const jobs = new Map<string, SearchJobRecord>()
  const resultsByJob = new Map<string, SearchLeadResult[]>()
  const idempotency = new Map<string, string>()
  const cache = new Map<string, string>()
  let sources = new Map<string, SearchSource>()
  let companies = new Map<string, CompanyRecord>()
  let companyKeys = new Map<string, string>()
  const tradeDetails = new Map<string, CompanyTradeDetail>()
  let contacts = new Map<string, ContactRecord>()
  let contactKeys = new Map<string, string>()
  let leads = new Map<string, LeadRecord>()
  let leadKeys = new Map<string, string>()
  const relations = new Map<string, MyLeadRelation & { leadId: string; userId: string }>()
  let evidence = new Map<string, LeadEvidence>()
  const usage: ProviderUsageEntry[] = []
  const stageHistory: LeadStageHistory[] = []
  const verifications: VerificationResult[] = []

  return {
    async getJob(id) {
      return jobs.get(id) ?? null
    },
    async saveJob(job, results) {
      jobs.set(job.id, job)
      resultsByJob.set(job.id, results)
    },
    async getResults(jobId) {
      return resultsByJob.get(jobId) ?? []
    },
    async getJobIdByIdempotencyKey(key) {
      return idempotency.get(key) ?? null
    },
    async saveIdempotencyKey(key, jobId) {
      idempotency.set(key, jobId)
    },
    async getJobIdByCacheKey(key) {
      return cache.get(key) ?? null
    },
    async saveCacheKey(key, jobId) {
      cache.set(key, jobId)
    },
    async appendSource(source) {
      sources.set(source.id, source)
    },
    async getSource(id) {
      return sources.get(id) ?? null
    },
    async upsertCompany(input) {
      const key = companyDedupKey(input)
      const existingId = companyKeys.get(key)
      if (existingId) {
        const existing = companies.get(existingId)
        if (existing) {
          const merged = {
            ...existing,
            ...withoutEmpty(input),
            sourceIds: uniqueStrings([...existing.sourceIds, ...input.sourceIds]),
            updatedAt: currentIsoFallback(existing.updatedAt),
          }
          companies.set(existing.id, merged)
          return { company: merged, duplicate: true }
        }
      }
      const company = {
        ...input,
        id: `company-${stableHash(key)}`,
        createdAt: isoNow(),
        updatedAt: isoNow(),
      }
      companyKeys.set(key, company.id)
      companies.set(company.id, company)
      return { company, duplicate: false }
    },
    async getCompanyByDomain(domain) {
      const normalizedDomain = normalizeDomain(domain)
      return Array.from(companies.values()).find((company) => normalizeDomain(company.domain ?? "") === normalizedDomain) ?? null
    },
    async updateCompanyProfile(id, patch) {
      const company = companies.get(id)
      if (!company) return null
      const updated = { ...company, ...withoutEmpty(patch), id, name: company.name, normalizedName: company.normalizedName, sourceIds: uniqueStrings([...company.sourceIds, ...(patch.sourceIds ?? [])]) }
      companies.set(id, updated)
      return updated
    },
    async findLeadByImportIdentity(input) {
      const email = input.email?.toLowerCase()
      const contact = email
        ? Array.from(contacts.values()).find((candidate) => candidate.email?.toLowerCase() === email)
        : undefined
      const domain = input.domain ? normalizeDomain(input.domain) : ""
      const company = domain
        ? Array.from(companies.values()).find((candidate) => normalizeDomain(candidate.domain ?? "") === domain)
        : undefined
      const lead = Array.from(leads.values()).find((candidate) => (
        (contact && candidate.contactId === contact.id) || (company && candidate.companyId === company.id)
      ))
      return lead ? expandLead(lead, companies, contacts, evidence) : null
    },
    async updateCompanyTradeSnapshot(importYetiSlug, tradeStats, capturedAt) {
      let updated = 0
      for (const [id, company] of companies) {
        if (company.importYetiSlug?.toLowerCase() !== importYetiSlug.toLowerCase()) continue
        companies.set(id, {
          ...company,
          tradeStats: { ...company.tradeStats, ...tradeStats },
          tradeCapturedAt: capturedAt,
          updatedAt: capturedAt,
        })
        updated += 1
      }
      return updated
    },
    async getCompanyTradeDetail(importYetiSlug) {
      const detail = tradeDetails.get(importYetiSlug.toLowerCase())
      return detail ? cloneCompanyTradeDetail(detail) : null
    },
    async saveCompanyTradeDetail(detail, usageEntry) {
      tradeDetails.set(detail.slug.toLowerCase(), cloneCompanyTradeDetail(detail))
      for (const [id, company] of companies) {
        if (company.importYetiSlug?.toLowerCase() !== detail.slug.toLowerCase()) continue
        companies.set(id, {
          ...company,
          tradeStats: detail.totalShipments === undefined
            ? company.tradeStats
            : { ...company.tradeStats, shipments: detail.totalShipments },
          tradeCapturedAt: detail.capturedAt,
          updatedAt: detail.capturedAt,
        })
      }
      if (usageEntry) usage.push(usageEntry)
    },
    async upsertContact(input) {
      const key = contactDedupKey(input)
      const existingId = contactKeys.get(key)
      if (existingId) {
        const existing = contacts.get(existingId)
        if (existing) {
          const merged = {
            ...existing,
            ...withoutEmpty(input),
            sourceIds: uniqueStrings([...existing.sourceIds, ...input.sourceIds]),
            updatedAt: currentIsoFallback(existing.updatedAt),
          }
          contacts.set(existing.id, merged)
          return { contact: merged, duplicate: true }
        }
      }
      const contact = {
        ...input,
        id: `contact-${stableHash(key)}`,
        createdAt: isoNow(),
        updatedAt: isoNow(),
      }
      contactKeys.set(key, contact.id)
      contacts.set(contact.id, contact)
      return { contact, duplicate: false }
    },
    async upsertLead(input) {
      const key = leadDedupKey(input)
      const existingId = leadKeys.get(key)
      if (existingId) {
        const existing = leads.get(existingId)
        if (existing) {
          const merged = {
            ...existing,
            ...input,
            // The first discoverer is immutable provenance. Later searches create their own
            // SEARCHED relation instead of taking over this field.
            createdByUserId: existing.createdByUserId,
            // Ownership only backfills, never overwrites (mirrors the Prisma repository): the
            // desktop sync re-upserts every 30s and must not undo a manual reassignment.
            ownerMemberId: existing.ownerMemberId ?? input.ownerMemberId,
            sourceIds: uniqueStrings([...existing.sourceIds, ...input.sourceIds]),
            evidenceIds: uniqueStrings([...existing.evidenceIds, ...input.evidenceIds]),
            updatedAt: isoNow(),
          }
          leads.set(existing.id, merged)
          return { lead: merged, duplicate: true }
        }
      }
      const lead = {
        ...input,
        squareStatus: input.squareStatus ?? "LISTED",
        id: `lead-${stableHash(key)}`,
        createdAt: isoNow(),
        updatedAt: isoNow(),
      }
      leadKeys.set(key, lead.id)
      leads.set(lead.id, lead)
      return { lead, duplicate: false }
    },
    async upsertLeadWithRelation(input, relation) {
      const key = leadDedupKey(input)
      const existingId = leadKeys.get(key)
      let result: { lead: LeadRecord; duplicate: boolean }
      if (existingId && leads.has(existingId)) {
        const existing = leads.get(existingId)!
        const merged: LeadRecord = {
          ...existing,
          ...input,
          createdByUserId: existing.createdByUserId,
          ownerMemberId: existing.ownerMemberId ?? input.ownerMemberId,
          squareStatus: "LISTED",
          sourceIds: uniqueStrings([...existing.sourceIds, ...input.sourceIds]),
          evidenceIds: uniqueStrings([...existing.evidenceIds, ...input.evidenceIds]),
          updatedAt: relation.now,
        }
        leads.set(existing.id, merged)
        result = { lead: merged, duplicate: true }
      } else {
        const lead: LeadRecord = {
          ...input,
          squareStatus: "LISTED",
          id: `lead-${stableHash(key)}`,
          createdAt: relation.now,
          updatedAt: relation.now,
        }
        leadKeys.set(key, lead.id)
        leads.set(lead.id, lead)
        result = { lead, duplicate: false }
      }
      await activateInMemoryRelation(result.lead.id, relation.userId, relation.relationType, relation.now)
      return result
    },
    async activateLeadRelation(leadId, userId, relationType, now) {
      return activateInMemoryRelation(leadId, userId, relationType, now)
    },
    async getLead(id, userId) {
      const lead = leads.get(id)
      if (!lead) return null
      const companyContacts = Array.from(contacts.values()).filter((contact) => contact.companyId === lead.companyId)
      const mine = userId ? activeInMemoryRelations(userId, id) : []
      return {
        ...expandLead(lead, companies, contacts, evidence),
        contacts: rankContacts(companyContacts),
        verification: latestLeadVerification(id, verifications),
        ...(userId ? { myRelations: mine, claimState: inMemoryClaimState(userId, id) } : {}),
      }
    },
    async getLeadsForVerification(ids, scope) {
      return ids.flatMap((id) => {
        const lead = leads.get(id)
        if (!lead || !inMemoryLeadInScope(lead, scope)) return []
        return [{ ...expandLead(lead, companies, contacts, evidence), verification: latestLeadVerification(id, verifications) }]
      })
    },
    async listLeads(scope) {
      return Array.from(leads.values())
        .filter((lead) => inMemoryLeadInScope(lead, scope))
        .map((lead) => ({ ...expandLead(lead, companies, contacts, evidence), verification: latestLeadVerification(lead.id, verifications) }))
    },
    async listLeadPage(input, userId) {
      let items = Array.from(leads.values())
        .filter((lead) => {
          if (input.group) {
            // Unknown group, or one owned by another user, matches nothing — never leaks membership.
            const group = groupSeed.find((entry) => entry.id === input.group)
            if (!group || group.userId !== userId || !group.leadIds.includes(lead.id)) return false
          }
          return input.view === "square"
            ? lead.squareStatus !== "HIDDEN"
            : activeInMemoryRelations(userId, lead.id).some((relation) => !input.relation || relation.relationType === input.relation)
        })
        .map((lead) => {
          const expanded = expandLead(lead, companies, contacts, evidence)
          return {
            ...expanded,
            verification: latestLeadVerification(lead.id, verifications),
            sourceCategory: leadSourceCategory(lead.sourceIds),
            myRelations: activeInMemoryRelations(userId, lead.id),
            claimState: inMemoryClaimState(userId, lead.id),
          }
        })
      const filteredItems = filterInMemoryLeadPage(items, input, verifications)
      items = filteredItems.map((item) => ({
        ...item,
        verification: item.verification ?? latestLeadVerification(item.id, verifications),
      }))
      items.sort((left, right) => compareLeadPageRows(left, right, input))
      const total = items.length
      const totalPages = Math.max(1, Math.ceil(total / input.pageSize))
      const page = Math.min(input.page, totalPages)
      const start = (page - 1) * input.pageSize
      return {
        leads: items.slice(start, start + input.pageSize),
        page: {
          page,
          pageSize: input.pageSize,
          total,
          totalPages,
          startItem: total ? start + 1 : 0,
          endItem: Math.min(start + input.pageSize, total),
        },
        facets: { countries: uniqueStrings(Array.from(companies.values()).map((company) => company.country ?? "").filter(Boolean)).sort() },
      }
    },
    async getLeadPoolSummary(scope) {
      const scoped = Array.from(leads.values())
        .filter((lead) => inMemoryLeadInScope(lead, scope))
      const companyIds = new Set(scoped.map((lead) => lead.companyId))
      return summarizeLeadPool(scoped, companyIds.size, verifications)
    },
    async appendEvidence(item) {
      evidence.set(item.id, item)
    },
    async appendUsage(entry) {
      usage.push(entry)
    },
    async listUsage() {
      return [...usage]
    },
    async appendVerification(result) {
      const index = verifications.findIndex((item) => item.id === result.id)
      if (index >= 0) verifications[index] = result
      else verifications.push(result)
      const lead = leads.get(result.leadId)
      if (!lead) return
      if (result.channel === "email") {
        leads.set(lead.id, { ...lead, verificationStatus: result.status, updatedAt: result.capturedAt })
        if (lead.contactId) {
          const contact = contacts.get(lead.contactId)
          if (contact) contacts.set(contact.id, { ...contact, verificationStatus: result.status, updatedAt: result.capturedAt })
        }
      }
    },
    async appendStageHistory(entry) {
      stageHistory.push(entry)
    },
    async listStageHistory(leadId) {
      return stageHistory.filter((entry) => entry.leadId === leadId)
    },
    async updateLeadStage(leadId, stage, now) {
      const lead = leads.get(leadId)
      if (!lead) return null
      const updated = { ...lead, stage, updatedAt: now }
      leads.set(leadId, updated)
      return updated
    },
    async updateLeadContactEmail(leadId, email, now) {
      const lead = leads.get(leadId)
      if (!lead?.contactId) return null
      const contact = contacts.get(lead.contactId)
      if (!contact) return null
      const nextContact: ContactRecord = { ...contact, email, verificationStatus: "unknown", updatedAt: now }
      contacts.set(contact.id, nextContact)
      const nextLead = { ...lead, verificationStatus: "unknown" as VerificationStatus, updatedAt: now }
      leads.set(leadId, nextLead)
      return { lead: nextLead, contact: nextContact }
    },
    async saveManualCustomer(input) {
      const stagedSources = new Map(sources)
      const stagedCompanies = new Map(companies)
      const stagedCompanyKeys = new Map(companyKeys)
      const stagedContacts = new Map(contacts)
      const stagedContactKeys = new Map(contactKeys)
      const stagedLeads = new Map(leads)
      const stagedLeadKeys = new Map(leadKeys)
      const stagedEvidence = new Map(evidence)
      const companyInput = normalizeManualCompany(input.customer.company, input.source.id)
      const companyCandidates = Array.from(stagedCompanies.values()).filter((company) =>
        manualCompanyIdentityMatches(company, companyInput))
      const existingCompany = oneManualIdentityCandidate(companyCandidates)
      const company: CompanyRecord = existingCompany
        ? {
            ...existingCompany,
            ...nonEmptyManualFields(companyInput),
            sourceIds: uniqueStrings([...existingCompany.sourceIds, input.source.id]),
            updatedAt: input.createdAt,
          }
        : {
            ...companyInput,
            id: `company-${randomUUID()}`,
            createdAt: input.createdAt,
            updatedAt: input.createdAt,
          }
      stagedCompanies.set(company.id, company)
      stagedCompanyKeys.set(manualCompanyDedupKey(company), company.id)

      const contactInput = normalizeManualContact(input.customer.contact, company.id, input.source.id)
      const contactCandidates = Array.from(stagedContacts.values()).filter((contact) =>
        manualContactIdentityMatches(contact, contactInput))
      const existingContact = oneManualIdentityCandidate(contactCandidates)
      if (existingContact && contactInput.email && existingContact.companyId !== company.id) {
        throw new ManualCustomerConflictError()
      }
      const contact: ContactRecord = existingContact
        ? {
            ...existingContact,
            ...manualContactUpdateFields(contactInput),
            verificationStatus: existingContact.verificationStatus,
            sourceIds: uniqueStrings([...existingContact.sourceIds, input.source.id]),
            updatedAt: input.createdAt,
          }
        : {
            ...contactInput,
            id: `contact-${randomUUID()}`,
            verificationStatus: "unknown",
            createdAt: input.createdAt,
            updatedAt: input.createdAt,
          }
      stagedContacts.set(contact.id, contact)
      stagedContactKeys.set(manualContactDedupKey(contact), contact.id)

      const leadKey = manualLeadDedupKey(company.id, contact.id)
      const existingLead = oneManualIdentityCandidate(Array.from(stagedLeads.values()).filter((lead) =>
        lead.companyId === company.id && lead.contactId === contact.id))
      const leadId = existingLead?.id ?? `lead-${randomUUID()}`
      const manualEvidence: LeadEvidence = {
        ...input.evidence,
        leadId,
        companyId: company.id,
        contactId: contact.id,
        providerId: "manual",
        sourceId: input.source.id,
        confidence: 0.58,
        license: MANUAL_CUSTOMER_LICENSE,
      }
      stagedSources.set(input.source.id, {
        ...input.source,
        providerId: "manual",
        operation: "manual_customer_entry",
        mode: "manual",
        status: "completed",
        license: MANUAL_CUSTOMER_LICENSE,
      })
      stagedEvidence.set(manualEvidence.id, manualEvidence)
      const lead: LeadRecord = existingLead
        ? {
            ...existingLead,
            sourceIds: uniqueStrings([...existingLead.sourceIds, input.source.id]),
            evidenceIds: uniqueStrings([...existingLead.evidenceIds, manualEvidence.id]),
            updatedAt: input.createdAt,
          }
        : {
            id: leadId,
            companyId: company.id,
            contactId: contact.id,
            stage: "new",
            sourceIds: [input.source.id],
            evidenceIds: [manualEvidence.id],
            scores: scoreLeadCandidate({ company, contact, evidence: [manualEvidence] }),
            verificationStatus: "unknown",
            squareStatus: "LISTED",
            createdByUserId: input.actor.userId,
            createdAt: input.createdAt,
            updatedAt: input.createdAt,
          }
      stagedLeads.set(lead.id, lead)
      stagedLeadKeys.set(leadKey, lead.id)

      sources = stagedSources
      companies = stagedCompanies
      companyKeys = stagedCompanyKeys
      contacts = stagedContacts
      contactKeys = stagedContactKeys
      leads = stagedLeads
      leadKeys = stagedLeadKeys
      evidence = stagedEvidence
      await activateInMemoryRelation(lead.id, input.actor.userId, "IMPORTED", input.createdAt)
      return {
        duplicate: Boolean(existingLead),
        lead: {
          ...lead,
          company,
          contact,
          evidence: lead.evidenceIds.flatMap((id) => {
            const item = stagedEvidence.get(id)
            return item ? [item] : []
          }),
        },
      }
    },
    async claimLead(leadId, userId, now) {
      const lead = leads.get(leadId)
      if (!lead) throw new LeadNotFoundError()
      if (lead.squareStatus === "HIDDEN") throw new LeadNotListedError()
      const mine = activeInMemoryRelations(userId, leadId)
      if (mine.length > 0) return { outcome: "ALREADY_IN_MY_LEADS", relation: null, claimState: "ALREADY_IN_MY_LEADS" }
      const claimedByOther = Array.from(relations.values()).some((relation) => relation.leadId === leadId && relation.userId !== userId && relation.relationType === "CLAIMED" && relation.status === "ACTIVE")
      if (claimedByOther) throw new LeadAlreadyClaimedError()
      const key = relationKey(userId, leadId, "CLAIMED")
      const previous = relations.get(key)
      const relation = await activateInMemoryRelation(leadId, userId, "CLAIMED", now)
      return { outcome: previous ? "REACTIVATED" : "CLAIMED", relation, claimState: "ALREADY_IN_MY_LEADS" }
    },
    async releaseLead(leadId, userId, now) {
      const lead = leads.get(leadId)
      if (!lead) throw new LeadNotFoundError()
      const active = activeInMemoryRelations(userId, leadId)
      for (const relation of active) {
        const key = relationKey(userId, leadId, relation.relationType)
        relations.set(key, { ...relations.get(key)!, status: "RELEASED", releasedAt: now, updatedAt: now, version: relation.version + 1 })
      }
      leads.set(leadId, { ...lead, squareStatus: "LISTED", updatedAt: now })
      return active.length
        ? { outcome: "RELEASED", releasedRelationTypes: active.map((relation) => relation.relationType), releasedAt: now }
        : { outcome: "ALREADY_RELEASED", releasedRelationTypes: [] }
    },
    async listCompanyContacts(companyId) {
      return rankContacts(Array.from(contacts.values()).filter((contact) => contact.companyId === companyId))
    },
    async setLeadPrimaryContact(leadId, contactId, now) {
      const lead = leads.get(leadId)
      if (!lead || !contacts.has(contactId)) return
      leads.set(leadId, { ...lead, contactId, updatedAt: now })
    },
  }

  function relationKey(userId: string, leadId: string, relationType: UserLeadRelationType): string {
    return `${userId}:${leadId}:${relationType}`
  }

  async function activateInMemoryRelation(leadId: string, userId: string, relationType: UserLeadRelationType, now: string): Promise<MyLeadRelation | null> {
    if (!leads.has(leadId)) return null
    const key = relationKey(userId, leadId, relationType)
    const previous = relations.get(key)
    const relation: MyLeadRelation & { leadId: string; userId: string } = {
      leadId,
      userId,
      relationType,
      status: "ACTIVE",
      ...(relationType === "CLAIMED" ? { claimedAt: now } : {}),
      updatedAt: now,
      version: previous ? previous.version + 1 : 1,
    }
    relations.set(key, relation)
    return relation
  }

  function activeInMemoryRelations(userId: string, leadId: string): MyLeadRelation[] {
    return Array.from(relations.values())
      .filter((relation) => relation.userId === userId && relation.leadId === leadId && relation.status === "ACTIVE")
      .map((relation) => ({
        relationType: relation.relationType,
        status: relation.status,
        claimedAt: relation.claimedAt,
        releasedAt: relation.releasedAt,
        updatedAt: relation.updatedAt,
        version: relation.version,
      }))
  }

  function inMemoryClaimState(userId: string, leadId: string): LeadClaimState {
    if (activeInMemoryRelations(userId, leadId).length > 0) return "ALREADY_IN_MY_LEADS"
    return Array.from(relations.values()).some((relation) => relation.leadId === leadId && relation.userId !== userId && relation.relationType === "CLAIMED" && relation.status === "ACTIVE")
      ? "CLAIMED_BY_OTHER"
      : "AVAILABLE"
  }
}

export function createInMemorySearchLeadsRepositoryFactory(): SearchLeadsRepositoryFactory {
  const repositories = new Map<string, SearchLeadsRepository>()
  return {
    forTenant(tenantId) {
      const existing = repositories.get(tenantId)
      if (existing) return existing
      const created = createInMemorySearchLeadsRepository()
      repositories.set(tenantId, created)
      return created
    },
  }
}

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

async function handleListLeadPage(query: LeadPageQuery, context: SearchLeadsServerContext): Promise<Response> {
  const scope = query.view === "square" ? null : leadScopeForActor(context.actor)
  const [result, summary] = await Promise.all([
    context.repository.listLeadPage(query, context.actor.userId),
    context.repository.getLeadPoolSummary(scope),
  ])
  return jsonResponse({ ok: true, ...result, summary })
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

function companyIdentityMatches(expected: CompanyRecord, actual: { name?: string; domain?: string; website?: string; country?: string }): boolean {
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

class SearchLeadProviderError extends Error {
  providerId: string
  category: ProviderErrorCategory
  retryable: boolean
  statusCode?: number
  requestId?: string

  constructor(input: ProviderErrorBody) {
    super(input.message)
    this.name = "SearchLeadProviderError"
    this.providerId = input.providerId
    this.category = input.category
    this.retryable = input.retryable
    this.statusCode = input.statusCode
    this.requestId = input.requestId
  }
}

// Preprocess a raw (often Chinese) find-customers query into English industry terms, a country, and
// a structured ICP (target decision-maker titles/seniority, employee ranges, industries, countries),
// so Apollo People discovery can target the right buyers precisely. English queries that already
// carry a country AND run in discovery-mode (the 猎影 fan-out) skip this — no added latency.
async function normalizeSearchInputWithAI(input: SearchJobInput, context: SearchLeadsServerContext): Promise<SearchJobInput> {
  const apiKey = cleanString(context.env.OPENAI_API_KEY)
  if (!apiKey || !context.fetch) return input
  const hasNonAscii = [...`${input.query} ${input.buyerType ?? ""}`].some((ch) => ch.charCodeAt(0) > 127)
  if (!hasNonAscii && input.country && input.detailLevel === "discovery") return input // 猎影 fan-out fast-path

  const baseUrl = (cleanString(context.env.OPENAI_BASE_URL) || "https://api.openai.com").replace(/\/+$/u, "")
  const model = cleanString(context.env.OPENAI_MODEL) || "gpt-4o"
  const system = "你是 B2B 采购检索助手。把用户的自然语言找客户需求（可能是中文）解析成结构化的公司/决策人检索条件。只输出 JSON："
    + "{\"query\":简洁英文行业检索词,\"country\":主要目标国家英文名或''(城市→其所属国家,如芝加哥→United States),"
    + "\"location\":目标城市或州/地区的英文名或''(如芝加哥→'Chicago',仅在需求明确提到城市/地区时给出,否则''),"
    + "\"industryKeywords\":[英文行业关键词...],\"countries\":[所有目标国家英文名...],"
    + "\"personTitles\":[目标决策人英文职位,如'Purchasing Manager','Procurement Director','Head of Sourcing'(仅当需求提到采购/决策人角色时)],"
    + "\"seniorities\":[取自 owner,founder,c_suite,partner,vp,head,director,manager,senior 的值],"
    + "\"employeeRanges\":[Apollo 员工区间字符串,取自 '1,10','11,50','51,200','201,500','501,1000','1001,5000','5001,10000','10001'],"
    + "\"departments\":[如 operations,purchasing,supply_chain]}。未提到的用空数组或''。禁止出现中文。"
  const user = `原始需求：${input.query}${input.location ? `\n地点：${input.location}` : ""}${input.country ? `\n国家：${input.country}` : ""}`
  try {
    const response = await context.fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        max_completion_tokens: 600,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
      }),
    })
    if (!response.ok) return input
    const payload = await safeJson(response) as { choices?: { message?: { content?: string } }[] }
    const content = payload.choices?.[0]?.message?.content
    if (!content) return input
    const obj = recordValue(JSON.parse(content))
    const strArr = (v: unknown): string[] => Array.isArray(v) ? v.map(cleanString).filter((x): x is string => Boolean(x)).slice(0, 12) : []
    const englishQuery = cleanString(obj.query)
    const country = cleanString(obj.country)
    const translatedLocation = cleanString(obj.location)
    const icp: SearchIcp = {
      industryKeywords: strArr(obj.industryKeywords),
      countries: strArr(obj.countries),
      personTitles: strArr(obj.personTitles),
      seniorities: strArr(obj.seniorities),
      employeeRanges: strArr(obj.employeeRanges),
      departments: strArr(obj.departments),
    }
    const hasIcp = Object.values(icp).some((a) => a && a.length > 0)
    return {
      ...input,
      query: englishQuery && /[A-Za-z]/u.test(englishQuery) ? englishQuery : input.query,
      country: input.country || country || icp.countries?.[0] || undefined,
      // Preserve the requested city/region so it is passed to Apollo as a location filter AND matched
      // by the post-filter — otherwise a city-scoped query ("芝加哥轮胎") searches Apollo country-wide
      // but the post-filter demands the city → every result is dropped → 0 hits.
      location: cleanString(input.location) || translatedLocation || undefined,
      buyerType: input.buyerType && [...input.buyerType].some((ch) => ch.charCodeAt(0) > 127) ? undefined : input.buyerType,
      countries: input.countries?.length ? input.countries : icp.countries,
      icp: hasIcp ? mergeSearchIcp(input.icp, icp) : input.icp,
    }
  } catch {
    return input
  }
}

function mergeSearchIcp(base: SearchIcp | undefined, learned: SearchIcp): SearchIcp {
  if (!base) return learned
  const merged: SearchIcp = { ...base }
  for (const key of ["industryKeywords", "countries", "personTitles", "seniorities", "employeeRanges", "departments"] as const) {
    const values = [...(base[key] ?? []), ...(learned[key] ?? [])]
    if (values.length) merged[key] = [...new Set(values)]
  }
  if (!merged.annualPurchaseMin && learned.annualPurchaseMin) merged.annualPurchaseMin = learned.annualPurchaseMin
  return merged
}

function createCompanyDiscoveryProvider(context: SearchLeadsServerContext, input: SearchJobInput) {
  const discoveryProvider = normalizeProviderName(context.env.COMPANY_DISCOVERY_PROVIDER, "")
  const apolloKey = cleanString(context.env.APOLLO_API_KEY)
  const outscraperKey = cleanString(context.env.OUTSCRAPER_API_KEY)
  const leadProvider = normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock")
  // Apollo People search (free) targets companies that HAVE the ICP's decision-maker role; otherwise
  // Apollo org search returns companies by industry.
  // 角色枚举与供应商词汇等价：前端现在只发 role，AI 归一化仍可能补出 personTitles。
  const hasBuyerIcp = Boolean(input.icp && (
    Boolean(apolloBuyerVocabulary(input.icp.role))
    || (input.icp.personTitles?.length ?? 0) > 0
    || (input.icp.seniorities?.length ?? 0) > 0
  ))
  const apollo = () => hasBuyerIcp ? createApolloPeopleDiscoveryProvider(context) : createApolloCompanyDiscoveryProvider(context)

  // Explicit single-provider override.
  if (discoveryProvider === "apollo") return apollo()
  if (discoveryProvider === "apollo-people") return createApolloPeopleDiscoveryProvider(context)
  if (discoveryProvider === "outscraper") return createOutscraperProvider(context)
  if (discoveryProvider === "importyeti") return createImportYetiCompanyProvider(context)

  // Default: run Apollo (B2B companies + decision-makers) AND Outscraper (local/SMB via Google Maps)
  // in PARALLEL and merge+dedupe — no intent routing; every search draws from both sources.
  const subs: DiscoverySubProvider[] = []
  if (apolloKey) subs.push(apollo())
  // Outscraper (Google Maps, paid) runs only for user-facing FULL searches — NOT the 猎影 discovery
  // fan-out (detailLevel="discovery"), which already aggregates ~100 real buyers from free Apollo.
  // This conserves the Outscraper balance while still giving manual searches both sources.
  if (outscraperKey && leadProvider === "outscraper" && input.detailLevel !== "discovery") subs.push(createOutscraperProvider(context))
  if (subs.length === 0) {
    if (cleanString(context.env.IMPORTYETI_API_KEY)) return createImportYetiCompanyProvider(context)
    return createOutscraperProvider(context)
  }
  if (subs.length === 1) return subs[0]
  return createParallelDiscoveryProvider(subs)
}

interface DiscoverySubProvider {
  search(input: SearchJobInput, jobId: string): Promise<{ companies: CompanyCandidate[]; source: SearchSource; usage: ProviderUsageEntry }>
}

// Runs several discovery providers concurrently and merges their companies (dedupe by domain, else
// normalized name). Tolerant: one provider failing doesn't fail the search; only if ALL fail do we
// rethrow. Returns the first successful provider's source as representative, with credits summed.
function createParallelDiscoveryProvider(subs: DiscoverySubProvider[]): DiscoverySubProvider {
  return {
    async search(input, jobId) {
      const settled = await Promise.allSettled(subs.map((p) => p.search(input, jobId)))
      const seen = new Set<string>()
      const companies: CompanyCandidate[] = []
      let source: SearchSource | undefined
      let usage: ProviderUsageEntry | undefined
      let credits = 0
      const errors: unknown[] = []
      for (const result of settled) {
        if (result.status === "rejected") { errors.push(result.reason); continue }
        if (!source) { source = result.value.source; usage = result.value.usage }
        credits += result.value.usage?.credits ?? 0
        for (const candidate of result.value.companies) {
          const key = candidate.domain || candidate.normalizedName
          if (!key || seen.has(key)) continue
          seen.add(key)
          companies.push(candidate)
        }
      }
      if (!source || !usage) {
        const providerErr = errors.find((e) => e instanceof SearchLeadProviderError)
        if (providerErr instanceof SearchLeadProviderError) throw providerErr
        throw new SearchLeadProviderError(providerError("discovery", "provider_unavailable", "All discovery providers failed.", true))
      }
      return { companies: companies.slice(0, input.limit), source, usage: { ...usage, credits } }
    },
  }
}

function createImportYetiCompanyProvider(context: SearchLeadsServerContext) {
  return {
    async search(input: SearchJobInput, jobId: string): Promise<{
      companies: CompanyCandidate[]
      source: SearchSource
      usage: ProviderUsageEntry
    }> {
      const apiKey = cleanString(context.env.IMPORTYETI_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("importyeti", "missing_config", "ImportYeti API key is required for trade-data buyer discovery.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("importyeti", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const baseUrl = cleanString(context.env.IMPORTYETI_BASE_URL) || "https://data.importyeti.com"
      const url = new URL(cleanString(context.env.IMPORTYETI_SEARCH_URL) || `${baseUrl.replace(/\/+$/, "")}/v1.0/powerquery/us-import/companies`)
      const resultLimit = Math.min(clampInt(input.limit, 1, 100), IMPORTYETI_DISCOVERY_RESULT_CAP)
      url.searchParams.set("page_size", String(resultLimit))
      setSearchParamIfMissing(url, "offset", "0")
      setSearchParamIfMissing(url, "product_description", buildTradeProductQuery(input))
      setSearchParamIfMissing(url, "supplier_country", "China")

      const response = await context.fetch(url, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "IYApiKey": apiKey,
        },
      })
      const payload = await safeJson(response)
      const requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? `importyeti-${stableHash(`${jobId}:${input.query}`)}`
      if (!response.ok) throw new SearchLeadProviderError(providerError("importyeti", categoryForStatus(response.status), `ImportYeti buyer search returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:importyeti:${requestId}`)}`,
        providerId: "importyeti",
        operation: "trade_buyer_discovery",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "ImportYeti trade-data response; retain normalized buyer evidence according to provider agreement.",
      }
      const creditCost = numberValue(context.env.IMPORTYETI_SEARCH_CREDIT_COST) ?? 1
      return {
        companies: normalizeImportYetiCompanies(payload, input)
          .slice(0, resultLimit)
          .map((company) => company.tradeStats ? { ...company, tradeCapturedAt: source.capturedAt } : company),
        source,
        usage: usageEntry({
          providerId: "importyeti",
          operation: "trade_buyer_discovery",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          credits: Math.max(creditCost, Math.ceil(resultLimit / 10) * creditCost),
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

function createApolloCompanyDiscoveryProvider(context: SearchLeadsServerContext) {
  return {
    async search(input: SearchJobInput, jobId: string): Promise<{
      companies: CompanyCandidate[]
      source: SearchSource
      usage: ProviderUsageEntry
    }> {
      const apiKey = cleanString(context.env.APOLLO_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("apollo", "missing_config", "Apollo API key is required for company discovery.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("apollo", "provider_unavailable", "No server-side fetch implementation is available.", true))

      // Prefer a requested city/region (e.g. "Chicago") as the Apollo location filter so a city-scoped
      // query returns companies actually in that city; fall back to country.
      const location = apolloDiscoveryLocation(cleanString(input.location) || input.country)
      const tags = apolloDiscoveryKeywordTags(input)
      // Discovery is free (rate-limited, 0 credits). Apollo per_page max = 100 and the free plan
      // pages up to partial_results_limit (10000), so paginate to fill the requested target instead
      // of taking only page 1 (which returns partial ~40-90 rows). Lets 猎影 / manual search pull
      // hundreds–thousands of real companies per query.
      const target = clampInt(input.limit, 1, 10000)
      const maxPages = Math.min(100, Math.ceil(target / 40) + 3)
      const buildBody = (page: number, useFallback: boolean): Record<string, unknown> => {
        const payloadBody: Record<string, unknown> = { page, per_page: 100 }
        if (useFallback) payloadBody.q_keywords = tags.join(" ") || input.query.trim()
        else payloadBody.q_organization_keyword_tags = tags
        if (location) payloadBody.organization_locations = [location]
        return payloadBody
      }

      const call = async (payloadBody: Record<string, unknown>) => {
        const res = await context.fetch!("https://api.apollo.io/api/v1/mixed_companies/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Accept": "application/json", "x-api-key": apiKey },
          body: JSON.stringify(payloadBody),
        })
        const parsed = await safeJson(res)
        if (!res.ok) throw new SearchLeadProviderError(providerError("apollo", categoryForStatus(res.status), `Apollo company search returned HTTP ${res.status}.`, retryableStatus(res.status), res.status, readRequestId(res) ?? undefined))
        return { res, parsed }
      }

      // Probe page 1 with curated tags; a curated tag may not exist for this term (0 hits), then
      // fall back to broad free-text search. GUARD: only fall back when the keyword is clean English
      // — a non-ASCII/empty keyword (untranslated Chinese) as q_keywords matches ~all companies
      // (e.g. "美国轮胎" → 7.4M generic firms), which is worse than returning nothing.
      const fallbackText = tags.join(" ") || input.query.trim()
      // Only free-text-fall-back for a SHORT clean English keyword. A long phrase as q_keywords
      // matches ~everything (e.g. "automotive seat stamping parts distributor" → 1.27M generic German
      // firms), which is far worse than the 0 the precise tag returned.
      const fallbackSafe = /[a-z]/iu.test(fallbackText)
        && ![...fallbackText].some((ch) => ch.charCodeAt(0) > 127)
        && fallbackText.split(/\s+/u).filter(Boolean).length <= 2
      let useFallback = false
      let latest = await call(buildBody(1, false))
      if (normalizeApolloCompanies(latest.parsed).length === 0 && fallbackSafe) {
        useFallback = true
        latest = await call(buildBody(1, true))
      }
      let apiCallCount = useFallback ? 2 : 1
      let response = latest.res
      let payload = latest.parsed
      const byKey = new Map<string, CompanyCandidate>()
      const collect = (parsed: unknown): number => {
        let added = 0
        for (const candidate of normalizeApolloCompanies(parsed)) {
          const key = (cleanString(candidate.domain) ?? cleanString(candidate.name) ?? "").toLowerCase()
          if (!key || byKey.has(key)) continue
          byKey.set(key, candidate)
          added += 1
        }
        return added
      }
      collect(payload)
      const totalPages = apolloTotalPages(payload)
      for (let page = 2; byKey.size < target && page <= Math.min(maxPages, totalPages); page += 1) {
        latest = await call(buildBody(page, useFallback))
        apiCallCount += 1
        response = latest.res
        payload = latest.parsed
        if (collect(payload) === 0) break // a page returned no new companies → pool exhausted
      }
      const companies = [...byKey.values()]
      const requestId = readRequestId(response) ?? `apollo-companies-${stableHash(`${jobId}:${input.query}:${input.country ?? ""}`)}`

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:apollo-companies:${requestId}`)}`,
        providerId: "apollo",
        operation: "organization_search",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Apollo organization search response; use according to provider terms.",
      }
      return {
        companies: companies.slice(0, target),
        source,
        usage: usageEntry({
          providerId: "apollo",
          operation: "organization_search",
          status: "completed",
          totalCallCount: apiCallCount,
          newCallCount: apiCallCount,
          cachedCallCount: 0,
          credits: 0,
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

// Apollo matches organizations by loose keyword tags. Strip only role-suffix filler
// (distributor/supplier/manufacturer/…) and keep the industry nouns (automotive/metal/stamping/…)
// so the tag stays meaningful; the provider free-text-falls-back when a tag isn't curated.
function apolloDiscoveryKeywordTags(input: SearchJobInput): string[] {
  // Prefer AI-derived clean industry keywords (single nouns like "tires", "tire") — these map to
  // real Apollo keyword tags. The raw query is often Chinese ("美国轮胎") or a verbose phrase
  // ("tire suppliers and distributors in the United States") that stop-word stripping mangles into a
  // non-existent tag ("tire in united states") → 0 hits → junk free-text fallback.
  const icpKeywords = (input.icp?.industryKeywords ?? [])
    .map((k) => cleanString(k))
    .filter((k): k is string => Boolean(k))
    // keep short, tag-like keywords (≤3 words) and drop generic location/role words
    .filter((k) => k.split(/\s+/u).length <= 3)
  if (icpKeywords.length > 0) {
    // Use the SINGLE cleanest keyword (shortest ≈ the core industry noun, e.g. "tires"). OR-ing
    // several ("tires" + "automotive tires" + …) broadens Apollo into adjacent/noisy results at
    // depth; one precise tag stays on-industry through deep pagination.
    const best = [...icpKeywords].sort((a, b) => a.length - b.length)[0]
    return best ? [best] : []
  }
  const stop = new Set(["precision", "distributor", "distributors", "supplier", "suppliers", "manufacturer", "manufacturers", "manufacturing", "importer", "importers", "exporter", "exporters", "wholesaler", "wholesalers", "vendor", "vendors", "company", "companies", "the", "and", "for", "of", "a", "in", "on", "at", "to", "united", "states", "usa", "parts", "oem", "rfq", "components", "component"])
  const words = (input.query || "").toLowerCase().split(/[^a-z0-9]+/u).filter((w) => w && !stop.has(w))
  // A 2-word core is much more likely to BE a real Apollo keyword tag ("automotive seat", "metal
  // stamping") than a 3-4 word phrase ("automotive seat stamping" → 0 hits → junk free-text). The
  // fan-out (猎影) feeds long derived phrases here, so keep it short.
  const core = words.slice(0, 2).join(" ").trim()
  const tags = [core || input.query.trim()]
  return uniqueStrings(tags.filter(Boolean)).slice(0, 2)
}

function apolloDiscoveryLocation(country: string | undefined): string | undefined {
  const value = cleanString(country)
  if (!value) return undefined
  return value
}

function apolloTotalPages(payload: unknown): number {
  const rec = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {}
  const pag = rec.pagination && typeof rec.pagination === "object" ? (rec.pagination as Record<string, unknown>) : {}
  const n = Number(pag.total_pages)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1
}

function normalizeApolloCompanies(payload: unknown): CompanyCandidate[] {
  const root = recordValue(payload)
  const rawOrgs = [
    ...(Array.isArray(root.organizations) ? root.organizations : []),
    ...(Array.isArray(root.accounts) ? root.accounts : []),
  ]
  return rawOrgs
    .map((raw) => {
      const row = recordValue(raw)
      const name = firstString(row, ["name", "organization_name"])
      const website = firstString(row, ["website_url", "primary_domain", "domain"])
      const phoneObj = recordValue(row.primary_phone)
      return {
        name,
        normalizedName: normalizeName(name),
        domain: normalizeDomain(website),
        website: normalizeUrl(website),
        phone: firstString(row, ["phone", "sanitized_phone"]) || firstString(phoneObj, ["number", "sanitized_number"]) || undefined,
        address: firstString(row, ["street_address", "raw_address"]) || undefined,
        country: firstString(row, ["country", "organization_country"]) || undefined,
        state: firstString(row, ["state"]) || undefined,
        city: firstString(row, ["city"]) || undefined,
        category: firstString(row, ["industry"]) || undefined,
        industry: firstString(row, ["industry"]) || undefined,
        employees: numberValue(row.estimated_num_employees),
        foundedYear: numberValue(row.founded_year),
        description: firstString(row, ["short_description"]) || undefined,
      } satisfies CompanyCandidate
    })
    .filter((company) => company.name)
    .filter((company) => !APOLLO_JUNK_NAMES.has(company.normalizedName))
}

// Broad free-text fallback occasionally surfaces mega-caps unrelated to the industry query.
const APOLLO_JUNK_NAMES = new Set(["google", "facebook", "meta", "linkedin", "amazon", "microsoft", "apple", "youtube", "instagram", "twitter", "tiktok", "alibaba", "indeed", "yelp"])

const APOLLO_DEFAULT_BUYER_TITLES = ["Purchasing Manager", "Procurement Manager", "Sourcing Manager", "Supply Chain Manager", "Head of Purchasing", "Procurement Director", "Buyer"]

// Apollo People search (mixed_people/api_search) is FREE (counts against the request rate limit, not
// email credits) and lets us target companies by ICP: decision-maker titles + seniority + country +
// employee range + industry. We dedupe each person's organization into a company candidate — so the
// result is "companies that have the target buyer role", far more precise than keyword org-search.
function createApolloPeopleDiscoveryProvider(context: SearchLeadsServerContext) {
  return {
    async search(input: SearchJobInput, jobId: string): Promise<{
      companies: CompanyCandidate[]
      source: SearchSource
      usage: ProviderUsageEntry
    }> {
      const apiKey = cleanString(context.env.APOLLO_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("apollo", "missing_config", "Apollo API key is required for people discovery.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("apollo", "provider_unavailable", "No server-side fetch implementation is available.", true))
      const icp = input.icp ?? {}
      // 内部角色枚举 → Apollo 词汇。AI 归一化补出来的 personTitles 优先（它更贴合具体查询），
      // 没有时才用角色映射表，两者都没有才落到默认买家职位。
      const roleVocabulary = apolloBuyerVocabulary(icp.role)

      const body: Record<string, unknown> = {
        page: 1,
        per_page: clampInt(input.limit, 1, 100),
        person_titles: icp.personTitles?.length
          ? icp.personTitles
          : roleVocabulary?.personTitles.length
            ? roleVocabulary.personTitles
            : APOLLO_DEFAULT_BUYER_TITLES,
      }
      const seniorities = icp.seniorities?.length ? icp.seniorities : roleVocabulary?.seniorities ?? []
      if (seniorities.length) body.person_seniorities = seniorities
      const locations = icp.countries?.length ? icp.countries : (input.country ? [input.country] : [])
      if (locations.length) body.organization_locations = locations
      if (icp.employeeRanges?.length) body.organization_num_employees_ranges = icp.employeeRanges
      const industry = icp.industryKeywords?.length ? icp.industryKeywords : apolloDiscoveryKeywordTags(input)
      if (industry.length) body.q_organization_keyword_tags = industry

      const response = await context.fetch("https://api.apollo.io/api/v1/mixed_people/api_search", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json", "x-api-key": apiKey },
        body: JSON.stringify(body),
      })
      const requestId = readRequestId(response) ?? `apollo-people-${stableHash(`${jobId}:${input.query}`)}`
      const payload = await safeJson(response)
      if (!response.ok) throw new SearchLeadProviderError(providerError("apollo", categoryForStatus(response.status), `Apollo people search returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:apollo-people:${requestId}`)}`,
        providerId: "apollo",
        operation: "people_search",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Apollo people search response; use according to provider terms.",
      }
      return {
        companies: normalizeApolloPeopleCompanies(payload).slice(0, input.limit),
        source,
        usage: usageEntry({
          providerId: "apollo",
          operation: "people_search",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          credits: 0,
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

// Dedupe each matched person's organization into a distinct company candidate.
function normalizeApolloPeopleCompanies(payload: unknown): CompanyCandidate[] {
  const root = recordValue(payload)
  const people = Array.isArray(root.people) ? root.people : Array.isArray(root.contacts) ? root.contacts : []
  const byKey = new Map<string, CompanyCandidate>()
  for (const raw of people) {
    const person = recordValue(raw)
    const org = recordValue(person.organization)
    const name = firstString(org, ["name", "organization_name"])
    if (!name || APOLLO_JUNK_NAMES.has(normalizeName(name))) continue
    const website = firstString(org, ["website_url", "primary_domain", "domain"])
    const phoneObj = recordValue(org.primary_phone)
    const role = firstString(person, ["title"])
    const candidate: CompanyCandidate = {
      name,
      normalizedName: normalizeName(name),
      domain: normalizeDomain(website),
      website: normalizeUrl(website),
      phone: firstString(org, ["phone", "sanitized_phone"]) || firstString(phoneObj, ["number", "sanitized_number"]) || undefined,
      country: firstString(org, ["country", "organization_country"]) || undefined,
      state: firstString(org, ["state"]) || undefined,
      city: firstString(org, ["city"]) || undefined,
      category: firstString(org, ["industry"]) || undefined,
      industry: firstString(org, ["industry"]) || undefined,
      employees: numberValue(org.estimated_num_employees),
      // Capture that a target decision-maker role exists at this company (the reason it matched).
      description: role ? `采购决策人角色：${role}` : undefined,
    }
    const key = candidate.domain || candidate.normalizedName
    if (!byKey.has(key)) byKey.set(key, candidate)
  }
  return [...byKey.values()]
}

function createOutscraperProvider(context: SearchLeadsServerContext) {
  return {
    async search(input: SearchJobInput, jobId: string): Promise<{
      companies: Array<Omit<CompanyRecord, "id" | "createdAt" | "updatedAt" | "sourceIds">>
      source: SearchSource
      usage: ProviderUsageEntry
    }> {
      const provider = normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock")
      if (provider !== "outscraper") {
        throw new SearchLeadProviderError(providerError("outscraper", "missing_config", "Live customer search requires LEAD_SEARCH_PROVIDER=outscraper and OUTSCRAPER_API_KEY.", false))
      }
      const apiKey = cleanString(context.env.OUTSCRAPER_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("outscraper", "missing_config", "Outscraper API key is required for live Customer Search.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const url = new URL("https://api.outscraper.cloud/google-maps-search")
      url.searchParams.set("query", buildMapsQuery(input))
      url.searchParams.set("async", "false")
      url.searchParams.set("limit", String(clampInt(input.limit, 1, 100)))
      const region = outscraperRegion(input.country)
      if (region) url.searchParams.set("region", region)
      url.searchParams.set("fields", "place_id,name,full_address,city,state,country,site,phone,type,rating,reviews")
      applyOutscraperContactsEnrichment(url, context.env)

      const response = await context.fetch(url, { headers: { "X-API-KEY": apiKey } })
      const payload = await safeJson(response)
      const requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? `maps-${stableHash(`${jobId}:${input.query}`)}`
      if (response.status === 202 || providerPayloadStatus(payload) === "pending") {
        throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "Outscraper Google Maps search is still pending. Retry after the provider finishes the job.", true, undefined, requestId))
      }
      if (response.status === 204 || providerPayloadStatus(payload) === "failure") {
        throw new SearchLeadProviderError(providerError("outscraper", "record_not_found", "Outscraper Google Maps search returned no completed results.", false, 404, requestId))
      }
      if (!response.ok) throw new SearchLeadProviderError(providerError("outscraper", categoryForStatus(response.status), `Outscraper Google Maps search returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:outscraper:${requestId}`)}`,
        providerId: "outscraper",
        operation: "google_maps_search",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Outscraper Google Maps API response; retain only normalized fields permitted by provider agreement.",
      }
      return {
        companies: normalizeOutscraperCompanies(payload),
        source,
        usage: usageEntry({
          providerId: "outscraper",
          operation: "google_maps_search",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
    async verifyCompany(
      company: CompanyCandidate,
      input: SearchJobInput,
      jobId: string,
    ): Promise<{
      company?: CompanyCandidate
      source?: SearchSource
      usage?: ProviderUsageEntry
    }> {
      const provider = normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock")
      if (provider !== "outscraper") return {}
      const apiKey = cleanString(context.env.OUTSCRAPER_API_KEY)
      if (!apiKey) return { source: failedSource("outscraper", "business_verification", "missing_config", jobId, context) }
      if (!context.fetch) throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const url = new URL("https://api.outscraper.cloud/google-maps-search")
      url.searchParams.set("query", buildCompanyVerificationQuery(company, input))
      url.searchParams.set("async", "false")
      url.searchParams.set("limit", "1")
      const region = outscraperRegion(company.country || input.country)
      if (region) url.searchParams.set("region", region)
      url.searchParams.set("fields", "place_id,name,full_address,city,state,country,site,phone,type,rating,reviews")
      applyOutscraperContactsEnrichment(url, context.env)

      const response = await context.fetch(url, { headers: { "X-API-KEY": apiKey } })
      const payload = await safeJson(response)
      const requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? `maps-verify-${stableHash(`${jobId}:${company.name}`)}`
      if (response.status === 202 || providerPayloadStatus(payload) === "pending") {
        throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "Outscraper company verification is still pending. Retry after the provider finishes the job.", true, undefined, requestId))
      }
      if (response.status === 204 || providerPayloadStatus(payload) === "failure") {
        return {
          source: failedSource("outscraper", "business_verification", "record_not_found", `${jobId}:${company.name}`, context),
        }
      }
      if (!response.ok) throw new SearchLeadProviderError(providerError("outscraper", categoryForStatus(response.status), `Outscraper company verification returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:outscraper-verify:${requestId}:${company.name}`)}`,
        providerId: "outscraper",
        operation: "business_verification",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Outscraper Google Maps API response; retain only normalized business verification fields permitted by provider agreement.",
      }
      return {
        company: normalizeOutscraperCompanies(payload)[0],
        source,
        usage: usageEntry({
          providerId: "outscraper",
          operation: "business_verification",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

function normalizeImportYetiCompanies(payload: unknown, input: SearchJobInput): CompanyCandidate[] {
  return unwrapRows(payload).map((raw) => {
    const row = recordValue(raw)
    const name = firstString(row, [
      "title",
      "company_name",
      "consignee_name",
      "buyer_name",
      "importer_name",
      "name",
      "key",
    ])
    const website = firstString(row, ["company_website", "website", "site", "domain", "company_domain"])
      || importYetiTopKeys(row.company_website, 1)[0] || ""
    const address = firstString(row, ["company_address", "full_address", "address", "location"])
      || importYetiTopKeys(row.company_address, 1)[0] || ""
    const normalizedName = normalizeName(name)
    const importYetiSlug = resolveImportYetiSlug(row)
    return {
      name,
      normalizedName,
      importYetiSlug,
      domain: normalizeDomain(website),
      website: normalizeUrl(website),
      address,
      phone: firstString(row, ["company_main_phone_number", "phone", "phone_number"]),
      country: firstString(row, ["company_country", "country", "consignee_country"]) || input.country || "United States",
      state: firstString(row, ["company_state", "state", "region"]) || stateFromAddress(address),
      city: firstString(row, ["company_city", "city"]) || cityFromAddress(address),
      category: firstString(row, ["buyer_type", "category", "industry"]) || input.buyerType || "Importer / buyer",
      tradeStats: normalizeImportYetiTradeStats(row),
    }
  }).filter((company) => company.name)
}

/** ImportYeti returns faceted fields as [{ key, doc_count }] lists ranked by frequency. */
function importYetiTopKeys(value: unknown, limit: number): string[] {
  const keys = arrayValue(value)
    .map((item) => typeof item === "string" ? item : cleanString(recordValue(item).key))
    .map(cleanString)
    .filter(Boolean)
  return uniqueStrings(keys).slice(0, limit)
}

function normalizeImportYetiTradeStats(row: Record<string, unknown>): CompanyTradeStats | undefined {
  const shipments = numberValue(row.total_shipments)
  const matchedShipments = numberValue(row.doc_count)
  const teu = numberValue(row.teu)
  const products = importYetiTopKeys(row.product_description, 4)
  const hsCodes = importYetiTopKeys(row.hs_code, 4)
  const originPorts = importYetiTopKeys(row.shipping_port ?? row.exit_ports, 4)
  const entryPorts = importYetiTopKeys(row.port_of_entry ?? row.entry_ports, 4)
  const hasAny = shipments || matchedShipments || teu
    || products.length || hsCodes.length || originPorts.length || entryPorts.length
  if (!hasAny) return undefined
  return {
    shipments,
    matchedShipments,
    teu: teu !== undefined ? Math.round(teu) : undefined,
    products: products.length ? products : undefined,
    hsCodes: hsCodes.length ? hsCodes : undefined,
    originPorts: originPorts.length ? originPorts : undefined,
    entryPorts: entryPorts.length ? entryPorts : undefined,
  }
}

const IMPORTYETI_COMPANY_PROFILE_SCHEMA_VERSION = "importyeti-company-profile-v1"

type StoredTradeDetailResult = {
  snapshot?: ImportYetiCompanyProfileSnapshot
  legacyDetail?: CompanyTradeDetail
  cacheState: TradeDetailCacheState
}

type TradeDetailLoadResult = StoredTradeDetailResult | { error: ProviderErrorBody }

// Coalesce only concurrent cache misses. Durable snapshots remain the source of
// truth across runtime restarts and are always checked again within the flight.
const detailFlights = new Map<string, Promise<TradeDetailLoadResult>>()

function latestTimestamp(values: readonly (string | undefined)[]): string | undefined {
  return values
    .filter((value): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)))
    .sort((left, right) => Date.parse(right) - Date.parse(left))[0]
}

function isFreshTimestamp(value: string | undefined, now: string, maxAgeMs: number): boolean {
  if (!value) return false
  const valueMs = Date.parse(value)
  const nowMs = Date.parse(now)
  return Number.isFinite(valueMs) && Number.isFinite(nowMs) && valueMs <= nowMs && nowMs - valueMs <= maxAgeMs
}

function cloneCompanyTradeDetail(detail: CompanyTradeDetail): CompanyTradeDetail {
  return {
    ...detail,
    ...(detail.suppliers ? { suppliers: detail.suppliers.map((supplier) => ({ ...supplier })) } : {}),
  }
}

/** Adapt the retained legacy snapshot into the new profile-shaped read model without writing it back. */
export function legacyTradeDetailSnapshot(detail: CompanyTradeDetail, tenantId: string): ImportYetiCompanyProfileSnapshot {
  const profileData: Record<string, SafeProviderValue> = {
    date_range: {
      ...(detail.firstShipmentDate ? { start_date: detail.firstShipmentDate } : {}),
      ...(detail.lastShipmentDate ? { end_date: detail.lastShipmentDate } : {}),
    },
    ...(detail.totalShipments !== undefined ? { total_shipments: detail.totalShipments } : {}),
    ...(detail.monthlyTeuRecent !== undefined || detail.monthlyTeuPrior !== undefined ? {
      avg_teu_per_month: {
        ...(detail.monthlyTeuRecent !== undefined ? { "12m": detail.monthlyTeuRecent } : {}),
        ...(detail.monthlyTeuPrior !== undefined ? { "12_24m": detail.monthlyTeuPrior } : {}),
      },
    } : {}),
    ...(detail.suppliers ? {
      suppliers_table: detail.suppliers.map((supplier) => ({
        supplier_name: supplier.name,
        ...(supplier.country ? { supplier_address_country: supplier.country } : {}),
        ...(supplier.shipments12m !== undefined ? { shipments_12m: supplier.shipments12m } : {}),
        ...(supplier.businessLength ? { business_length: supplier.businessLength } : {}),
        ...(supplier.isNew !== undefined ? { is_new_supplier: supplier.isNew } : {}),
      })),
    } : {}),
  }
  return {
    tenantId,
    slug: detail.slug,
    profileData,
    schemaVersion: "legacy-company-trade-detail",
    fetchedAt: detail.capturedAt,
    createdAt: detail.capturedAt,
    updatedAt: detail.capturedAt,
  }
}

interface CompanyTradeResolverInput {
  name: string
  website: string
  country: string
}

interface CompanyTradeResolverCandidate {
  slug: string
  title: string
  website: string
  totalShipments: number
}

async function resolveCompanyTradeSlug(
  input: CompanyTradeResolverInput,
  context: SearchLeadsServerContext,
): Promise<{ slug?: string } | { error: ReturnType<typeof providerError> }> {
  const apiKey = cleanString(context.env.IMPORTYETI_API_KEY)
  if (!apiKey) {
    return { error: providerError("importyeti", "missing_config", "Customs data access is not configured.", false) }
  }
  if (!context.fetch) {
    return { error: providerError("importyeti", "provider_unavailable", "Customs company resolution is unavailable.", true) }
  }

  const baseUrl = cleanString(context.env.IMPORTYETI_BASE_URL) || "https://data.importyeti.com"
  const attempts: Array<["name" | "website", string]> = []
  if (input.name) attempts.push(["name", input.name])
  if (input.website) attempts.push(["website", normalizeDomain(input.website) || input.website])

  const candidates = new Map<string, CompanyTradeResolverCandidate>()
  for (const [field, query] of attempts) {
    const searchUrl = new URL(`${baseUrl.replace(/\/+$/, "")}/v1.0/company/search`)
    // The endpoint ranks many regional and facility variants ahead of the canonical importer.
    // Search the complete bounded result set before scoring (Samsung America is outside the first 10).
    searchUrl.searchParams.set("page_size", "50")
    searchUrl.searchParams.set("offset", "0")
    searchUrl.searchParams.set(field, query)
    try {
      const response = await context.fetch(searchUrl, {
        method: "GET",
        headers: { "Accept": "application/json", "IYApiKey": apiKey },
      })
      const payload = recordValue(await safeJson(response))
      if (response.ok) {
        for (const candidate of companyTradeResolverCandidates(payload)) candidates.set(candidate.slug, candidate)
        continue
      }
      if (response.status === 404) continue
      const category = categoryForStatus(response.status)
      return {
        error: providerError(
          "importyeti",
          category,
          `Customs company resolution returned HTTP ${response.status}.`,
          retryableStatus(response.status),
          response.status,
          requestIdFromPayload(payload) ?? readRequestId(response),
        ),
      }
    } catch {
      return { error: providerError("importyeti", "provider_unavailable", "Customs company resolution is unavailable.", true) }
    }
  }
  return { slug: selectCompanyTradeResolverCandidate([...candidates.values()], input)?.slug }
}

function companyTradeResolverCandidates(payload: Record<string, unknown>): CompanyTradeResolverCandidate[] {
  const rawData = payload.data
  const rows = Array.isArray(rawData)
    ? rawData
    : arrayValue(recordValue(rawData).data)
  return rows.flatMap((value) => {
    const row = recordValue(value)
    const slug = normalizeImportYetiSlug(firstString(row, ["key", "company_link", "company_url", "slug"]))
    const title = firstString(row, ["title", "company_name", "name"])
    if (!slug || !title) return []
    return [{
      slug,
      title,
      website: firstString(row, ["website", "company_website", "domain"]),
      totalShipments: numberValue(row.totalShipments) ?? numberValue(row.total_shipments) ?? 0,
    }]
  })
}

function selectCompanyTradeResolverCandidate(
  candidates: CompanyTradeResolverCandidate[],
  input: CompanyTradeResolverInput,
): CompanyTradeResolverCandidate | undefined {
  const expectedDomain = normalizeDomain(input.website)
  const scored = candidates.flatMap((candidate) => {
    const candidateDomain = normalizeDomain(candidate.website)
    if (expectedDomain && candidateDomain && expectedDomain !== candidateDomain) return []
    const domainMatch = Boolean(expectedDomain && candidateDomain && expectedDomain === candidateDomain)
    const nameScore = fuzzyCompanyNameScore(input.name, candidate.title)
    // A shared corporate domain cannot override a clearly incompatible entity name.
    if (input.name && nameScore === undefined) return []
    if (!input.name && !domainMatch) return []
    return [{ candidate, score: (domainMatch ? 1_000 : 0) + (nameScore ?? 0) }]
  })
  scored.sort((left, right) => right.score - left.score
    || right.candidate.totalShipments - left.candidate.totalShipments
    || left.candidate.slug.localeCompare(right.candidate.slug))
  const first = scored[0]
  const second = scored[1]
  if (!first || (second && first.score - second.score < 5)) return undefined
  return first.candidate
}

function fuzzyCompanyNameScore(expected: string, candidate: string): number | undefined {
  const expectedTokens = resolverCompanyNameTokens(expected)
  const candidateTokens = resolverCompanyNameTokens(candidate)
  if (!expectedTokens.length || !candidateTokens.length) return undefined
  const matched = expectedTokens.filter((expectedToken) => candidateTokens.some(
    (candidateToken) => companyTokenSimilarity(expectedToken, candidateToken) >= 0.8,
  ))
  if (matched.length !== expectedTokens.length) return undefined
  if (expectedTokens.length === 1 && companyTokenSimilarity(expectedTokens[0], candidateTokens[0] ?? "") < 1) {
    return undefined
  }
  const extras = Math.max(0, candidateTokens.length - expectedTokens.length)
  if (extras > 0) return undefined
  const exact = expectedTokens.join(" ") === candidateTokens.join(" ")
  return 100 + (exact ? 30 : 0)
}

function resolverCompanyNameTokens(value: string): string[] {
  const stop = new Set([
    "inc", "incorporated", "llc", "ltd", "limited", "co", "company", "corp", "corporation", "plc",
    "the", "usa", "us", "america", "american", "holdings", "holding", "group",
  ])
  const raw = normalizeName(value).split(/\s+/).filter(Boolean)
  const joined: string[] = []
  for (let index = 0; index < raw.length; index += 1) {
    if (raw[index]?.length === 1) {
      let compact = ""
      while (raw[index]?.length === 1) {
        compact += raw[index]
        index += 1
      }
      index -= 1
      if (compact) joined.push(compact)
    } else {
      joined.push(raw[index] ?? "")
    }
  }
  return joined.filter((token) => token && !stop.has(token))
}

function companyTokenSimilarity(left: string, right: string): number {
  if (left === right) return 1
  if (!left || !right || Math.min(left.length, right.length) < 4) return 0
  const distance = levenshteinDistance(left, right)
  return 1 - distance / Math.max(left.length, right.length)
}

function levenshteinDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex]
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        (current[rightIndex - 1] ?? 0) + 1,
        (previous[rightIndex] ?? 0) + 1,
        (previous[rightIndex - 1] ?? 0) + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      )
    }
    previous = current
  }
  return previous[right.length] ?? right.length
}

async function loadOrFetchTradeDetail(
  slug: string,
  context: SearchLeadsServerContext,
  projectCompany = true,
): Promise<TradeDetailLoadResult> {
  const clean = cleanString(slug).toLowerCase()
  if (!clean) return { error: providerError("importyeti", "validation_failed", "Company slug is required.", false) }
  const cached = await context.importYetiProfileRepository.getBySlug(clean)
  if (cached) return { snapshot: cached, cacheState: "durable_hit" }
  const legacy = await context.repository.getCompanyTradeDetail(clean)
  if (legacy) return { legacyDetail: legacy, cacheState: "durable_hit" }

  const key = `${context.actor.tenantId}:${clean}:${projectCompany}`
  const existing = detailFlights.get(key)
  if (existing) return existing

  const flight = (async () => {
    const rechecked = await context.importYetiProfileRepository.getBySlug(clean)
    if (rechecked) return { snapshot: rechecked, cacheState: "durable_hit" as const }
    const legacyRecheck = await context.repository.getCompanyTradeDetail(clean)
    if (legacyRecheck) return { legacyDetail: legacyRecheck, cacheState: "durable_hit" as const }
    return fetchSanitizePersistAndNormalize(clean, context, undefined, projectCompany)
  })().finally(() => detailFlights.delete(key))
  detailFlights.set(key, flight)
  return flight
}

async function fetchSanitizePersistAndNormalize(
  slug: string,
  context: SearchLeadsServerContext,
  lastRefreshIdempotencyKey?: string,
  projectCompany = true,
): Promise<TradeDetailLoadResult> {
  const clean = cleanString(slug).toLowerCase()
  if (!clean) return { error: providerError("importyeti", "validation_failed", "Company slug is required.", false) }
  const apiKey = cleanString(context.env.IMPORTYETI_API_KEY)
  if (!apiKey) return { error: providerError("importyeti", "missing_config", "ImportYeti API key is required for trade detail.", false) }
  if (!context.fetch) return { error: providerError("importyeti", "provider_unavailable", "No server-side fetch implementation is available.", true) }

  const baseUrl = cleanString(context.env.IMPORTYETI_BASE_URL) || "https://data.importyeti.com"
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}/v1.0/company/${encodeURIComponent(clean)}`)
  const response = await context.fetch(url, { method: "GET", headers: { "Accept": "application/json", "IYApiKey": apiKey } })
  const payload = await safeJson(response)
  const requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? `importyeti-detail-${stableHash(clean)}`
  if (!response.ok) {
    return { error: providerError("importyeti", categoryForStatus(response.status), `ImportYeti company detail returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId) }
  }
  const observedAt = context.now()
  const profileData = sanitizeImportYetiProfileData(recordValue(payload).data)
  if (!profileData || Object.keys(profileData).length === 0) {
    return { error: providerError("importyeti", "record_not_found", `No trade detail found for ${clean}.`, false) }
  }
  const snapshot = await context.importYetiProfileRepository.upsertSuccessfulSnapshot({
    tenantId: context.actor.tenantId,
    slug: clean,
    profileData,
    schemaVersion: IMPORTYETI_COMPANY_PROFILE_SCHEMA_VERSION,
    requestId,
    requestCost: numberValue(recordValue(payload).requestCost),
    executionTime: cleanString(recordValue(payload).executionTime),
    ...(lastRefreshIdempotencyKey ? { lastRefreshIdempotencyKey } : {}),
    fetchedAt: observedAt,
  })
  const summary = normalizeCompleteImportYetiProfile({ slug: clean, profileData, now: observedAt }).profile.shipmentSummary
  if (projectCompany) await context.repository.updateCompanyTradeSnapshot(clean, {
    ...(summary.totalShipments !== undefined ? { shipments: summary.totalShipments } : {}),
    ...(summary.monthlyTeuRecent !== undefined ? { teu: Math.round(summary.monthlyTeuRecent) } : {}),
  }, observedAt)
  await context.repository.appendUsage(usageEntry({
    providerId: "importyeti",
    operation: "trade_company_detail",
    status: "completed",
    totalCallCount: 1,
    newCallCount: 1,
    cachedCallCount: 0,
    credits: numberValue(recordValue(payload).requestCost) ?? 1,
    requestId,
    now: observedAt,
  }))
  return { snapshot, cacheState: "miss" }
}

function tradeDetailResponse(
  snapshot: ImportYetiCompanyProfileSnapshot,
  cacheState: TradeDetailCacheState,
  context: SearchLeadsServerContext,
): CompanyTradeDetailResponse {
  const detail = {
    ...normalizeCompleteImportYetiProfile({ slug: snapshot.slug, profileData: snapshot.profileData, now: context.now() }),
    capturedAt: snapshot.fetchedAt,
  }
  if (snapshot.salesBrief) detail.salesBrief = snapshot.salesBrief
  const response: CompanyTradeDetailResponse = {
    ok: true,
    detail,
    cacheState,
    fetchedAt: snapshot.fetchedAt,
    schemaVersion: snapshot.schemaVersion,
  }
  if (snapshot.requestCost !== undefined) response.requestCost = snapshot.requestCost
  return response
}

const salesBriefFlights = new Map<string, Promise<ImportYetiCompanyProfileSnapshot>>()

async function ensureSalesBrief(
  snapshot: ImportYetiCompanyProfileSnapshot,
  context: SearchLeadsServerContext,
): Promise<ImportYetiCompanyProfileSnapshot> {
  if (snapshot.salesBrief || !cleanString(context.env.OPENAI_API_KEY)) return snapshot
  const key = `${context.actor.tenantId}:${snapshot.slug}:${snapshot.fetchedAt}`
  const existing = salesBriefFlights.get(key)
  if (existing) return existing

  const flight = (async () => {
    const detail = normalizeCompleteImportYetiProfile({
      slug: snapshot.slug,
      profileData: snapshot.profileData,
      now: context.now(),
    })
    const salesBrief = await generateImportYetiSalesBrief({
      detail,
      env: context.env,
      fetch: context.fetch,
      now: context.now(),
    })
    if (salesBrief.source !== "openai") return { ...snapshot, salesBrief }
    try {
      return await context.importYetiProfileRepository.saveSalesBrief({
        slug: snapshot.slug,
        expectedProfileFetchedAt: snapshot.fetchedAt,
        salesBrief,
      })
    } catch {
      return { ...snapshot, salesBrief }
    }
  })().finally(() => salesBriefFlights.delete(key))
  salesBriefFlights.set(key, flight)
  return flight
}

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

function createLeadEnrichmentProvider(context: SearchLeadsServerContext) {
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

async function verifySearchContactEmail(input: {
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

function normalizeOutscraperCompanies(payload: unknown): Array<Omit<CompanyRecord, "id" | "createdAt" | "updatedAt" | "sourceIds">> {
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
function applyOutscraperContactsEnrichment(url: URL, env: SearchLeadsServerEnv): void {
  if (normalizeProviderName(env.OUTSCRAPER_CONTACTS_ENRICHMENT, "") !== "true") return
  url.searchParams.set("enrichment", "domains_service")
  const fields = url.searchParams.get("fields")
  url.searchParams.set("fields", `${fields},email_1,facebook,instagram,linkedin,twitter,youtube,tiktok`)
}

function normalizeApolloOrganizationProfile(person: Record<string, unknown> | undefined): CompanyEnrichmentProfile | undefined {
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

function compactSocialLinks(input: CompanySocialLinks): CompanySocialLinks | undefined {
  const entries = Object.entries(input).filter(([, value]) => Boolean(cleanString(value)))
  return entries.length > 0 ? Object.fromEntries(entries.map(([key, value]) => [key, cleanString(value)])) : undefined
}

const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "aol.com", "icloud.com", "live.com", "msn.com",
  "gmx.com", "proton.me", "protonmail.com", "yandex.com", "qq.com", "163.com", "126.com", "foxmail.com",
])

function applyCompanyEnrichmentProfile(company: CompanyRecord, profile: CompanyEnrichmentProfile | undefined): CompanyRecord {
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

function backfillCompanyDomainFromEmail(company: CompanyRecord, email: string | undefined): CompanyRecord {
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

function buildSearchEvidence(input: {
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


async function resolveLeadIntelligence(input: {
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
async function searchStoredLeadsFallback(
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

function buildMapsQuery(input: SearchJobInput): string {
  return [input.query, input.location, input.country].map(cleanString).filter(Boolean).join(" ")
}

function buildTradeProductQuery(input: SearchJobInput): string {
  const raw = cleanString(input.query)
  const normalized = normalizeName(raw)
  if (/hvac|air conditioner|air conditioning|a\/c|heating ventilation/.test(normalized)) return "HVAC air conditioning equipment"
  if (/auto|automotive|car part|vehicle|chassis|suspension|brake|control arm/.test(normalized)) return "automotive replacement parts"
  if (/bearing|bearings/.test(normalized)) return "industrial bearings"
  if (/fastener|screw|bolt|nut|hardware/.test(normalized)) return "industrial fasteners hardware"
  if (/led|lighting|light fixture|lamp/.test(normalized)) return "LED lighting products"
  if (/storage|organizer|organiser|container|box|rack/.test(normalized)) return "storage organizer products"

  const locationWords = [
    input.location,
    input.country,
    "united states",
    "usa",
    "us",
    "america",
    "arkansas",
    "california",
    "texas",
    "florida",
    "ohio",
    "michigan",
    "illinois",
    "pennsylvania",
    "connecticut",
    "new york",
    "little rock",
    "los angeles",
    "dallas",
    "houston",
    "chicago",
    "miami",
    "detroit",
    "philadelphia",
  ].map(cleanString).filter(Boolean)
  let cleaned = raw
  for (const location of locationWords) {
    cleaned = cleaned.replace(new RegExp(escapeRegExp(location), "gi"), " ")
  }
  cleaned = cleaned
    .replace(/\b(distributors?|importers?|buyers?|wholesalers?|manufacturers?|companies?|suppliers?|need|looking|search|find|with|near|around|in|for|and|or|the|to|of)\b/gi, " ")
    .replace(/[^a-zA-Z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return cleaned.split(/\s+/).slice(0, 6).join(" ") || raw
}

function buildCompanyVerificationQuery(company: CompanyCandidate, input: SearchJobInput): string {
  return [
    company.name,
    company.city || input.location,
    company.state,
    company.country || input.country,
    company.domain,
  ].map(cleanString).filter(Boolean).join(" ")
}

function setSearchParamIfMissing(url: URL, key: string, value: string): void {
  if (!url.searchParams.has(key)) url.searchParams.set(key, value)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function mergeCompanyCandidate(primary: CompanyCandidate, verification: CompanyCandidate | undefined): CompanyCandidate {
  if (!verification || !isCompanyVerificationMatch(primary, verification)) return primary
  const merged: CompanyCandidate = {
    ...primary,
    importYetiSlug: primary.importYetiSlug || verification.importYetiSlug,
    domain: verification.domain || primary.domain,
    website: verification.website || primary.website,
    phone: verification.phone || primary.phone,
    address: verification.address || primary.address,
    country: verification.country || primary.country,
    state: verification.state || primary.state,
    city: verification.city || primary.city,
    category: verification.category || primary.category,
    rating: verification.rating ?? primary.rating,
    reviewCount: verification.reviewCount ?? primary.reviewCount,
    socialLinks: compactSocialLinks({ ...verification.socialLinks, ...primary.socialLinks }),
    tradeStats: primary.tradeStats ?? verification.tradeStats,
  }
  return {
    ...merged,
    name: primary.name || verification.name,
    normalizedName: normalizeName(primary.name || verification.name),
  }
}

function resolveImportYetiSlug(row: Record<string, unknown>): string | undefined {
  const explicitSlug = normalizeImportYetiSlug(
    firstString(row, ["importYetiSlug", "import_yeti_slug", "company_slug", "slug", "company_key"]),
  )
  if (explicitSlug) return explicitSlug

  const linkedSlug = normalizeImportYetiSlug(
    firstString(row, ["company_link", "company_url", "url", "link", "href"]),
  )
  if (linkedSlug) return linkedSlug

  // PowerQuery's live faceted shape can expose only a human-readable company key. ImportYeti's
  // detail route uses the corresponding URL slug, so preserve the connection for those rows.
  return slugifyImportYetiCompanyName(firstString(row, [
    "title",
    "company_name",
    "consignee_name",
    "buyer_name",
    "importer_name",
    "name",
    "key",
  ]))
}

function slugifyImportYetiCompanyName(value: string | undefined): string | undefined {
  const slug = cleanString(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return slug && /[a-z]/.test(slug) ? slug : undefined
}

function normalizeImportYetiSlug(value: string | undefined): string | undefined {
  const clean = cleanString(value)
  if (!clean) return undefined
  const withoutQuery = clean.split(/[?#]/)[0]?.replace(/\/+$/, "") || clean
  const companyPathMatch = withoutQuery.match(/(?:^|\/)company\/([^/]+)$/i)
  const candidate = companyPathMatch?.[1] || (withoutQuery.includes("/") ? withoutQuery.split("/").filter(Boolean).pop() : withoutQuery)
  const slug = cleanString(candidate).toLowerCase()
  return /^[a-z0-9][a-z0-9-]*$/.test(slug) && /[a-z]/.test(slug) ? slug : undefined
}

function isCompanyVerificationMatch(primary: CompanyCandidate, verification: CompanyCandidate): boolean {
  const primaryDomain = normalizeDomain(primary.domain || primary.website)
  const verificationDomain = normalizeDomain(verification.domain || verification.website)
  if (primaryDomain && verificationDomain && primaryDomain === verificationDomain) return true
  const primaryName = normalizeName(primary.name)
  const verificationName = normalizeName(verification.name)
  if (!primaryName || !verificationName) return false
  if (primaryName === verificationName) return true
  const primaryTokens = significantNameTokens(primaryName)
  const verificationTokens = significantNameTokens(verificationName)
  if (!primaryTokens.length || !verificationTokens.length) return false
  const overlap = primaryTokens.filter((token) => verificationTokens.includes(token)).length
  return overlap >= Math.min(2, primaryTokens.length, verificationTokens.length)
}

function significantNameTokens(value: string): string[] {
  const stop = new Set(["inc", "llc", "ltd", "co", "company", "corp", "corporation", "the", "usa", "us"])
  return value
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z0-9]/g, ""))
    .filter((token) => token.length > 2 && !stop.has(token))
}

function shouldSkipCompanyCandidate(company: CompanyCandidate, input: SearchJobInput): boolean {
  const searchText = normalizeName([input.query, input.buyerType].filter(Boolean).join(" "))
  const companyText = normalizeName([company.name, company.category].filter(Boolean).join(" "))
  const logisticsAllowed = /logistics|freight|shipping|carrier|transport|forwarder|warehouse/.test(searchText)
  if (!logisticsAllowed && /freight|shipping|logistics|carrier|transport|trucking|forwarder|customs broker|brokerage/.test(companyText)) {
    return true
  }
  const retailAllowed = /retail|retailer|big box|supermarket|marketplace|amazon|walmart|wal mart|target|costco|home depot|lowe/.test(searchText)
  if (!retailAllowed && /retailer|supermarket|department store|big box|marketplace|\bwal\s*mart\b|\bwalmart\b|\bamazon\b|\btarget\b|\bcostco\b|\bdollar general\b|\bhome depot\b|\blowes\b|\blowe's\b/.test(companyText)) {
    return true
  }
  return !matchesRequestedLocation(company, input)
}

function matchesRequestedLocation(company: CompanyCandidate, input: SearchJobInput): boolean {
  const requested = normalizeName([input.location, input.query].filter(Boolean).join(" "))
  if (!requested) return true
  const requestedCountry = normalizeName(input.country ?? "")
  const country = normalizeName(company.country ?? "")
  if (requestedCountry && country && !countriesMatch(country, requestedCountry)) return false
  const state = normalizeName(company.state ?? "")
  const city = normalizeName(company.city ?? "")
  const address = normalizeName(company.address ?? "")
  const targetStates = [
    ["arkansas", "ar"],
    ["california", "ca"],
    ["texas", "tx"],
    ["florida", "fl"],
    ["new york", "ny"],
    ["ohio", "oh"],
    ["michigan", "mi"],
    ["illinois", "il"],
    ["pennsylvania", "pa"],
    ["connecticut", "ct"],
    ["ontario", "on"],
    ["quebec", "qc"],
    ["british columbia", "bc"],
    ["alberta", "ab"],
  ]
  const requestedState = targetStates.find(([name, abbr]) => requested.includes(name) || requested.split(" ").includes(abbr))
  // Only reject an EXPLICIT mismatch. Apollo org-search rows often omit city/state, and when a city/
  // region is requested it is already passed to Apollo as a location filter — so missing local fields
  // should NOT drop the row (that dropped every result for city-scoped queries like "芝加哥轮胎").
  if (requestedState && (state || address) && !requestedState.some((token) => state === token || state.includes(token) || address.includes(token))) {
    return false
  }
  const cityHints = ["little rock", "dallas", "los angeles", "chicago", "houston", "miami", "detroit", "philadelphia", "new york", "toronto", "vancouver", "montreal", "calgary", "ottawa"]
  const requestedCity = cityHints.find((hint) => requested.includes(hint))
  if (requestedCity && (city || address) && !city.includes(requestedCity) && !address.includes(requestedCity)) {
    return false
  }
  return true
}

function countriesMatch(candidate: string, requested: string): boolean {
  const aliases: Record<string, string[]> = {
    "united states": ["united states", "usa", "us", "u s", "u s a"],
    "canada": ["canada", "ca"],
    "mexico": ["mexico", "mx"],
  }
  const requestedAliases = aliases[requested] ?? [requested]
  return requestedAliases.some((alias) => candidate === alias || candidate.includes(alias))
}

function outscraperRegion(country: string | undefined): string | undefined {
  const normalized = normalizeName(country ?? "")
  if (!normalized) return undefined
  if (normalized === "united states" || normalized === "usa" || normalized === "us") return "us"
  if (normalized === "canada") return "ca"
  if (normalized === "mexico") return "mx"
  return undefined
}

function providerError(
  providerId: string,
  category: ProviderErrorCategory,
  message: string,
  retryable: boolean,
  statusCode?: number,
  requestId?: string,
): ProviderErrorBody {
  return {
    providerId,
    category,
    message: redact(message),
    retryable,
    ...(statusCode === undefined ? {} : { statusCode }),
    ...(requestId ? { requestId } : {}),
  }
}

function failedSource(
  providerId: string,
  operation: string,
  category: ProviderErrorCategory,
  jobId: string,
  context: SearchLeadsServerContext,
): SearchSource {
  return {
    id: `source-${stableHash(`${jobId}:${providerId}:${operation}:${category}`)}`,
    providerId,
    operation,
    mode: "manual",
    status: "failed",
    capturedAt: context.now(),
    license: "Provider was not configured; no external call was made.",
    error: providerError(providerId, category, `${providerId} is not configured.`, false),
  }
}

function usageEntry(input: {
  providerId: string
  operation: string
  status: "completed" | "failed" | "cached"
  now: string
  totalCallCount?: number
  cachedCallCount?: number
  newCallCount?: number
  credits?: number
  requestId?: string
  searchJobId?: string
}): ProviderUsageEntry {
  return {
    id: `usage-${stableHash(`${input.providerId}:${input.operation}:${input.requestId ?? ""}:${input.now}`)}`,
    providerId: input.providerId,
    operation: input.operation,
    credits: input.credits ?? 0,
    totalCallCount: input.totalCallCount ?? ((input.cachedCallCount ?? 0) + (input.newCallCount ?? 0)),
    cachedCallCount: input.cachedCallCount ?? 0,
    newCallCount: input.newCallCount ?? 0,
    status: input.status,
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...(input.searchJobId ? { searchJobId: input.searchJobId } : {}),
    recordedAt: input.now,
  }
}

function summarizeUsage(records: ProviderUsageEntry[]) {
  return records.reduce((total, entry) => ({
    credits: total.credits + entry.credits,
    totalCallCount: total.totalCallCount + entry.totalCallCount,
    cachedCallCount: total.cachedCallCount + entry.cachedCallCount,
    newCallCount: total.newCallCount + entry.newCallCount,
  }), {
    credits: 0,
    totalCallCount: 0,
    cachedCallCount: 0,
    newCallCount: 0,
  })
}

function expandLead(
  lead: LeadRecord,
  companies: Map<string, CompanyRecord>,
  contacts: Map<string, ContactRecord>,
  evidence: Map<string, LeadEvidence>,
): LeadRecord & { company: CompanyRecord; contact?: ContactRecord; evidence: LeadEvidence[] } {
  const company = companies.get(lead.companyId)
  const contact = lead.contactId ? contacts.get(lead.contactId) : undefined
  return {
    ...lead,
    company: company ?? emptyCompany(lead.companyId),
    ...(contact ? { contact } : {}),
    evidence: lead.evidenceIds.map((id) => evidence.get(id)).filter((item): item is LeadEvidence => Boolean(item)),
  }
}

function emptyCompany(id: string): CompanyRecord {
  return {
    id,
    name: "Unknown company",
    normalizedName: "unknown company",
    sourceIds: [],
    createdAt: isoNow(),
    updatedAt: isoNow(),
  }
}

function normalizeManualCompany(
  input: ManualCustomerInput["company"],
  sourceId: string,
): Omit<CompanyRecord, "id" | "createdAt" | "updatedAt"> {
  const name = cleanString(input.name)
  const website = cleanString(input.website) || undefined
  return {
    name,
    normalizedName: normalizeName(name),
    domain: normalizeDomain(website),
    website,
    category: cleanString(input.category) || undefined,
    country: cleanString(input.country) || undefined,
    state: cleanString(input.state) || undefined,
    city: cleanString(input.city) || undefined,
    address: cleanString(input.address) || undefined,
    phone: cleanString(input.phone) || undefined,
    sourceIds: [sourceId],
  }
}

function normalizeManualContact(
  input: ManualCustomerInput["contact"],
  companyId: string,
  sourceId: string,
): Omit<ContactRecord, "id" | "createdAt" | "updatedAt"> {
  return {
    companyId,
    fullName: cleanString(input.fullName),
    title: cleanString(input.title) || undefined,
    email: cleanString(input.email).toLowerCase() || undefined,
    phone: cleanString(input.phone) || undefined,
    linkedinUrl: cleanString(input.linkedinUrl) || undefined,
    verificationStatus: "unknown",
    sourceIds: [sourceId],
  }
}

function manualContactUpdateFields(
  input: Omit<ContactRecord, "id" | "createdAt" | "updatedAt">,
): Partial<Pick<ContactRecord, "fullName" | "title" | "email" | "phone" | "linkedinUrl">> {
  return nonEmptyManualFields({
    fullName: input.fullName,
    title: input.title,
    email: input.email,
    phone: input.phone,
    linkedinUrl: input.linkedinUrl,
  })
}

function manualCompanyDedupKey(input: Pick<CompanyRecord, "domain" | "name" | "country">): string {
  return input.domain
    ? `domain:${input.domain}`
    : `name-country:${normalizeName(input.name)}:${normalizeName(input.country ?? "")}`
}

function manualContactDedupKey(input: Pick<ContactRecord, "companyId" | "fullName" | "email" | "phone">): string {
  return input.email
    ? `email:${input.email.toLowerCase()}`
    : `company-name-phone:${input.companyId}:${normalizeName(input.fullName)}:${normalizePhone(input.phone ?? "")}`
}

function manualLeadDedupKey(companyId: string, contactId: string): string {
  return `company-contact:${companyId}:${contactId}`
}

function manualCompanyIdentityMatches(
  candidate: Pick<CompanyRecord, "domain" | "name" | "country">,
  input: Pick<CompanyRecord, "domain" | "name" | "country">,
): boolean {
  const domainMatches = Boolean(input.domain && candidate.domain?.toLowerCase() === input.domain.toLowerCase())
  const candidateCountry = normalizeName(candidate.country ?? "")
  const inputCountry = normalizeName(input.country ?? "")
  const fallbackMatches = normalizeName(candidate.name) === normalizeName(input.name)
    && (!candidateCountry || !inputCountry || candidateCountry === inputCountry)
  return domainMatches || fallbackMatches
}

function manualContactIdentityMatches(
  candidate: Pick<ContactRecord, "companyId" | "fullName" | "email" | "phone">,
  input: Pick<ContactRecord, "companyId" | "fullName" | "email" | "phone">,
): boolean {
  const emailMatches = Boolean(input.email && candidate.email?.toLowerCase() === input.email.toLowerCase())
  const candidatePhone = normalizePhone(candidate.phone ?? "")
  const inputPhone = normalizePhone(input.phone ?? "")
  const fallbackMatches = candidate.companyId === input.companyId
    && normalizeName(candidate.fullName) === normalizeName(input.fullName)
    && (!candidatePhone || !inputPhone || candidatePhone === inputPhone)
  return emailMatches || fallbackMatches
}

function oneManualIdentityCandidate<T>(candidates: T[]): T | undefined {
  if (candidates.length > 1) throw new ManualCustomerIdentityAmbiguityError()
  return candidates[0]
}

function normalizePhone(value: string): string {
  return value.replace(/\D/g, "")
}

function nonEmptyManualFields<T extends Record<string, unknown>>(input: T): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (typeof value === "string") return value.length > 0
    if (Array.isArray(value)) return value.length > 0
    return value !== undefined && value !== null
  })) as Partial<T>
}

export function companyDedupKey(input: Pick<CompanyRecord, "domain" | "name" | "address" | "phone">): string {
  if (input.domain) return `domain:${normalizeDomain(input.domain)}`
  if (input.phone) return `phone:${digits(input.phone)}`
  return `name-address:${normalizeName(input.name)}:${normalizeName(input.address ?? "")}`
}

export function contactDedupKey(input: Pick<ContactRecord, "companyId" | "fullName" | "email" | "linkedinUrl" | "phone">): string {
  if (input.email) return `email:${input.email.toLowerCase()}`
  if (input.linkedinUrl) return `linkedin:${input.linkedinUrl.toLowerCase()}`
  if (input.phone) return `phone:${digits(input.phone)}`
  return `company-name:${input.companyId}:${normalizeName(input.fullName)}`
}

export function leadDedupKey(input: Pick<LeadRecord, "companyId" | "contactId">): string {
  return `${input.companyId}:${input.contactId ?? "company"}`
}

function statusCodeForCategory(category: ProviderErrorCategory, statusCode?: number): number {
  if (statusCode) return statusCode
  if (category === "missing_config") return 409
  if (category === "authentication_failed") return 401
  if (category === "authorization_failed") return 403
  if (category === "validation_failed") return 400
  if (category === "record_not_found") return 404
  if (category === "credit_exhausted") return 402
  if (category === "rate_limited") return 429
  return 502
}

function categoryForStatus(status: number): ProviderErrorCategory {
  if (status === 400 || status === 422) return "validation_failed"
  if (status === 401) return "authentication_failed"
  if (status === 403) return "authorization_failed"
  if (status === 404) return "record_not_found"
  if (status === 409) return "duplicate_request"
  if (status === 402) return "credit_exhausted"
  if (status === 429) return "rate_limited"
  if (status >= 500) return "provider_unavailable"
  return "unknown_provider_error"
}

function retryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

function zeroBounceStatus(status: string): VerificationStatus {
  const normalized = status.toLowerCase()
  if (["valid"].includes(normalized)) return "verified"
  if (["catch-all", "unknown"].includes(normalized)) return "risky"
  if (["invalid", "do_not_mail", "spamtrap", "abuse"].includes(normalized)) return "undeliverable"
  return "unknown"
}

function zeroBounceErrorCategory(message: string): ProviderErrorCategory {
  return /api\s*key|invalid\s*key|disabled|account/i.test(message)
    ? "authentication_failed"
    : "validation_failed"
}

function apolloVerificationStatus(status: string, email: string): VerificationStatus {
  if (!email) return "unknown"
  const normalized = status.toLowerCase()
  if (normalized === "verified") return "verified"
  if (normalized === "likely to engage" || normalized === "likely_to_engage") return "risky"
  return "unknown"
}

function parseLeadStage(value: unknown): LeadStage | undefined {
  const stage = cleanString(value)
  return ["new", "verified", "qualified", "in_campaign", "disqualified"].includes(stage)
    ? stage as LeadStage
    : undefined
}

function normalizeProviderName(value: string | undefined, fallback: string): string {
  return value?.trim().toLowerCase() || fallback
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim()
}

class ManualCustomerValidationError extends Error {
  readonly field: string

  constructor(field: string, message: string) {
    super(message)
    this.name = "ManualCustomerValidationError"
    this.field = field
  }
}

function parseManualCustomerBody(value: unknown): ManualCustomerInput {
  const body = recordValue(value)
  const company = recordValue(body.company)
  const contact = recordValue(body.contact)
  return {
    company: withoutUndefined({
      name: boundedString(company.name, "company.name", 160, true)!,
      website: normalizeOptionalUrl(company.website, "company.website"),
      category: boundedString(company.category, "company.category", 120),
      country: boundedString(company.country, "company.country", 120),
      state: boundedString(company.state, "company.state", 120),
      city: boundedString(company.city, "company.city", 120),
      address: boundedString(company.address, "company.address", 500),
      phone: boundedString(company.phone, "company.phone", 120),
    }),
    contact: withoutUndefined({
      fullName: boundedString(contact.fullName, "contact.fullName", 160, true)!,
      title: boundedString(contact.title, "contact.title", 120),
      email: normalizeBusinessEmail(contact.email),
      phone: boundedString(contact.phone, "contact.phone", 120),
      linkedinUrl: normalizeOptionalUrl(contact.linkedinUrl, "contact.linkedinUrl"),
    }),
  }
}

function parseLegacyManualCustomerBody(body: Record<string, unknown>): ManualCustomerInput {
  return parseManualCustomerBody({
    company: {
      name: body.company,
      website: normalizeLegacyWebsite(body.website),
      country: body.country,
      state: body.state,
      city: body.city,
      phone: body.phone,
    },
    contact: {
      fullName: cleanString(body.contact) || "联系人待确认",
      title: body.title,
      email: body.email,
      phone: body.phone,
    },
  })
}

function normalizeLegacyWebsite(value: unknown): string | undefined {
  const normalized = boundedString(value, "company.website", 2_048)
  if (!normalized) return undefined
  if (/^https?:\/\//i.test(normalized)) {
    return normalizeOptionalUrl(normalized, "company.website")
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(normalized)) {
    throw new ManualCustomerValidationError("company.website", "must use http or https.")
  }
  return normalizeOptionalUrl(`https://${normalized}`, "company.website")
}

function normalizeOptionalUrl(value: unknown, field: string): string | undefined {
  const normalized = boundedString(value, field, 2_048)
  if (!normalized) return undefined
  const url = normalizeWebsiteUrl(normalized)
  if (!url) throw new ManualCustomerValidationError(field, "must be a valid http or https URL.")
  return url
}

function normalizeBusinessEmail(value: unknown): string | undefined {
  const normalized = boundedString(value, "contact.email", 254)?.toLowerCase()
  if (!normalized) return undefined
  const separator = normalized.lastIndexOf("@")
  const local = normalized.slice(0, separator)
  const domain = normalized.slice(separator + 1)
  const localIsPlausible = /^[^\s@.]+(?:\.[^\s@.]+)*$/u.test(local)
  const labels = domain.split(".")
  const domainIsPlausible = domain.length <= 253 &&
    labels.length >= 2 &&
    labels.every((label) => label.length >= 1 &&
      label.length <= 63 &&
      /^[a-z\d-]+$/.test(label) &&
      !label.startsWith("-") &&
      !label.endsWith("-")) &&
    /[a-z]/.test(labels.at(-1) ?? "")
  if (separator <= 0 || !localIsPlausible || !domainIsPlausible) {
    throw new ManualCustomerValidationError("contact.email", "must be a valid business email address.")
  }
  return normalized
}

function boundedString(
  value: unknown,
  field: string,
  max: number,
  required = false,
): string | undefined {
  if (value === undefined || value === null || value === "") {
    if (required) throw new ManualCustomerValidationError(field, "is required.")
    return undefined
  }
  if (typeof value !== "string") {
    throw new ManualCustomerValidationError(field, "must be a string.")
  }
  const normalized = value.trim().replace(/\s+/g, " ")
  if (!normalized) {
    if (required) throw new ManualCustomerValidationError(field, "is required.")
    return undefined
  }
  if (normalized.length > max) {
    throw new ManualCustomerValidationError(field, `must be ${max} characters or fewer.`)
  }
  return normalized
}

function withoutUndefined<T extends Record<string, unknown>>(input: T): T {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as T
}

function normalizeUrl(value: string | undefined): string | undefined {
  const clean = cleanString(value)
  if (!clean) return undefined
  return /^https?:\/\//i.test(clean) ? clean : `https://${clean}`
}

function normalizeDomain(value: string | undefined): string | undefined {
  const url = normalizeUrl(value)
  if (!url) return undefined
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase()
  } catch {
    return cleanString(value).replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0]?.toLowerCase()
  }
}

function cityFromAddress(value: string): string {
  const parts = value.split(",").map((part) => part.trim()).filter(Boolean)
  return parts.length >= 3 ? parts[parts.length - 3] : ""
}

function stateFromAddress(value: string): string {
  const parts = value.split(",").map((part) => part.trim()).filter(Boolean)
  return parts.length >= 2 ? parts[parts.length - 2] : ""
}

function unwrapRows(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload.flatMap((item) => Array.isArray(item) ? item : [item])
  if (!payload || typeof payload !== "object") return []
  const row = recordValue(payload)
  for (const key of ["data", "results", "items", "businesses", "records", "rows"]) {
    const values = unwrapRows(row[key])
    if (values.length) return values
  }
  return []
}

function leadSourceCategory(sourceIds: readonly string[]): LeadPageResult["leads"][number]["sourceCategory"] {
  if (sourceIds.some((id) => id.startsWith("overseas-"))) return "海外线索"
  if (sourceIds.some((id) => id.startsWith("desktop:"))) return "桌面端导入"
  if (sourceIds.some((id) => id.startsWith("source-manual-"))) return "手动添加"
  return "搜索"
}

export function rankContacts(contacts: readonly ContactRecord[]): ContactRecord[] {
  const roleScore = (contact: ContactRecord): number => {
    const value = `${contact.title ?? ""} ${contact.fullName}`
    if (/procurement|purchas|sourcing|采购|采买/i.test(value)) return 3
    if (/owner|founder|president|director|manager|head|负责人|总监|经理|创始人/i.test(value)) return 2
    return 1
  }
  return [...contacts].sort((left, right) =>
    roleScore(right) - roleScore(left)
    || Number(Boolean(right.email)) - Number(Boolean(left.email))
    || right.updatedAt.localeCompare(left.updatedAt),
  )
}

// In-memory ownership scope: the mock repo has no assignment table, so it can only honor
// the "self-created" half of the visibility rule. The Prisma repo adds "assigned to me".
function inMemoryLeadInScope(lead: { createdByUserId?: string }, scope?: LeadOwnershipScope | null): boolean {
  if (!scope) return true
  return lead.createdByUserId === scope.userId
}

function filterInMemoryLeadPage(
  items: LeadPageResult["leads"],
  input: LeadPageQuery,
  verifications: readonly VerificationResult[],
): LeadPageResult["leads"] {
  const stages: Record<string, LeadStage[]> = {
    "新发现": ["new"], "已验证": ["verified", "qualified"], "已触达": ["in_campaign"],
    "已回复": [], "询盘中": [], "成交": [], "高风险": ["disqualified"],
  }
  const latestReverseVerified = new Set(verifications.filter((row) => row.channel === "reverse_evidence" && row.status === "verified").map((row) => row.leadId))
  return items.filter((lead) => {
    const priority = lead.scores.priority
    if (input.tab === "pending" && lead.verificationStatus === "verified") return false
    if (input.tab === "risk" && lead.verificationStatus !== "undeliverable" && lead.stage !== "disqualified") return false
    if (input.q && !`${lead.company.name} ${lead.contact?.fullName ?? ""} ${lead.contact?.email ?? ""}`.toLowerCase().includes(input.q.toLowerCase())) return false
    if (input.countries.length && !input.countries.includes(lead.company.country ?? "")) return false
    if (input.stages.length && !input.stages.some((stage) => (stages[stage] ?? []).includes(lead.stage))) return false
    if (input.sources.length && !input.sources.includes(lead.sourceCategory)) return false
    if (input.scoreBand === "high" && priority < 80) return false
    if (input.scoreBand === "mid" && (priority < 60 || priority >= 80)) return false
    if (input.scoreBand === "low" && priority >= 60) return false
    if (input.verifications.includes("phone") && !lead.company.phone && !lead.contact?.phone) return false
    if (input.verifications.includes("email") && lead.verificationStatus !== "verified" && lead.contact?.verificationStatus !== "verified") return false
    if (input.verifications.includes("customs") && !latestReverseVerified.has(lead.id)) return false
    return true
  })
}

function compareLeadPageRows(left: LeadPageResult["leads"][number], right: LeadPageResult["leads"][number], input: LeadPageQuery): number {
  const sign = input.dir === "asc" ? 1 : -1
  const value = input.sort === "company"
    ? left.company.name.localeCompare(right.company.name)
    : input.sort === "recent"
      ? left.updatedAt.localeCompare(right.updatedAt)
      : left.scores.priority - right.scores.priority
  if (value) return value * sign
  const updated = left.updatedAt.localeCompare(right.updatedAt)
  return updated ? -updated : left.id.localeCompare(right.id)
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function arrayOfStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(cleanString).filter(Boolean) : []
}

function firstString(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = row[key]
    if (Array.isArray(value)) {
      const first = value.map(cleanString).find(Boolean)
      if (first) return first
    }
    const clean = cleanString(value)
    if (clean) return clean
  }
  return ""
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : ""
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

export function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map(cleanString).filter(Boolean)))
}

export function withoutEmpty<T extends Record<string, unknown>>(input: T): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (typeof value === "string") return value.trim().length > 0
    if (Array.isArray(value)) return value.length > 0
    return value !== undefined && value !== null
  })) as Partial<T>
}

function digits(value: string): string {
  return value.replace(/\D/g, "")
}

export function stableHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function clampInt(value: number | undefined, min: number, max: number): number {
  const parsed = Number.isFinite(value) ? Math.round(value ?? min) : min
  return Math.min(max, Math.max(min, parsed))
}

function clampScore(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)))
}

function currentIsoFallback(value: string): string {
  return value || isoNow()
}

function isoNow(): string {
  return new Date().toISOString()
}

async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text()
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

async function safeJson(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "")
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

function readRequestId(response: Response): string | undefined {
  return response.headers.get("x-request-id") ?? response.headers.get("x-correlation-id") ?? undefined
}

function requestIdFromPayload(payload: unknown): string | undefined {
  return firstString(recordValue(payload), ["id", "request_id", "requestId"])
}

function providerPayloadStatus(payload: unknown): string {
  return cleanString(recordValue(payload).status).toLowerCase()
}

function redact(message: string): string {
  return message
    .replace(/(api[_-]?key=)[^&\s]+/gi, "$1[redacted]")
    .replace(/(x-api-key[=:]\s*)[^\s,;]+/gi, "$1[redacted]")
    .replace(/(x-api-key"\s*:\s*")[^"]+/gi, "$1[redacted]")
    .replace(/(bearer\s+)[^\s,;]+/gi, "$1[redacted]")
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,Idempotency-Key",
    },
  })
}

function requireMethod(request: Request, method: string): Response | undefined {
  if (request.method === method) return undefined
  return methodNotAllowed([method])
}

function methodNotAllowed(methods: string[]): Response {
  return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", `Method not allowed. Use ${methods.join(", ")}.`, false) }, 405)
}

function defaultFetch(): SearchLeadsFetch | undefined {
  return typeof fetch === "function" ? fetch.bind(globalThis) : undefined
}
