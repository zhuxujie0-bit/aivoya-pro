import { randomUUID } from "node:crypto"
import type { RequestActor } from "../request-actor"
import type {
  CompanyRecord,
  CompanyTradeDetail,
  ContactRecord,
  LeadClaimState,
  LeadEvidence,
  LeadOwnershipScope,
  LeadPageQuery,
  LeadPageResult,
  LeadPoolSummary,
  LeadRecord,
  LeadStage,
  LeadStageHistory,
  LeadVerificationChannels,
  MyLeadRelation,
  ProviderUsageEntry,
  SearchJobRecord,
  SearchLeadResult,
  SearchLeadsRepository,
  SearchLeadsRepositoryFactory,
  SearchSource,
  UserLeadRelationType,
  VerificationResult,
  VerificationStatus,
} from "./contracts"
import {
  LeadAlreadyClaimedError,
  LeadNotFoundError,
  LeadNotListedError,
  MANUAL_CUSTOMER_LICENSE,
  ManualCustomerConflictError,
} from "./contracts"
import { cloneCompanyTradeDetail } from "./trade-detail"
import { scoreLeadCandidate } from "./enrichment"
import {
  companyDedupKey,
  contactDedupKey,
  currentIsoFallback,
  expandLead,
  isoNow,
  leadDedupKey,
  manualCompanyDedupKey,
  manualCompanyIdentityMatches,
  manualContactDedupKey,
  manualContactIdentityMatches,
  manualContactUpdateFields,
  manualLeadDedupKey,
  nonEmptyManualFields,
  normalizeDomain,
  normalizeManualCompany,
  normalizeManualContact,
  oneManualIdentityCandidate,
  rankContacts,
  stableHash,
  uniqueStrings,
  withoutEmpty,
} from "./shared"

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


/** Admins see the full tenant pool; everyone else is scoped to own + assigned leads. */
export function leadScopeForActor(actor: RequestActor): LeadOwnershipScope | null {
  return actor.role === "admin" ? null : { userId: actor.userId }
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


function leadSourceCategory(sourceIds: readonly string[]): LeadPageResult["leads"][number]["sourceCategory"] {
  if (sourceIds.some((id) => id.startsWith("overseas-"))) return "海外线索"
  if (sourceIds.some((id) => id.startsWith("desktop:"))) return "桌面端导入"
  if (sourceIds.some((id) => id.startsWith("source-manual-"))) return "手动添加"
  return "搜索"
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


