import type { ProviderErrorCategory } from "../../lib/buyer-intelligence/contracts"
import type { IcpBuyerRole } from "../../lib/search-leads/icp-vocabulary"
import type { ImportYetiCompanyProfileRepository } from "../importyeti-company-profile-repository"
import type { MarketSearchStrategyRepository } from "../market-search-strategy-prisma-repository"
import type { RequestActor } from "../request-actor"
import type { LeadBuyerReport } from "../../lib/search-leads/buyer-report"
import type { CompanyTradeDetail as ImportYetiCompanyTradeDetail } from "../importyeti-company-profile"

export type {
  CompanyTradeDetail as ImportYetiCompanyTradeDetail,
  CompleteImportYetiCompanyProfile,
  ImportYetiHsCodeNode,
  ImportYetiProfileRow,
} from "../importyeti-company-profile"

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

export const SEARCH_CACHE_VERSION = "task3-provider-chain-v4-enriched"
export const MANUAL_CUSTOMER_LICENSE = "User provided business contact; tenant is responsible for source permission."
export const SOCIAL_ENRICHMENT_RETRY_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000
export const IMPORTYETI_DISCOVERY_RESULT_CAP = 3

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

export type CompanyCandidate = Omit<CompanyRecord, "id" | "createdAt" | "updatedAt" | "sourceIds">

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


