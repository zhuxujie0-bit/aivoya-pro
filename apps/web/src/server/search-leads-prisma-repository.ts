import { prisma } from "./db"
import type { Prisma } from "@prisma/client"
import {
  companyDedupKey,
  contactDedupKey,
  leadDedupKey,
  stableHash,
  uniqueStrings,
  withoutEmpty,
  type CompanyRecord,
  type LeadEvidence,
  type LeadRecord,
  type ContactRecord,
  type SearchLeadsRepository,
} from "./search-leads-api"

const TENANT_ID = "default"

function jsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}

function optionalJsonValue(value: unknown): Prisma.InputJsonValue | undefined {
  return value === undefined || value === null ? undefined : jsonValue(value)
}

function iso(date: Date | null | undefined): string {
  return date ? date.toISOString() : new Date().toISOString()
}

function parseDate(value: string | undefined): Date {
  return value ? new Date(value) : new Date()
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

type CompanyRow = {
  id: string; tenantId: string; dedupKey: string; name: string; normalizedName: string
  importYetiSlug: string | null; domain: string | null; website: string | null; phone: string | null
  address: string | null; country: string | null; state: string | null; city: string | null
  category: string | null; rating: number | null; reviewCount: number | null
  sourceIds: unknown; createdAt: Date; updatedAt: Date
}

type ContactRow = {
  id: string; tenantId: string; dedupKey: string; companyId: string; fullName: string
  title: string | null; email: string | null; phone: string | null; linkedinUrl: string | null
  verificationStatus: string; sourceIds: unknown; createdAt: Date; updatedAt: Date
}

type LeadRow = {
  id: string; tenantId: string; dedupKey: string; companyId: string; contactId: string | null
  stage: string; sourceIds: unknown; evidenceIds: unknown; scores: unknown
  verificationStatus: string; createdAt: Date; updatedAt: Date
}

function toCompanyRecord(row: CompanyRow): CompanyRecord {
  return {
    id: row.id,
    name: row.name,
    normalizedName: row.normalizedName,
    ...(row.importYetiSlug ? { importYetiSlug: row.importYetiSlug } : {}),
    ...(row.domain ? { domain: row.domain } : {}),
    ...(row.website ? { website: row.website } : {}),
    ...(row.phone ? { phone: row.phone } : {}),
    ...(row.address ? { address: row.address } : {}),
    ...(row.country ? { country: row.country } : {}),
    ...(row.state ? { state: row.state } : {}),
    ...(row.city ? { city: row.city } : {}),
    ...(row.category ? { category: row.category } : {}),
    ...(row.rating !== null ? { rating: row.rating } : {}),
    ...(row.reviewCount !== null ? { reviewCount: row.reviewCount } : {}),
    sourceIds: strings(row.sourceIds),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

function toContactRecord(row: ContactRow): ContactRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    fullName: row.fullName,
    ...(row.title ? { title: row.title } : {}),
    ...(row.email ? { email: row.email } : {}),
    ...(row.phone ? { phone: row.phone } : {}),
    ...(row.linkedinUrl ? { linkedinUrl: row.linkedinUrl } : {}),
    verificationStatus: row.verificationStatus as ContactRecord["verificationStatus"],
    sourceIds: strings(row.sourceIds),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

function toLeadRecord(row: LeadRow): LeadRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    ...(row.contactId ? { contactId: row.contactId } : {}),
    stage: row.stage as LeadRecord["stage"],
    sourceIds: strings(row.sourceIds),
    evidenceIds: strings(row.evidenceIds),
    scores: row.scores as LeadRecord["scores"],
    verificationStatus: row.verificationStatus as LeadRecord["verificationStatus"],
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

function emptyCompany(id: string): CompanyRecord {
  return {
    id,
    name: "Unknown company",
    normalizedName: "unknown company",
    sourceIds: [],
    createdAt: iso(null),
    updatedAt: iso(null),
  }
}

/**
 * Prisma-backed SearchLeadsRepository. Drop-in replacement for the in-memory
 * repository so Task 3 leads survive restarts and can feed Task 4 audiences.
 * Dedup logic reuses the exact same key functions as the in-memory version.
 */
export function createPrismaSearchLeadsRepository(): SearchLeadsRepository {
  async function expandWith(lead: LeadRow): Promise<LeadRecord & { company: CompanyRecord; contact?: ContactRecord; evidence: LeadEvidence[] }> {
    const companyRow = await prisma.company.findFirst({ where: { tenantId: TENANT_ID, id: lead.companyId } })
    const contactRow = lead.contactId
      ? await prisma.contact.findFirst({ where: { tenantId: TENANT_ID, id: lead.contactId } })
      : null
    const evidenceIds = strings(lead.evidenceIds)
    const evidenceRows = evidenceIds.length
      ? await prisma.leadEvidence.findMany({ where: { tenantId: TENANT_ID, id: { in: evidenceIds } } })
      : []
    const byId = new Map(evidenceRows.map((row) => [row.id, row]))
    const record = toLeadRecord(lead)
    return {
      ...record,
      company: companyRow ? toCompanyRecord(companyRow) : emptyCompany(lead.companyId),
      ...(contactRow ? { contact: toContactRecord(contactRow) } : {}),
      evidence: evidenceIds
        .map((id) => byId.get(id))
        .filter((row): row is NonNullable<typeof row> => Boolean(row))
        .map((row) => ({
          id: row.id,
          ...(row.leadId ? { leadId: row.leadId } : {}),
          companyId: row.companyId,
          ...(row.contactId ? { contactId: row.contactId } : {}),
          providerId: row.providerId,
          sourceId: row.sourceId,
          claim: row.claim,
          capturedAt: iso(row.capturedAt),
          ...(row.observedAt ? { observedAt: iso(row.observedAt) } : {}),
          confidence: row.confidence,
          license: row.license,
        })),
    }
  }

  return {
    async getJob(id) {
      const row = await prisma.searchJob.findFirst({ where: { tenantId: TENANT_ID, id } })
      if (!row) return null
      return {
        id: row.id,
        query: row.queryJson as never,
        status: row.status as "completed" | "failed",
        cacheState: row.cacheState as "miss" | "search_cache_hit" | "idempotency_hit",
        resultCount: row.resultCount,
        sourceIds: strings(row.sourceIds),
        ...(row.error ? { error: row.error as never } : {}),
        createdAt: iso(row.createdAt),
        ...(row.completedAt ? { completedAt: iso(row.completedAt) } : {}),
      }
    },
    async saveJob(job, results) {
      await prisma.searchJob.upsert({
        where: { id: job.id },
        create: {
          id: job.id,
          tenantId: TENANT_ID,
          queryJson: jsonValue(job.query),
          status: job.status,
          cacheState: job.cacheState,
          resultCount: job.resultCount,
          sourceIds: jsonValue(job.sourceIds),
          resultsJson: jsonValue(results),
          error: optionalJsonValue(job.error),
          createdAt: parseDate(job.createdAt),
          completedAt: job.completedAt ? parseDate(job.completedAt) : null,
        },
        update: {
          status: job.status,
          cacheState: job.cacheState,
          resultCount: job.resultCount,
          sourceIds: jsonValue(job.sourceIds),
          resultsJson: jsonValue(results),
          error: optionalJsonValue(job.error),
          completedAt: job.completedAt ? parseDate(job.completedAt) : null,
        },
      })
    },
    async getResults(jobId) {
      const row = await prisma.searchJob.findFirst({ where: { tenantId: TENANT_ID, id: jobId } })
      return row ? (row.resultsJson as never) ?? [] : []
    },
    async getJobIdByIdempotencyKey(key) {
      const row = await prisma.searchJobKey.findUnique({
        where: { tenantId_kind_key: { tenantId: TENANT_ID, kind: "idempotency", key } },
      })
      return row?.jobId ?? null
    },
    async saveIdempotencyKey(key, jobId) {
      await prisma.searchJobKey.upsert({
        where: { tenantId_kind_key: { tenantId: TENANT_ID, kind: "idempotency", key } },
        create: { tenantId: TENANT_ID, kind: "idempotency", key, jobId },
        update: { jobId },
      })
    },
    async getJobIdByCacheKey(key) {
      const row = await prisma.searchJobKey.findUnique({
        where: { tenantId_kind_key: { tenantId: TENANT_ID, kind: "cache", key } },
      })
      return row?.jobId ?? null
    },
    async saveCacheKey(key, jobId) {
      await prisma.searchJobKey.upsert({
        where: { tenantId_kind_key: { tenantId: TENANT_ID, kind: "cache", key } },
        create: { tenantId: TENANT_ID, kind: "cache", key, jobId },
        update: { jobId },
      })
    },
    async appendSource(source) {
      await prisma.searchSource.upsert({
        where: { id: source.id },
        create: {
          id: source.id,
          tenantId: TENANT_ID,
          providerId: source.providerId,
          operation: source.operation,
          mode: source.mode,
          status: source.status,
          capturedAt: parseDate(source.capturedAt),
          requestId: source.requestId ?? null,
          license: source.license,
          error: optionalJsonValue(source.error),
        },
        update: {
          status: source.status,
          error: optionalJsonValue(source.error),
        },
      })
    },
    async getSource(id) {
      const row = await prisma.searchSource.findFirst({ where: { tenantId: TENANT_ID, id } })
      if (!row) return null
      return {
        id: row.id,
        providerId: row.providerId,
        operation: row.operation,
        mode: row.mode as never,
        status: row.status as "completed" | "failed",
        capturedAt: iso(row.capturedAt),
        ...(row.requestId ? { requestId: row.requestId } : {}),
        license: row.license,
        ...(row.error ? { error: row.error as never } : {}),
      }
    },
    async upsertCompany(input) {
      const key = companyDedupKey(input)
      const existing = await prisma.company.findUnique({
        where: { tenantId_dedupKey: { tenantId: TENANT_ID, dedupKey: key } },
      })
      if (existing) {
        const patch = withoutEmpty(input as Record<string, unknown>)
        const row = await prisma.company.update({
          where: { id: existing.id },
          data: {
            ...(patch as Record<string, unknown>),
            sourceIds: jsonValue(uniqueStrings([...strings(existing.sourceIds), ...input.sourceIds])),
          } as never,
        })
        return { company: toCompanyRecord(row), duplicate: true }
      }
      const row = await prisma.company.create({
        data: {
          id: `company-${stableHash(key)}`,
          tenantId: TENANT_ID,
          dedupKey: key,
          name: input.name,
          normalizedName: input.normalizedName,
          importYetiSlug: input.importYetiSlug ?? null,
          domain: input.domain ?? null,
          website: input.website ?? null,
          phone: input.phone ?? null,
          address: input.address ?? null,
          country: input.country ?? null,
          state: input.state ?? null,
          city: input.city ?? null,
          category: input.category ?? null,
          rating: input.rating ?? null,
          reviewCount: input.reviewCount ?? null,
          sourceIds: jsonValue(input.sourceIds),
        },
      })
      return { company: toCompanyRecord(row), duplicate: false }
    },
    async upsertContact(input) {
      const key = contactDedupKey(input)
      const existing = await prisma.contact.findUnique({
        where: { tenantId_dedupKey: { tenantId: TENANT_ID, dedupKey: key } },
      })
      if (existing) {
        const patch = withoutEmpty(input as Record<string, unknown>)
        const row = await prisma.contact.update({
          where: { id: existing.id },
          data: {
            ...(patch as Record<string, unknown>),
            sourceIds: jsonValue(uniqueStrings([...strings(existing.sourceIds), ...input.sourceIds])),
          } as never,
        })
        return { contact: toContactRecord(row), duplicate: true }
      }
      const row = await prisma.contact.create({
        data: {
          id: `contact-${stableHash(key)}`,
          tenantId: TENANT_ID,
          dedupKey: key,
          companyId: input.companyId,
          fullName: input.fullName,
          title: input.title ?? null,
          email: input.email ?? null,
          phone: input.phone ?? null,
          linkedinUrl: input.linkedinUrl ?? null,
          verificationStatus: input.verificationStatus,
          sourceIds: jsonValue(input.sourceIds),
        },
      })
      return { contact: toContactRecord(row), duplicate: false }
    },
    async upsertLead(input) {
      const key = leadDedupKey(input)
      const existing = await prisma.lead.findUnique({
        where: { tenantId_dedupKey: { tenantId: TENANT_ID, dedupKey: key } },
      })
      if (existing) {
        const row = await prisma.lead.update({
          where: { id: existing.id },
          data: {
            stage: input.stage,
            scores: jsonValue(input.scores),
            verificationStatus: input.verificationStatus,
            sourceIds: jsonValue(uniqueStrings([...strings(existing.sourceIds), ...input.sourceIds])),
            evidenceIds: jsonValue(uniqueStrings([...strings(existing.evidenceIds), ...input.evidenceIds])),
          },
        })
        return { lead: toLeadRecord(row), duplicate: true }
      }
      const row = await prisma.lead.create({
        data: {
          id: `lead-${stableHash(key)}`,
          tenantId: TENANT_ID,
          dedupKey: key,
          companyId: input.companyId,
          contactId: input.contactId ?? null,
          stage: input.stage,
          sourceIds: jsonValue(input.sourceIds),
          evidenceIds: jsonValue(input.evidenceIds),
          scores: jsonValue(input.scores),
          verificationStatus: input.verificationStatus,
        },
      })
      return { lead: toLeadRecord(row), duplicate: false }
    },
    async getLead(id) {
      const row = await prisma.lead.findFirst({ where: { tenantId: TENANT_ID, id } })
      return row ? expandWith(row) : null
    },
    async listLeads() {
      const rows = await prisma.lead.findMany({ where: { tenantId: TENANT_ID }, orderBy: { createdAt: "desc" } })
      return Promise.all(rows.map((row) => expandWith(row)))
    },
    async appendEvidence(item) {
      await prisma.leadEvidence.upsert({
        where: { id: item.id },
        create: {
          id: item.id,
          tenantId: TENANT_ID,
          leadId: item.leadId ?? null,
          companyId: item.companyId,
          contactId: item.contactId ?? null,
          providerId: item.providerId,
          sourceId: item.sourceId,
          claim: item.claim,
          capturedAt: parseDate(item.capturedAt),
          observedAt: item.observedAt ? parseDate(item.observedAt) : null,
          confidence: item.confidence,
          license: item.license,
        },
        update: {
          leadId: item.leadId ?? null,
          claim: item.claim,
          confidence: item.confidence,
        },
      })
    },
    async appendUsage(entry) {
      await prisma.providerUsage.create({
        data: {
          id: entry.id,
          tenantId: TENANT_ID,
          providerId: entry.providerId,
          operation: entry.operation,
          credits: entry.credits,
          totalCallCount: entry.totalCallCount,
          cachedCallCount: entry.cachedCallCount,
          newCallCount: entry.newCallCount,
          status: entry.status,
          requestId: entry.requestId ?? null,
          searchJobId: entry.searchJobId ?? null,
          recordedAt: parseDate(entry.recordedAt),
        },
      })
    },
    async listUsage() {
      const rows = await prisma.providerUsage.findMany({
        where: { tenantId: TENANT_ID },
        orderBy: { recordedAt: "asc" },
      })
      return rows.map((row) => ({
        id: row.id,
        providerId: row.providerId,
        operation: row.operation,
        credits: row.credits,
        totalCallCount: row.totalCallCount,
        cachedCallCount: row.cachedCallCount,
        newCallCount: row.newCallCount,
        status: row.status as "completed" | "failed" | "cached",
        ...(row.requestId ? { requestId: row.requestId } : {}),
        ...(row.searchJobId ? { searchJobId: row.searchJobId } : {}),
        recordedAt: iso(row.recordedAt),
      }))
    },
    async appendVerification(result) {
      await prisma.verificationResult.create({
        data: {
          id: result.id,
          tenantId: TENANT_ID,
          leadId: result.leadId,
          providerId: result.providerId,
          channel: result.channel,
          status: result.status,
          sourceId: result.sourceId,
          capturedAt: parseDate(result.capturedAt),
        },
      })
    },
    async appendStageHistory(entry) {
      await prisma.leadStageHistory.create({
        data: {
          id: entry.id,
          tenantId: TENANT_ID,
          leadId: entry.leadId,
          fromStage: entry.fromStage,
          toStage: entry.toStage,
          reason: entry.reason,
          changedAt: parseDate(entry.changedAt),
        },
      })
    },
    async listStageHistory(leadId) {
      const rows = await prisma.leadStageHistory.findMany({
        where: { tenantId: TENANT_ID, leadId },
        orderBy: { changedAt: "asc" },
      })
      return rows.map((row) => ({
        id: row.id,
        leadId: row.leadId,
        fromStage: row.fromStage as never,
        toStage: row.toStage as never,
        reason: row.reason,
        changedAt: iso(row.changedAt),
      }))
    },
    async updateLeadStage(leadId, stage, now) {
      const existing = await prisma.lead.findFirst({ where: { tenantId: TENANT_ID, id: leadId } })
      if (!existing) return null
      const row = await prisma.lead.update({
        where: { id: existing.id },
        data: { stage },
      })
      return toLeadRecord({ ...row, updatedAt: parseDate(now) })
    },
  }
}
