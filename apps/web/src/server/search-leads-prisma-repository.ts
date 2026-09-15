import { randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"

import { createPrismaClient, databaseUrlFromEnvironment } from "./db"
import { ownershipPrismaWhere, ownershipSql } from "./lead-ownership"
import {
  LeadAlreadyClaimedError,
  LeadNotFoundError,
  LeadNotListedError,
  ManualCustomerConflictError,
  ManualCustomerIdentityAmbiguityError,
  rankContacts,
  scoreLeadCandidate,
  withoutEmpty,
} from "./search-leads-api"
import type {
  CompanyRecord,
  CompanyTradeDetail,
  CompanySocialLinks,
  ContactRecord,
  LeadEvidence,
  LeadPageQuery,
  LeadPageResult,
  LeadPoolSummary,
  LeadRecord,
  LeadScores,
  LeadStage,
  LeadStageHistory,
  ProviderUsageEntry,
  SaveManualCustomerInput,
  SaveManualCustomerResult,
  SearchJobRecord,
  SearchLeadResult,
  SearchLeadsRepository,
  SearchLeadsRepositoryFactory,
  SearchSource,
  TradeSupplier,
  VerificationResult,
  VerificationStatus,
  UserLeadRelationType,
  MyLeadRelation,
  LeadClaimState,
} from "./search-leads-api"

export type { SearchLeadsRepositoryFactory } from "./search-leads-api"

type LeadRow = Awaited<ReturnType<PrismaClient["lead"]["findFirst"]>>

export function createPrismaSearchLeadsRepositoryFactory(
  client: PrismaClient = createPrismaClient(databaseUrlFromEnvironment()),
): SearchLeadsRepositoryFactory {
  const repositories = new Map<string, SearchLeadsRepository>()
  return {
    forTenant(tenantId) {
      const existing = repositories.get(tenantId)
      if (existing) return existing
      const repository = createTenantRepository(client, tenantId)
      repositories.set(tenantId, repository)
      return repository
    },
  }
}

function createTenantRepository(client: PrismaClient, tenantId: string): SearchLeadsRepository {
  return {
    async getJob(id) {
      const row = oneCompatibleStorageRow(await client.searchJob.findMany({
        where: { tenantId, id: { in: compatibleStorageIds(tenantId, id) } },
      }))
      return row ? toSearchJobRecord(row, tenantId) : null
    },

    async saveJob(job, results) {
      const data = searchJobData(tenantId, job, results)
      const existing = oneCompatibleStorageRow(await client.searchJob.findMany({
        where: { tenantId, id: { in: compatibleStorageIds(tenantId, job.id) } },
      }))
      if (existing) await client.searchJob.updateMany({ where: { tenantId, id: existing.id }, data: { ...data, id: existing.id } })
      else await client.searchJob.create({ data })
    },

    async getResults(jobId) {
      const row = oneCompatibleStorageRow(await client.searchJob.findMany({
        where: { tenantId, id: { in: compatibleStorageIds(tenantId, jobId) } },
        select: { id: true, resultsJson: true },
      }))
      return row ? parseSearchResults(row.resultsJson) : []
    },

    async getJobIdByIdempotencyKey(key) {
      return getJobIdByKey(client, tenantId, "idempotency", key)
    },

    async saveIdempotencyKey(key, jobId) {
      await saveJobKey(client, tenantId, "idempotency", key, jobId)
    },

    async getJobIdByCacheKey(key) {
      return getJobIdByKey(client, tenantId, "cache", key)
    },

    async saveCacheKey(key, jobId) {
      await saveJobKey(client, tenantId, "cache", key, jobId)
    },

    async appendSource(source) {
      const data = sourceData(tenantId, source)
      const existing = oneCompatibleStorageRow(await client.searchSource.findMany({
        where: { tenantId, id: { in: compatibleStorageIds(tenantId, source.id) } },
      }))
      if (existing) await client.searchSource.updateMany({ where: { tenantId, id: existing.id }, data: { ...data, id: existing.id } })
      else await client.searchSource.create({ data })
    },

    async getSource(id) {
      const row = oneCompatibleStorageRow(await client.searchSource.findMany({
        where: { tenantId, id: { in: compatibleStorageIds(tenantId, id) } },
      }))
      return row ? toSearchSource(row, tenantId) : null
    },

    async upsertCompany(input) {
      const dedupKey = companyDedupKey(input)
      const existing = await client.company.findUnique({ where: { tenantId_dedupKey: { tenantId, dedupKey } } })
      if (existing) {
        await client.company.updateMany({
          where: { tenantId, id: existing.id },
          data: {
            ...mergedCompanyData(existing, input),
            sourceIds: json(uniqueStrings([...stringArray(existing.sourceIds), ...input.sourceIds])),
          },
        })
        const updated = await client.company.findFirstOrThrow({ where: { tenantId, id: existing.id } })
        return { company: toCompanyRecord(updated), duplicate: true }
      }
      const row = await client.company.create({
        data: { id: `company-${randomUUID()}`, tenantId, dedupKey, ...companyData(input) },
      })
      return { company: toCompanyRecord(row), duplicate: false }
    },

    async getCompanyByDomain(domain) {
      const row = await client.company.findFirst({ where: { tenantId, domain: normalizeDomain(domain) } })
      return row ? toCompanyRecord(row) : null
    },

    async updateCompanyProfile(id, patch) {
      return client.$transaction(async transaction => {
        // Contact and trade lookups can complete together. Merge against the locked row,
        // not a snapshot taken before the other provider saved its fields.
        await transaction.$queryRaw`SELECT "id" FROM "Company" WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`
        const existing = await transaction.company.findFirst({ where: { tenantId, id } })
        if (!existing) return null
        const record = toCompanyRecord(existing)
        const input = { ...record, ...withoutEmpty(patch), name: record.name, normalizedName: record.normalizedName }
        await transaction.company.updateMany({ where: { tenantId, id }, data: {
          ...mergedCompanyData(existing, input),
          // Explicit enrichment can replace a stale discovery blurb; rediscovery remains fill-only.
          ...(patch.description?.trim() ? { description: patch.description } : {}),
          sourceIds: json(uniqueStrings([...record.sourceIds, ...(patch.sourceIds ?? [])])),
        } })
        return toCompanyRecord(await transaction.company.findFirstOrThrow({ where: { tenantId, id } }))
      })
    },

    async findLeadByImportIdentity(input) {
      let row: LeadRow | null = null
      if (input.email) {
        const contact = await client.contact.findFirst({
          where: { tenantId, email: input.email.toLowerCase() },
          select: { id: true },
        })
        if (contact) row = await client.lead.findFirst({ where: { tenantId, contactId: contact.id } })
      }
      if (!row && input.domain) {
        const company = await client.company.findFirst({
          where: { tenantId, domain: normalizeDomain(input.domain) },
          select: { id: true },
        })
        if (company) row = await client.lead.findFirst({ where: { tenantId, companyId: company.id } })
      }
      return row ? expandLead(client, tenantId, row) : null
    },

    async updateCompanyTradeSnapshot(importYetiSlug, tradeStats, capturedAt) {
      const rows = await client.company.findMany({ where: { tenantId, importYetiSlug } })
      for (const row of rows) {
        await client.company.updateMany({
          where: { tenantId, id: row.id },
          data: {
            tradeStats: json({ ...tradeStatsFromRow(row.tradeStats), ...tradeStats }),
            tradeCapturedAt: new Date(capturedAt),
          },
        })
      }
      return rows.length
    },

    async getCompanyTradeDetail(importYetiSlug) {
      const row = await client.companyTradeDetailSnapshot.findFirst({
        where: {
          tenantId,
          importYetiSlug: importYetiSlug.toLowerCase(),
        },
        orderBy: { capturedAt: "desc" },
      })
      return row ? toCompanyTradeDetail(row) : null
    },

    async saveCompanyTradeDetail(detail, usageEntry) {
      await client.$transaction(async (tx) => {
        const company = await tx.company.findFirst({
          where: { tenantId, importYetiSlug: detail.slug },
          select: { id: true, tradeStats: true },
        })
        if (!company) throw new Error("Cannot persist trade detail without a tenant company")

        const snapshotData = companyTradeDetailData(tenantId, company.id, detail)
        await tx.companyTradeDetailSnapshot.upsert({
          where: { tenantId_importYetiSlug: { tenantId, importYetiSlug: detail.slug } },
          create: snapshotData,
          update: snapshotData,
        })
        await tx.company.updateMany({
          where: { tenantId, id: company.id },
          data: {
            tradeStats: detail.totalShipments === undefined
              ? company.tradeStats ?? Prisma.JsonNull
              : json({ ...tradeStatsFromRow(company.tradeStats), shipments: detail.totalShipments }),
            tradeCapturedAt: new Date(detail.capturedAt),
          },
        })
        if (usageEntry) {
          const data = usageData(tenantId, usageEntry)
          await tx.providerUsage.upsert({
            where: { id: data.id },
            update: data,
            create: data,
          })
        }
      })
    },

    async upsertContact(input) {
      const dedupKey = contactDedupKey(input)
      const existing = await client.contact.findUnique({ where: { tenantId_dedupKey: { tenantId, dedupKey } } })
      if (existing) {
        await client.contact.updateMany({
          where: { tenantId, id: existing.id },
          data: {
            ...contactData(input),
            sourceIds: json(uniqueStrings([...stringArray(existing.sourceIds), ...input.sourceIds])),
          },
        })
        const updated = await client.contact.findFirstOrThrow({ where: { tenantId, id: existing.id } })
        return { contact: toContactRecord(updated), duplicate: true }
      }
      const row = await client.contact.create({
        data: { id: `contact-${randomUUID()}`, tenantId, dedupKey, ...contactData(input) },
      })
      return { contact: toContactRecord(row), duplicate: false }
    },

    async upsertLead(input) {
      const dedupKey = leadDedupKey(input)
      const existing = await client.lead.findUnique({ where: { tenantId_dedupKey: { tenantId, dedupKey } } })
      if (existing) {
        await client.lead.updateMany({
          where: { tenantId, id: existing.id },
          data: {
            ...leadData(input),
            createdByUserId: existing.createdByUserId,
            // Ownership only backfills a NULL, never overwrites: desktop sync re-upserts every 30s,
            // and a manual reassignment must not be flipped back to the original importer.
            ...(existing.ownerMemberId == null && input.ownerMemberId
              ? { ownerMemberId: input.ownerMemberId }
              : {}),
            sourceIds: json(uniqueStrings([...stringArray(existing.sourceIds), ...input.sourceIds])),
            evidenceIds: json(uniqueStrings([...stringArray(existing.evidenceIds), ...input.evidenceIds])),
          },
        })
        const updated = await client.lead.findFirstOrThrow({ where: { tenantId, id: existing.id } })
        return { lead: toLeadRecord(updated), duplicate: true }
      }
      const row = await client.lead.create({
        data: {
          id: `lead-${randomUUID()}`,
          tenantId,
          dedupKey,
          ...leadData(input),
          ownerMemberId: input.ownerMemberId ?? null,
        },
      })
      return { lead: toLeadRecord(row), duplicate: false }
    },

    async upsertLeadWithRelation(input, relation) {
      return client.$transaction(async (transaction) => {
        const result = await upsertLeadRow(transaction, tenantId, input)
        await activateRelationRow(transaction, tenantId, result.lead.id, relation.userId, relation.relationType, relation.now)
        return result
      })
    },

    async activateLeadRelation(leadId, userId, relationType, now) {
      const lead = await client.lead.findFirst({ where: { tenantId, id: leadId }, select: { id: true } })
      if (!lead) return null
      const row = await activateRelationRow(client, tenantId, leadId, userId, relationType, now)
      return toMyLeadRelation(row)
    },

    async getLead(id, userId) {
      const row = await client.lead.findFirst({ where: { tenantId, id } })
      if (!row) return null
      const [lead, contacts, relationState] = await Promise.all([
        expandLead(client, tenantId, row),
        client.contact.findMany({ where: { tenantId, companyId: row.companyId } }),
        userId ? readLeadRelationState(client, tenantId, id, userId) : Promise.resolve(null),
      ])
      return {
        ...lead,
        contacts: rankContacts(contacts.map(toContactRecord)).slice(0, 3),
        ...(relationState ? relationState : {}),
      }
    },

    async getLeadsForVerification(ids, scope) {
      if (ids.length === 0) return []
      const scopeWhere = await ownershipPrismaWhere(client, tenantId, scope)
      const rows = await client.lead.findMany({ where: { tenantId, id: { in: [...ids] }, ...scopeWhere } })
      return expandLeadsBatch(client, tenantId, rows)
    },

    async listLeads(scope) {
      // Keep the payload bounded, but do NOT let one large import hide every pre-existing lead. Read
      // only identity/provenance for the full pool, then return a balanced window: half overseas,
      // half original sources (filling spare capacity from either side). This preserves the fast
      // 1,500-row response while source filters still expose the user's original records.
      const take = 1500
      const scopeWhere = await ownershipPrismaWhere(client, tenantId, scope)
      const identities = await client.lead.findMany({
        where: { tenantId, ...scopeWhere },
        orderBy: { updatedAt: "desc" },
        select: { id: true, sourceIds: true },
      })
      const overseas = identities.filter((row) => stringArray(row.sourceIds).some((id) => id.startsWith("overseas-")))
      const original = identities.filter((row) => !stringArray(row.sourceIds).some((id) => id.startsWith("overseas-")))
      // Reserve 1,000 slots for original/search leads so a 1,000-result customer search remains
      // fully visible under 来源=搜索; use the remaining bounded window for overseas imports.
      const originalQuota = Math.min(take, Math.max(Math.ceil(take * 2 / 3), Math.min(1000, take)))
      const overseasQuota = take - originalQuota
      const selected = [...original.slice(0, originalQuota), ...overseas.slice(0, overseasQuota)]
      if (selected.length < take) {
        const selectedIds = new Set(selected.map((row) => row.id))
        selected.push(...identities.filter((row) => !selectedIds.has(row.id)).slice(0, take - selected.length))
      }
      const rows = selected.length > 0
        ? await client.lead.findMany({
            where: { tenantId, id: { in: selected.map((row) => row.id) } },
            orderBy: { updatedAt: "desc" },
          })
        : []
      return expandLeadsBatch(client, tenantId, rows)
    },

    async listLeadPage(input, userId) {
      const where = leadPageWhere(tenantId, input, userId)
      const priority = Prisma.sql`COALESCE(l."currentPriorityScore", NULLIF(l.scores->>'priority','')::double precision, 0)`
      const order = input.sort === "company"
        ? input.dir === "asc"
          ? Prisma.sql`c.name ASC, l."updatedAt" DESC, l.id ASC`
          : Prisma.sql`c.name DESC, l."updatedAt" DESC, l.id ASC`
        : input.sort === "recent"
          ? input.dir === "asc"
            ? Prisma.sql`l."updatedAt" ASC, l.id ASC`
            : Prisma.sql`l."updatedAt" DESC, l.id ASC`
        : input.dir === "asc"
          ? Prisma.sql`${priority} ASC, l."updatedAt" DESC, l.id ASC`
          : Prisma.sql`${priority} DESC, l."updatedAt" DESC, l.id ASC`
      const offset = (input.page - 1) * input.pageSize
      const [countRows, idRows, countryRows] = await client.$transaction([
        client.$queryRaw<Array<{ total: bigint | number }>>(Prisma.sql`
          SELECT COUNT(*) AS total
          FROM "Lead" l
          JOIN "Company" c ON c.id=l."companyId" AND c."tenantId"=l."tenantId"
          LEFT JOIN "Contact" ct ON ct.id=l."contactId" AND ct."tenantId"=l."tenantId"
          WHERE ${where}`),
        client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT l.id
          FROM "Lead" l
          JOIN "Company" c ON c.id=l."companyId" AND c."tenantId"=l."tenantId"
          LEFT JOIN "Contact" ct ON ct.id=l."contactId" AND ct."tenantId"=l."tenantId"
          WHERE ${where}
          ORDER BY ${order}
          LIMIT ${input.pageSize} OFFSET ${offset}`),
        client.$queryRaw<Array<{ country: string }>>(Prisma.sql`
          SELECT DISTINCT c.country
          FROM "Company" c
          WHERE c."tenantId"=${tenantId} AND COALESCE(BTRIM(c.country),'')<>''
          ORDER BY c.country ASC`),
      ])
      const total = safeCount(countRows[0]?.total)
      const totalPages = Math.max(1, Math.ceil(total / input.pageSize))
      const page = Math.min(input.page, totalPages)
      // Clamp an out-of-range request to the last page. Re-run IDs only when needed.
      const finalIdRows = page === input.page
        ? idRows
        : await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
            SELECT l.id
            FROM "Lead" l
            JOIN "Company" c ON c.id=l."companyId" AND c."tenantId"=l."tenantId"
            LEFT JOIN "Contact" ct ON ct.id=l."contactId" AND ct."tenantId"=l."tenantId"
            WHERE ${where}
            ORDER BY ${order}
            LIMIT ${input.pageSize} OFFSET ${(page - 1) * input.pageSize}`)
      const rows = finalIdRows.length
        ? await client.lead.findMany({ where: { tenantId, id: { in: finalIdRows.map((row) => row.id) } } })
        : []
      const expanded = await expandLeadsBatch(client, tenantId, rows)
      const relationRows = finalIdRows.length
        ? await client.userLeadRelation.findMany({
            where: { tenantId, leadId: { in: finalIdRows.map((row) => row.id) }, status: "ACTIVE" },
            orderBy: { updatedAt: "desc" },
          })
        : []
      const byId = new Map(expanded.map((lead) => [lead.id, lead]))
      const leads = finalIdRows.flatMap(({ id }) => {
        const lead = byId.get(id)
        if (!lead) return []
        const mine = relationRows.filter((relation) => relation.leadId === id && relation.userId === userId).map(toMyLeadRelation)
        const claimedByOther = relationRows.some((relation) => relation.leadId === id && relation.userId !== userId && relation.relationType === "CLAIMED")
        return [{
          ...lead,
          sourceCategory: persistedLeadSourceCategory(lead.sourceIds),
          myRelations: mine,
          claimState: (mine.length > 0 ? "ALREADY_IN_MY_LEADS" : claimedByOther ? "CLAIMED_BY_OTHER" : "AVAILABLE") as LeadClaimState,
        }]
      })
      const start = (page - 1) * input.pageSize
      return {
        leads,
        page: {
          page, pageSize: input.pageSize, total, totalPages,
          startItem: total ? start + 1 : 0,
          endItem: Math.min(start + leads.length, total),
        },
        facets: { countries: countryRows.map((row) => row.country) },
      }
    },

    async getLeadPoolSummary(scope) {
      // Aggregate in PostgreSQL: pagination must not stream every Lead JSON row to Node just to render
      // ten headline numbers on every page/filter change.
      const ownership = await ownershipSql(client, tenantId, scope, "l")
      const ownershipAnd = ownership ? Prisma.sql`AND ${ownership}` : Prisma.empty
      // Company count must match the visible pool: a scoped user sees only companies behind
      // their own/assigned leads, not the whole tenant. Reuse the same ownership predicate.
      const companyCount = Prisma.sql`COUNT(DISTINCT l."companyId")`
      const rows = await client.$queryRaw<Array<{
        leadCount: bigint | number
        companyCount: bigint | number
        pendingCount: bigint | number
        highRiskCount: bigint | number
        fullyVerifiedCount: bigint | number
        verifiedLeadCount: bigint | number
        averageCredibility: number | string | null
        averagePriority: number | string | null
        highPriorityCount: bigint | number
      }>>(Prisma.sql`
        SELECT
          COUNT(*) AS "leadCount",
          ${companyCount} AS "companyCount",
          COUNT(*) FILTER (WHERE l."verificationStatus" <> 'verified' AND l."verificationStatus" <> 'undeliverable') AS "pendingCount",
          COUNT(*) FILTER (WHERE l."verificationStatus"='undeliverable' OR l.stage='disqualified') AS "highRiskCount",
          COUNT(*) FILTER (WHERE
            EXISTS (SELECT 1 FROM "VerificationResult" v WHERE v."tenantId"=l."tenantId" AND v."leadId"=l.id AND v.channel='email' AND v.status='verified') AND
            EXISTS (SELECT 1 FROM "VerificationResult" v WHERE v."tenantId"=l."tenantId" AND v."leadId"=l.id AND v.channel='phone' AND v.status='verified') AND
            EXISTS (SELECT 1 FROM "VerificationResult" v WHERE v."tenantId"=l."tenantId" AND v."leadId"=l.id AND v.channel='reverse_evidence' AND v.status='verified')
          ) AS "fullyVerifiedCount",
          COUNT(*) FILTER (WHERE l."verificationStatus"='verified') AS "verifiedLeadCount",
          AVG(COALESCE(l."currentCredibilityScore", NULLIF(l.scores->>'credibility','')::double precision, 0)) AS "averageCredibility",
          AVG(COALESCE(l."currentPriorityScore", NULLIF(l.scores->>'priority','')::double precision, 0)) AS "averagePriority",
          COUNT(*) FILTER (WHERE COALESCE(l."currentPriorityScore", NULLIF(l.scores->>'priority','')::double precision, 0) >= 80) AS "highPriorityCount"
        FROM "Lead" l
        LEFT JOIN "Contact" ct ON ct.id=l."contactId" AND ct."tenantId"=l."tenantId"
        WHERE l."tenantId"=${tenantId} ${ownershipAnd}`)
      const row = rows[0]
      const leadCount = safeCount(row?.leadCount)
      const fullyVerifiedCount = safeCount(row?.fullyVerifiedCount)
      const verifiedLeadCount = safeCount(row?.verifiedLeadCount)
      return {
        leadCount,
        companyCount: safeCount(row?.companyCount),
        pendingCount: safeCount(row?.pendingCount),
        highRiskCount: safeCount(row?.highRiskCount),
        fullyVerifiedCount,
        fullyVerifiedRate: leadCount ? fullyVerifiedCount * 100 / leadCount : 0,
        verificationPassRate: leadCount ? verifiedLeadCount * 100 / leadCount : 0,
        averageCredibility: Number(row?.averageCredibility ?? 0),
        averagePriority: Number(row?.averagePriority ?? 0),
        highPriorityCount: safeCount(row?.highPriorityCount),
      } satisfies LeadPoolSummary
    },

    async appendEvidence(evidence) {
      const data = evidenceData(tenantId, evidence)
      const existing = oneCompatibleStorageRow(await client.leadEvidence.findMany({
        where: { tenantId, id: { in: compatibleStorageIds(tenantId, evidence.id) } },
      }))
      if (existing) await client.leadEvidence.updateMany({ where: { tenantId, id: existing.id }, data: { ...data, id: existing.id } })
      else await client.leadEvidence.create({ data })
    },

    async appendUsage(entry) {
      const data = usageData(tenantId, entry)
      const id = storageId(tenantId, entry.id)
      const existing = await client.providerUsage.findFirst({ where: { tenantId, id } })
      if (existing) await client.providerUsage.updateMany({ where: { tenantId, id }, data })
      else await client.providerUsage.create({ data })
    },

    async listUsage() {
      const rows = await client.providerUsage.findMany({ where: { tenantId }, orderBy: { recordedAt: "asc" } })
      return rows.map((row) => toUsageEntry(row, tenantId))
    },

    async appendVerification(result) {
      const data = verificationData(tenantId, result)
      const id = storageId(tenantId, result.id)
      const existing = await client.verificationResult.findFirst({ where: { tenantId, id } })
      if (existing) await client.verificationResult.updateMany({ where: { tenantId, id }, data })
      else await client.verificationResult.create({ data })

      const lead = await client.lead.findFirst({ where: { tenantId, id: result.leadId } })
      if (!lead) return
      if (result.channel === "email") {
        await client.lead.updateMany({ where: { tenantId, id: lead.id }, data: { verificationStatus: result.status } })
        if (lead.contactId) await client.contact.updateMany({
          where: { tenantId, id: lead.contactId },
          data: {
            verificationStatus: result.status,
            verificationSource: result.providerId,
            verificationCheckedAt: new Date(result.capturedAt),
            ...(result.status === "verified" ? { emailVerifiedAt: new Date(result.capturedAt) } : {}),
          },
        })
      } else if (result.channel === "phone") {
        await client.company.updateMany({
          where: { tenantId, id: lead.companyId },
          data: { verificationStatus: result.status, verificationSource: result.providerId, verificationCheckedAt: new Date(result.capturedAt) },
        })
      }
    },

    async appendStageHistory(entry) {
      const data = stageHistoryData(tenantId, entry)
      const id = storageId(tenantId, entry.id)
      const existing = await client.leadStageHistory.findFirst({ where: { tenantId, id } })
      if (existing) await client.leadStageHistory.updateMany({ where: { tenantId, id }, data })
      else await client.leadStageHistory.create({ data })
    },

    async listStageHistory(leadId) {
      const rows = await client.leadStageHistory.findMany({
        where: { tenantId, leadId },
        orderBy: { changedAt: "asc" },
      })
      return rows.map((row) => toStageHistory(row, tenantId))
    },

    async updateLeadStage(leadId, stage, now) {
      const updated = await client.lead.updateMany({
        where: { tenantId, id: leadId },
        data: { stage, updatedAt: new Date(now) },
      })
      if (updated.count !== 1) return null
      const row = await client.lead.findFirstOrThrow({ where: { tenantId, id: leadId } })
      return toLeadRecord(row)
    },

    async updateLeadContactEmail(leadId, email, now) {
      const lead = await client.lead.findFirst({ where: { tenantId, id: leadId } })
      if (!lead?.contactId) return null
      const contactId = lead.contactId
      const at = new Date(now)
      // 换了地址就等于没验过：清掉验证来源与时间，否则界面会继续显示旧地址的「已验证」。
      await client.contact.updateMany({
        where: { tenantId, id: contactId },
        data: {
          email,
          verificationStatus: "unknown",
          verificationSource: null,
          verificationCheckedAt: null,
          emailVerifiedAt: null,
          updatedAt: at,
        },
      })
      await client.lead.updateMany({ where: { tenantId, id: leadId }, data: { verificationStatus: "unknown", updatedAt: at } })
      const [contactRow, leadRow] = await Promise.all([
        client.contact.findFirst({ where: { tenantId, id: contactId } }),
        client.lead.findFirstOrThrow({ where: { tenantId, id: leadId } }),
      ])
      return { lead: toLeadRecord(leadRow), contact: toContactRecord(contactRow) }
    },

    async saveManualCustomer(input) {
      if (input.actor.tenantId !== tenantId) {
        throw new Error("Manual customer actor tenant does not match the repository tenant")
      }
      return retryManualCustomerUniqueConflict(
        client,
        async (transaction) => {
          const result = await saveManualCustomerTransaction(transaction, tenantId, input)
          await activateRelationRow(transaction, tenantId, result.lead.id, input.actor.userId, "IMPORTED", input.createdAt)
          return result
        },
      )
    },

    async claimLead(leadId, userId, now) {
      try {
        return await client.$transaction(async (transaction) => {
          const locked = await transaction.$queryRaw<Array<{ id: string; squareStatus: string }>>(Prisma.sql`
            SELECT id, "squareStatus"::text AS "squareStatus"
            FROM "Lead"
            WHERE "tenantId"=${tenantId} AND id=${leadId}
            FOR UPDATE`)
          const lead = locked[0]
          if (!lead) throw new LeadNotFoundError()
          if (lead.squareStatus !== "LISTED") throw new LeadNotListedError()
          const mine = await transaction.userLeadRelation.findMany({ where: { tenantId, leadId, userId, status: "ACTIVE" } })
          if (mine.length > 0) return { outcome: "ALREADY_IN_MY_LEADS" as const, relation: null, claimState: "ALREADY_IN_MY_LEADS" as const }
          const claimed = await transaction.userLeadRelation.findFirst({ where: { tenantId, leadId, relationType: "CLAIMED", status: "ACTIVE" } })
          if (claimed && claimed.userId !== userId) throw new LeadAlreadyClaimedError()
          const previous = await transaction.userLeadRelation.findUnique({
            where: { tenantId_userId_leadId_relationType: { tenantId, userId, leadId, relationType: "CLAIMED" } },
          })
          const relation = await activateRelationRow(transaction, tenantId, leadId, userId, "CLAIMED", now)
          return {
            outcome: previous ? "REACTIVATED" as const : "CLAIMED" as const,
            relation: toMyLeadRelation(relation),
            claimState: "ALREADY_IN_MY_LEADS" as const,
          }
        })
      } catch (error) {
        if (isPrismaUniqueConflict(error)) throw new LeadAlreadyClaimedError()
        throw error
      }
    },

    async releaseLead(leadId, userId, now) {
      return client.$transaction(async (transaction) => {
        const locked = await transaction.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id FROM "Lead" WHERE "tenantId"=${tenantId} AND id=${leadId} FOR UPDATE`)
        if (!locked[0]) throw new LeadNotFoundError()
        const active = await transaction.userLeadRelation.findMany({ where: { tenantId, leadId, userId, status: "ACTIVE" } })
        if (active.length > 0) {
          await transaction.userLeadRelation.updateMany({
            where: { tenantId, leadId, userId, status: "ACTIVE" },
            data: { status: "RELEASED", releasedAt: new Date(now), version: { increment: 1 }, updatedAt: new Date(now) },
          })
        }
        await transaction.lead.updateMany({ where: { tenantId, id: leadId }, data: { squareStatus: "LISTED", updatedAt: new Date(now) } })
        return active.length > 0
          ? { outcome: "RELEASED" as const, releasedRelationTypes: [...new Set(active.map((relation) => relation.relationType as UserLeadRelationType))], releasedAt: now }
          : { outcome: "ALREADY_RELEASED" as const, releasedRelationTypes: [] }
      })
    },

    async listCompanyContacts(companyId) {
      const rows = await client.contact.findMany({ where: { tenantId, companyId } })
      return rankContacts(rows.map(toContactRecord))
    },

    async setLeadPrimaryContact(leadId, contactId, now) {
      await client.lead.updateMany({ where: { tenantId, id: leadId }, data: { contactId, updatedAt: new Date(now) } })
    },
  }
}

type LeadWriteClient = PrismaClient | Prisma.TransactionClient

async function upsertLeadRow(
  client: LeadWriteClient,
  tenantId: string,
  input: Omit<LeadRecord, "id" | "createdAt" | "updatedAt">,
): Promise<{ lead: LeadRecord; duplicate: boolean }> {
  const dedupKey = leadDedupKey(input)
  const existing = await client.lead.findUnique({ where: { tenantId_dedupKey: { tenantId, dedupKey } } })
  if (existing) {
    await client.lead.updateMany({
      where: { tenantId, id: existing.id },
      data: {
        ...leadData(input),
        createdByUserId: existing.createdByUserId,
        squareStatus: "LISTED",
        ...(existing.ownerMemberId == null && input.ownerMemberId ? { ownerMemberId: input.ownerMemberId } : {}),
        sourceIds: json(uniqueStrings([...stringArray(existing.sourceIds), ...input.sourceIds])),
        evidenceIds: json(uniqueStrings([...stringArray(existing.evidenceIds), ...input.evidenceIds])),
      },
    })
    const updated = await client.lead.findFirstOrThrow({ where: { tenantId, id: existing.id } })
    return { lead: toLeadRecord(updated), duplicate: true }
  }
  const row = await client.lead.create({
    data: {
      id: `lead-${randomUUID()}`,
      tenantId,
      dedupKey,
      ...leadData(input),
      squareStatus: "LISTED",
      ownerMemberId: input.ownerMemberId ?? null,
    },
  })
  return { lead: toLeadRecord(row), duplicate: false }
}

async function activateRelationRow(
  client: LeadWriteClient,
  tenantId: string,
  leadId: string,
  userId: string,
  relationType: UserLeadRelationType,
  now: string,
) {
  const at = new Date(now)
  return client.userLeadRelation.upsert({
    where: { tenantId_userId_leadId_relationType: { tenantId, userId, leadId, relationType } },
    create: {
      tenantId,
      userId,
      leadId,
      relationType,
      status: "ACTIVE",
      claimedAt: relationType === "CLAIMED" ? at : null,
      releasedAt: null,
      updatedAt: at,
    },
    update: {
      status: "ACTIVE",
      claimedAt: relationType === "CLAIMED" ? at : null,
      releasedAt: null,
      version: { increment: 1 },
      updatedAt: at,
    },
  })
}

async function readLeadRelationState(client: PrismaClient, tenantId: string, leadId: string, userId: string): Promise<{
  myRelations: MyLeadRelation[]
  claimState: LeadClaimState
}> {
  const active = await client.userLeadRelation.findMany({ where: { tenantId, leadId, status: "ACTIVE" }, orderBy: { updatedAt: "desc" } })
  const mine = active.filter((relation) => relation.userId === userId).map(toMyLeadRelation)
  const claimedByOther = active.some((relation) => relation.userId !== userId && relation.relationType === "CLAIMED")
  return {
    myRelations: mine,
    claimState: mine.length > 0 ? "ALREADY_IN_MY_LEADS" : claimedByOther ? "CLAIMED_BY_OTHER" : "AVAILABLE",
  }
}

function toMyLeadRelation(row: {
  relationType: string
  status: string
  claimedAt: Date | null
  releasedAt: Date | null
  updatedAt: Date
  version: number
}): MyLeadRelation {
  return {
    relationType: row.relationType as UserLeadRelationType,
    status: row.status as MyLeadRelation["status"],
    claimedAt: row.claimedAt?.toISOString(),
    releasedAt: row.releasedAt?.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  }
}

const MANUAL_CUSTOMER_LICENSE = "User provided business contact; tenant is responsible for source permission."

async function retryManualCustomerUniqueConflict(
  client: PrismaClient,
  operation: (transaction: Prisma.TransactionClient) => Promise<SaveManualCustomerResult>,
): Promise<SaveManualCustomerResult> {
  try {
    return await client.$transaction(operation)
  } catch (error) {
    if (!isPrismaUniqueConflict(error)) throw error
    return client.$transaction(operation)
  }
}

function isPrismaUniqueConflict(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002")
}

async function saveManualCustomerTransaction(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  input: SaveManualCustomerInput,
): Promise<SaveManualCustomerResult> {
  const source = {
    ...input.source,
    providerId: "manual",
    operation: "manual_customer_entry",
    mode: "manual" as const,
    status: "completed" as const,
    license: MANUAL_CUSTOMER_LICENSE,
  }
  await transaction.searchSource.create({ data: sourceData(tenantId, source) })

  const companyInput = normalizedManualCompany(input)
  const companyCandidates = (await transaction.company.findMany({
    where: {
      tenantId,
      OR: [
        { normalizedName: companyInput.normalizedName },
        ...(companyInput.domain ? [
          { domain: companyInput.domain },
          { dedupKey: `domain:${companyInput.domain}` },
        ] : []),
      ],
    },
  }))
    .filter((candidate) => manualCompanyIdentityMatches(candidate, companyInput))
  const existingCompany = oneManualIdentityCandidate(companyCandidates)
  const resolvedCompanyInput = {
    ...companyInput,
    domain: companyInput.domain ?? existingCompany?.domain ?? undefined,
    country: companyInput.country ?? existingCompany?.country ?? undefined,
  }
  const companyKey = manualCompanyDedupKey(resolvedCompanyInput)
  const companyRow = existingCompany
    ? await (async () => {
        const mutation = await transaction.company.updateMany({
          where: { tenantId, id: existingCompany.id },
          data: {
            ...nonEmptyManualData(companyInput),
            dedupKey: companyKey,
            sourceIds: json(uniqueStrings([...stringArray(existingCompany.sourceIds), input.source.id])),
            updatedAt: new Date(input.createdAt),
          },
        })
        assertOneTenantMutation(mutation.count)
        return transaction.company.findFirstOrThrow({ where: { tenantId, id: existingCompany.id } })
      })()
    : await transaction.company.create({
        data: {
          id: `company-${randomUUID()}`,
          tenantId,
          dedupKey: companyKey,
          ...companyInput,
          sourceIds: json([input.source.id]),
          createdAt: new Date(input.createdAt),
          updatedAt: new Date(input.createdAt),
        },
      })
  const company = toCompanyRecord(companyRow)

  const contactInput = normalizedManualContact(input, company.id)
  const contactCandidates = (await transaction.contact.findMany({
    where: {
      tenantId,
      OR: [
        { companyId: contactInput.companyId },
        ...(contactInput.email ? [
          { email: contactInput.email },
          { dedupKey: `email:${contactInput.email}` },
        ] : []),
      ],
    },
  }))
    .filter((candidate) => manualContactIdentityMatches(candidate, contactInput))
  const existingContact = oneManualIdentityCandidate(contactCandidates)
  if (existingContact && contactInput.email && existingContact.companyId !== company.id) {
    throw new ManualCustomerConflictError()
  }
  const resolvedContactInput = {
    ...contactInput,
    email: contactInput.email ?? existingContact?.email ?? undefined,
    phone: contactInput.phone ?? existingContact?.phone ?? undefined,
  }
  const contactKey = manualContactDedupKey(resolvedContactInput)
  const contactRow = existingContact
    ? await (async () => {
        const mutation = await transaction.contact.updateMany({
          where: { tenantId, id: existingContact.id },
          data: {
            ...manualContactUpdateData(contactInput),
            dedupKey: contactKey,
            verificationStatus: existingContact.verificationStatus,
            sourceIds: json(uniqueStrings([...stringArray(existingContact.sourceIds), input.source.id])),
            updatedAt: new Date(input.createdAt),
          },
        })
        assertOneTenantMutation(mutation.count)
        return transaction.contact.findFirstOrThrow({ where: { tenantId, id: existingContact.id } })
      })()
    : await transaction.contact.create({
        data: {
          id: `contact-${randomUUID()}`,
          tenantId,
          dedupKey: contactKey,
          ...contactInput,
          verificationStatus: "unknown",
          sourceIds: json([input.source.id]),
          createdAt: new Date(input.createdAt),
          updatedAt: new Date(input.createdAt),
        },
      })
  const contact = toContactRecord(contactRow)

  const leadKey = `company-contact:${company.id}:${contact.id}`
  const existingLead = oneManualIdentityCandidate(await transaction.lead.findMany({
    where: { tenantId, companyId: company.id, contactId: contact.id },
  }))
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
  await transaction.leadEvidence.create({ data: evidenceData(tenantId, manualEvidence) })

  const leadRow = existingLead
    ? await (async () => {
        const mutation = await transaction.lead.updateMany({
          where: { tenantId, id: existingLead.id },
          data: {
            dedupKey: leadKey,
            sourceIds: json(uniqueStrings([...stringArray(existingLead.sourceIds), input.source.id])),
            evidenceIds: json(uniqueStrings([...stringArray(existingLead.evidenceIds), manualEvidence.id])),
            updatedAt: new Date(input.createdAt),
          },
        })
        assertOneTenantMutation(mutation.count)
        return transaction.lead.findFirstOrThrow({ where: { tenantId, id: existingLead.id } })
      })()
    : await transaction.lead.create({
        data: {
          id: leadId,
          tenantId,
          dedupKey: leadKey,
          companyId: company.id,
          contactId: contact.id,
          stage: "new",
          sourceIds: json([input.source.id]),
          evidenceIds: json([manualEvidence.id]),
          scores: json(scoreLeadCandidate({ company, contact, evidence: [manualEvidence] })),
          verificationStatus: "unknown",
          createdByUserId: input.actor.userId,
          createdAt: new Date(input.createdAt),
          updatedAt: new Date(input.createdAt),
        },
      })
  const lead = toLeadRecord(leadRow)
  const evidenceRows = await transaction.leadEvidence.findMany({
    where: {
      tenantId,
      id: { in: lead.evidenceIds.flatMap((id) => compatibleStorageIds(tenantId, id)) },
    },
  })

  return {
    duplicate: Boolean(existingLead),
    lead: {
      ...lead,
      company,
      contact,
      evidence: lead.evidenceIds.flatMap((id) => {
        const row = oneCompatibleStorageRow(evidenceRows.filter((item) => externalId(tenantId, item.id) === id))
        return row ? [toLeadEvidence(row, tenantId)] : []
      }),
    },
  }
}

async function getJobIdByKey(client: PrismaClient, tenantId: string, kind: "idempotency" | "cache", key: string): Promise<string | null> {
  const row = await client.searchJobKey.findUnique({ where: { tenantId_kind_key: { tenantId, kind, key } } })
  return row?.jobId ?? null
}

async function saveJobKey(client: PrismaClient, tenantId: string, kind: "idempotency" | "cache", key: string, jobId: string): Promise<void> {
  await client.searchJobKey.upsert({
    where: { tenantId_kind_key: { tenantId, kind, key } },
    create: { tenantId, kind, key, jobId },
    update: { jobId },
  })
}

async function expandLead(client: PrismaClient, tenantId: string, row: NonNullable<LeadRow>) {
  const [company, contact, evidenceRows, verificationRows] = await Promise.all([
    client.company.findFirst({ where: { tenantId, id: row.companyId } }),
    row.contactId ? client.contact.findFirst({ where: { tenantId, id: row.contactId } }) : Promise.resolve(null),
    client.leadEvidence.findMany({
      where: { tenantId, id: { in: stringArray(row.evidenceIds).flatMap((id) => compatibleStorageIds(tenantId, id)) } },
    }),
    client.verificationResult.findMany({ where: { tenantId, leadId: row.id }, orderBy: { capturedAt: "asc" } }),
  ])
  return {
    ...toLeadRecord(row),
    company: company ? toCompanyRecord(company) : emptyCompany(row.companyId),
    ...(contact ? { contact: toContactRecord(contact) } : {}),
    verification: latestVerificationChannels(verificationRows),
    evidence: stringArray(row.evidenceIds).flatMap((id) => {
      const evidence = oneCompatibleStorageRow(evidenceRows.filter((item) => externalId(tenantId, item.id) === id))
      return evidence ? [toLeadEvidence(evidence, tenantId)] : []
    }),
  }
}

/** Batch-expand many leads with 3 bulk queries total (companies/contacts/evidence by id), instead
 * of expandLead's 3 queries per lead — avoids the N+1 that made the lead pool load slow/unreliable. */
async function expandLeadsBatch(client: PrismaClient, tenantId: string, rows: NonNullable<LeadRow>[]) {
  if (rows.length === 0) return []
  const companyIds = [...new Set(rows.map((r) => r.companyId).filter((id): id is string => Boolean(id)))]
  const contactIds = [...new Set(rows.map((r) => r.contactId).filter((id): id is string => Boolean(id)))]
  const ownerMemberIds = [...new Set(rows.map((r) => r.ownerMemberId).filter((id): id is string => Boolean(id)))]
  const evidenceStorageIds = [...new Set(rows.flatMap((r) => stringArray(r.evidenceIds).flatMap((id) => compatibleStorageIds(tenantId, id))))]
  const [companies, contacts, owners, evidenceRows, verificationRows] = await Promise.all([
    companyIds.length ? client.company.findMany({ where: { tenantId, id: { in: companyIds } } }) : Promise.resolve([]),
    contactIds.length ? client.contact.findMany({ where: { tenantId, id: { in: contactIds } } }) : Promise.resolve([]),
    ownerMemberIds.length
      ? client.workspaceMember.findMany({ where: { tenantId, id: { in: ownerMemberIds } }, select: { id: true, displayName: true, email: true } })
      : Promise.resolve([]),
    evidenceStorageIds.length ? client.leadEvidence.findMany({ where: { tenantId, id: { in: evidenceStorageIds } } }) : Promise.resolve([]),
    client.verificationResult.findMany({ where: { tenantId, leadId: { in: rows.map((row) => row.id) } }, orderBy: { capturedAt: "asc" } }),
  ])
  const companyById = new Map(companies.map((c) => [c.id, c]))
  const contactById = new Map(contacts.map((c) => [c.id, c]))
  const ownerNameById = new Map(owners.map((m) => [m.id, m.displayName || m.email]))
  const evidenceByExternalId = new Map(evidenceRows.map((item) => [externalId(tenantId, item.id), item]))
  return rows.map((row) => {
    const company = companyById.get(row.companyId)
    const contact = row.contactId ? contactById.get(row.contactId) : null
    const ownerName = row.ownerMemberId ? ownerNameById.get(row.ownerMemberId) : undefined
    return {
      ...toLeadRecord(row),
      ...(ownerName ? { ownerName } : {}),
      company: company ? toCompanyRecord(company) : emptyCompany(row.companyId),
      ...(contact ? { contact: toContactRecord(contact) } : {}),
      verification: latestVerificationChannels(verificationRows.filter((item) => item.leadId === row.id)),
      evidence: stringArray(row.evidenceIds).flatMap((id) => {
        const evidence = evidenceByExternalId.get(id)
        return evidence ? [toLeadEvidence(evidence, tenantId)] : []
      }),
    }
  })
}

function searchJobData(tenantId: string, job: SearchJobRecord, results: SearchLeadResult[]) {
  return {
    id: storageId(tenantId, job.id),
    tenantId,
    queryJson: json(job.query),
    status: job.status,
    cacheState: job.cacheState,
    resultCount: job.resultCount,
    sourceIds: json(job.sourceIds),
    resultsJson: json(results),
    error: job.error ? json(job.error) : Prisma.JsonNull,
    createdAt: new Date(job.createdAt),
    completedAt: job.completedAt ? new Date(job.completedAt) : null,
  }
}

function sourceData(tenantId: string, source: SearchSource) {
  return {
    id: storageId(tenantId, source.id),
    tenantId,
    providerId: source.providerId,
    operation: source.operation,
    mode: source.mode,
    status: source.status,
    capturedAt: new Date(source.capturedAt),
    requestId: source.requestId ?? null,
    license: source.license,
    error: source.error ? json(source.error) : Prisma.JsonNull,
  }
}

function normalizedManualCompany(input: SaveManualCustomerInput) {
  const company = input.customer.company
  const name = cleanManualString(company.name)
  const website = cleanManualString(company.website) || undefined
  return {
    name,
    normalizedName: normalizeName(name),
    domain: website ? normalizeDomain(website) : undefined,
    website,
    category: cleanManualString(company.category) || undefined,
    country: cleanManualString(company.country) || undefined,
    state: cleanManualString(company.state) || undefined,
    city: cleanManualString(company.city) || undefined,
    address: cleanManualString(company.address) || undefined,
    phone: cleanManualString(company.phone) || undefined,
  }
}

function normalizedManualContact(input: SaveManualCustomerInput, companyId: string) {
  const contact = input.customer.contact
  return {
    companyId,
    fullName: cleanManualString(contact.fullName),
    title: cleanManualString(contact.title) || undefined,
    email: cleanManualString(contact.email).toLowerCase() || undefined,
    phone: cleanManualString(contact.phone) || undefined,
    linkedinUrl: cleanManualString(contact.linkedinUrl) || undefined,
  }
}

function manualContactUpdateData(input: ReturnType<typeof normalizedManualContact>) {
  return nonEmptyManualData({
    fullName: input.fullName,
    title: input.title,
    email: input.email,
    phone: input.phone,
    linkedinUrl: input.linkedinUrl,
  })
}

function manualCompanyDedupKey(input: ReturnType<typeof normalizedManualCompany>): string {
  return input.domain
    ? `domain:${input.domain}`
    : `name-country:${normalizeName(input.name)}:${normalizeName(input.country ?? "")}`
}

function manualContactDedupKey(input: ReturnType<typeof normalizedManualContact>): string {
  return input.email
    ? `email:${input.email}`
    : `company-name-phone:${input.companyId}:${normalizeName(input.fullName)}:${normalizePhone(input.phone ?? "")}`
}

function manualCompanyIdentityMatches(
  candidate: { domain: string | null; name: string; country: string | null },
  input: ReturnType<typeof normalizedManualCompany>,
): boolean {
  const domainMatches = Boolean(input.domain && candidate.domain?.toLowerCase() === input.domain.toLowerCase())
  const candidateCountry = normalizeName(candidate.country ?? "")
  const inputCountry = normalizeName(input.country ?? "")
  const fallbackMatches = normalizeName(candidate.name) === normalizeName(input.name)
    && (!candidateCountry || !inputCountry || candidateCountry === inputCountry)
  return domainMatches || fallbackMatches
}

function manualContactIdentityMatches(
  candidate: { companyId: string; fullName: string; email: string | null; phone: string | null },
  input: ReturnType<typeof normalizedManualContact>,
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

function assertOneTenantMutation(count: number): void {
  if (count !== 1) throw new Error("Tenant-scoped manual customer mutation failed")
}

function cleanManualString(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : ""
}

function normalizePhone(value: string): string {
  return value.replace(/\D/g, "")
}

function nonEmptyManualData<T extends Record<string, unknown>>(input: T): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (typeof value === "string") return value.length > 0
    return value !== undefined && value !== null
  })) as Partial<T>
}

function companyData(input: Omit<CompanyRecord, "id" | "createdAt" | "updatedAt">) {
  return {
    name: input.name,
    normalizedName: input.normalizedName,
    importYetiSlug: input.importYetiSlug ?? null,
    tradeStats: input.tradeStats ? json(input.tradeStats) : Prisma.JsonNull,
    tradeCapturedAt: input.tradeCapturedAt ? new Date(input.tradeCapturedAt) : null,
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
    socialLinks: input.socialLinks ? json(input.socialLinks) : Prisma.JsonNull,
    socialEnrichmentStatus: input.socialEnrichmentStatus ?? null,
    socialEnrichmentCheckedAt: input.socialEnrichmentCheckedAt ? new Date(input.socialEnrichmentCheckedAt) : null,
    socialEnrichmentRetryAt: input.socialEnrichmentRetryAt ? new Date(input.socialEnrichmentRetryAt) : null,
    description: input.description ?? null,
    employees: input.employees ?? null,
    revenue: input.revenue ?? null,
    industry: input.industry ?? null,
    foundedYear: input.foundedYear ?? null,
    sourceIds: json(input.sourceIds),
  }
}

function companyTradeDetailData(tenantId: string, companyId: string, detail: CompanyTradeDetail) {
  return {
    id: storageId(tenantId, `trade-detail:${detail.slug}`),
    tenantId,
    companyId,
    importYetiSlug: detail.slug,
    capturedAt: new Date(detail.capturedAt),
    firstShipmentDate: detail.firstShipmentDate ?? null,
    lastShipmentDate: detail.lastShipmentDate ?? null,
    activeYears: detail.activeYears ?? null,
    monthsSinceLastShipment: detail.monthsSinceLastShipment ?? null,
    trend: detail.trend ?? null,
    monthlyTeuRecent: detail.monthlyTeuRecent ?? null,
    monthlyTeuPrior: detail.monthlyTeuPrior ?? null,
    totalShipments: detail.totalShipments ?? null,
    chinaShipmentSharePct: detail.chinaShipmentSharePct ?? null,
    suppliers: detail.suppliers ? json(detail.suppliers) : Prisma.JsonNull,
    newSupplierSignal: detail.newSupplierSignal ?? false,
  }
}

// A later re-discovery of the same company can carry fewer fields than what is
// already stored; keep existing values instead of overwriting them with null.
function mergedCompanyData(
  existing: NonNullable<Awaited<ReturnType<PrismaClient["company"]["findUnique"]>>>,
  input: Omit<CompanyRecord, "id" | "createdAt" | "updatedAt">,
) {
  const next = companyData(input)
  return {
    ...next,
    importYetiSlug: next.importYetiSlug ?? existing.importYetiSlug,
    tradeStats: input.tradeStats
      ? json(input.tradeStats)
      : existing.tradeStats != null ? json(existing.tradeStats) : Prisma.JsonNull,
    tradeCapturedAt: next.tradeCapturedAt ?? existing.tradeCapturedAt,
    domain: next.domain ?? existing.domain,
    website: next.website ?? existing.website,
    phone: next.phone ?? existing.phone,
    address: next.address ?? existing.address,
    country: next.country ?? existing.country,
    state: next.state ?? existing.state,
    city: next.city ?? existing.city,
    category: next.category ?? existing.category,
    rating: next.rating ?? existing.rating,
    reviewCount: next.reviewCount ?? existing.reviewCount,
    // Fill-only: never clobber an existing description (e.g. website/Prospeo-enriched) with a
    // re-discovery that happens to carry a shorter one; only set it when the row has none.
    description: existing.description ?? next.description,
    employees: next.employees ?? existing.employees,
    revenue: next.revenue ?? existing.revenue,
    industry: next.industry ?? existing.industry,
    foundedYear: next.foundedYear ?? existing.foundedYear,
    socialLinks: input.socialLinks
      ? json({ ...socialLinksFromRow(existing.socialLinks), ...input.socialLinks })
      : existing.socialLinks != null ? json(existing.socialLinks) : Prisma.JsonNull,
    socialEnrichmentStatus: next.socialEnrichmentStatus ?? existing.socialEnrichmentStatus,
    socialEnrichmentCheckedAt: next.socialEnrichmentCheckedAt ?? existing.socialEnrichmentCheckedAt,
    socialEnrichmentRetryAt: next.socialEnrichmentRetryAt ?? existing.socialEnrichmentRetryAt,
  }
}

function contactData(input: Omit<ContactRecord, "id" | "createdAt" | "updatedAt">) {
  return {
    companyId: input.companyId,
    fullName: input.fullName,
    title: input.title ?? null,
    email: input.email ?? null,
    phone: input.phone ?? null,
    linkedinUrl: input.linkedinUrl ?? null,
    verificationStatus: input.verificationStatus,
    enrichedAt: input.enrichedAt ? new Date(input.enrichedAt) : undefined,
    sourceIds: json(input.sourceIds),
  }
}

function leadData(input: Omit<LeadRecord, "id" | "createdAt" | "updatedAt">) {
  return {
    companyId: input.companyId,
    contactId: input.contactId ?? null,
    createdByUserId: input.createdByUserId ?? null,
    stage: input.stage,
    sourceIds: json(input.sourceIds),
    evidenceIds: json(input.evidenceIds),
    scores: json(input.scores),
    verificationStatus: input.verificationStatus,
    squareStatus: input.squareStatus ?? "LISTED",
  }
}

function evidenceData(tenantId: string, evidence: LeadEvidence) {
  return {
    id: storageId(tenantId, evidence.id),
    tenantId,
    leadId: evidence.leadId ?? null,
    companyId: evidence.companyId,
    contactId: evidence.contactId ?? null,
    providerId: evidence.providerId,
    sourceId: evidence.sourceId,
    claim: evidence.claim,
    capturedAt: new Date(evidence.capturedAt),
    observedAt: evidence.observedAt ? new Date(evidence.observedAt) : null,
    confidence: evidence.confidence,
    license: evidence.license,
  }
}

function usageData(tenantId: string, entry: ProviderUsageEntry) {
  return {
    id: storageId(tenantId, entry.id),
    tenantId,
    providerId: entry.providerId,
    operation: entry.operation,
    credits: entry.credits,
    totalCallCount: entry.totalCallCount,
    cachedCallCount: entry.cachedCallCount,
    newCallCount: entry.newCallCount,
    status: entry.status,
    requestId: entry.requestId ?? null,
    searchJobId: entry.searchJobId ?? null,
    recordedAt: new Date(entry.recordedAt),
  }
}

function verificationData(tenantId: string, result: VerificationResult) {
  return {
    id: storageId(tenantId, result.id),
    tenantId,
    leadId: result.leadId,
    providerId: result.providerId,
    channel: result.channel,
    status: result.status,
    sourceId: result.sourceId,
    capturedAt: new Date(result.capturedAt),
  }
}

function stageHistoryData(tenantId: string, entry: LeadStageHistory) {
  return {
    id: storageId(tenantId, entry.id),
    tenantId,
    leadId: entry.leadId,
    fromStage: entry.fromStage,
    toStage: entry.toStage,
    reason: entry.reason,
    changedAt: new Date(entry.changedAt),
  }
}

function toSearchJobRecord(row: Awaited<ReturnType<PrismaClient["searchJob"]["findFirst"]>>, tenantId: string): SearchJobRecord {
  if (!row) throw new Error("Search job row is required")
  return {
    id: externalId(tenantId, row.id),
    query: row.queryJson as unknown as SearchJobRecord["query"],
    status: row.status as SearchJobRecord["status"],
    cacheState: row.cacheState as SearchJobRecord["cacheState"],
    resultCount: row.resultCount,
    sourceIds: stringArray(row.sourceIds),
    error: row.error ? row.error as unknown as SearchJobRecord["error"] : undefined,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString(),
  }
}

function toSearchSource(row: Awaited<ReturnType<PrismaClient["searchSource"]["findFirst"]>>, tenantId: string): SearchSource {
  if (!row) throw new Error("Search source row is required")
  return {
    id: externalId(tenantId, row.id),
    providerId: row.providerId,
    operation: row.operation,
    mode: row.mode as SearchSource["mode"],
    status: row.status as SearchSource["status"],
    capturedAt: row.capturedAt.toISOString(),
    requestId: row.requestId ?? undefined,
    license: row.license,
    error: row.error ? row.error as unknown as SearchSource["error"] : undefined,
  }
}

function toCompanyRecord(row: Awaited<ReturnType<PrismaClient["company"]["findFirst"]>>): CompanyRecord {
  if (!row) throw new Error("Company row is required")
  return {
    id: row.id,
    name: row.name,
    normalizedName: row.normalizedName,
    importYetiSlug: row.importYetiSlug ?? undefined,
    tradeStats: tradeStatsFromRow(row.tradeStats),
    tradeCapturedAt: row.tradeCapturedAt?.toISOString(),
    domain: row.domain ?? undefined,
    website: row.website ?? undefined,
    phone: row.phone ?? undefined,
    address: row.address ?? undefined,
    country: row.country ?? undefined,
    state: row.state ?? undefined,
    city: row.city ?? undefined,
    category: row.category ?? undefined,
    rating: row.rating ?? undefined,
    reviewCount: row.reviewCount ?? undefined,
    socialLinks: row.socialLinks ? socialLinksFromRow(row.socialLinks) : undefined,
    socialEnrichmentStatus: row.socialEnrichmentStatus === "found" || row.socialEnrichmentStatus === "no_match"
      ? row.socialEnrichmentStatus
      : undefined,
    socialEnrichmentCheckedAt: row.socialEnrichmentCheckedAt?.toISOString(),
    socialEnrichmentRetryAt: row.socialEnrichmentRetryAt?.toISOString(),
    description: row.description ?? undefined,
    employees: row.employees ?? undefined,
    revenue: row.revenue ?? undefined,
    industry: row.industry ?? undefined,
    foundedYear: row.foundedYear ?? undefined,
    sourceIds: stringArray(row.sourceIds),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function toCompanyTradeDetail(
  row: Awaited<ReturnType<PrismaClient["companyTradeDetailSnapshot"]["findFirst"]>>,
): CompanyTradeDetail {
  if (!row) throw new Error("Company trade detail row is required")
  const trend = row.trend === "increasing" || row.trend === "declining" || row.trend === "steady"
    ? row.trend
    : undefined
  return {
    slug: row.importYetiSlug,
    capturedAt: row.capturedAt.toISOString(),
    firstShipmentDate: row.firstShipmentDate ?? undefined,
    lastShipmentDate: row.lastShipmentDate ?? undefined,
    activeYears: row.activeYears ?? undefined,
    monthsSinceLastShipment: row.monthsSinceLastShipment ?? undefined,
    trend,
    monthlyTeuRecent: row.monthlyTeuRecent ?? undefined,
    monthlyTeuPrior: row.monthlyTeuPrior ?? undefined,
    totalShipments: row.totalShipments ?? undefined,
    chinaShipmentSharePct: row.chinaShipmentSharePct ?? undefined,
    suppliers: tradeSuppliersFromRow(row.suppliers),
    newSupplierSignal: row.newSupplierSignal,
  }
}

function tradeSuppliersFromRow(value: unknown): TradeSupplier[] | undefined {
  const parsed = typeof value === "string" ? safeJsonParse(value) : value
  if (!Array.isArray(parsed)) return undefined
  const suppliers = parsed.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return []
    const row = item as Record<string, unknown>
    if (typeof row.name !== "string" || !row.name.trim()) return []
    return [{
      name: row.name.trim(),
      ...(typeof row.country === "string" && row.country.trim() ? { country: row.country.trim() } : {}),
      ...(typeof row.shipments12m === "number" ? { shipments12m: row.shipments12m } : {}),
      ...(typeof row.businessLength === "string" && row.businessLength.trim() ? { businessLength: row.businessLength.trim() } : {}),
      ...(typeof row.isNew === "boolean" ? { isNew: row.isNew } : {}),
    } satisfies TradeSupplier]
  })
  return suppliers.length > 0 ? suppliers : undefined
}

function socialLinksFromRow(value: unknown): CompanySocialLinks {
  const parsed = typeof value === "string" ? safeJsonParse(value) : value
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
  const record = parsed as Record<string, unknown>
  const links: CompanySocialLinks = {}
  for (const key of ["linkedin", "facebook", "twitter", "instagram", "youtube", "tiktok"] as const) {
    const link = record[key]
    if (typeof link === "string" && link.trim()) links[key] = link.trim()
  }
  return links
}

function tradeStatsFromRow(value: unknown): CompanyRecord["tradeStats"] {
  const parsed = typeof value === "string" ? safeJsonParse(value) : value
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? parsed as CompanyRecord["tradeStats"]
    : undefined
}

function safeJsonParse(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

function toContactRecord(row: Awaited<ReturnType<PrismaClient["contact"]["findFirst"]>>): ContactRecord {
  if (!row) throw new Error("Contact row is required")
  return {
    id: row.id,
    companyId: row.companyId,
    fullName: row.fullName,
    title: row.title ?? undefined,
    email: row.email ?? undefined,
    phone: row.phone ?? undefined,
    linkedinUrl: row.linkedinUrl ?? undefined,
    verificationStatus: parseVerificationStatus(row.verificationStatus),
    sourceIds: stringArray(row.sourceIds),
    enrichedAt: row.enrichedAt?.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function toLeadRecord(row: NonNullable<LeadRow>): LeadRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    contactId: row.contactId ?? undefined,
    stage: parseLeadStage(row.stage),
    sourceIds: stringArray(row.sourceIds),
    evidenceIds: stringArray(row.evidenceIds),
    scores: parseLeadScores(row.scores),
    verificationStatus: parseVerificationStatus(row.verificationStatus),
    squareStatus: row.squareStatus,
    createdByUserId: row.createdByUserId ?? undefined,
    ownerMemberId: row.ownerMemberId ?? undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function toLeadEvidence(row: Awaited<ReturnType<PrismaClient["leadEvidence"]["findFirst"]>>, tenantId: string): LeadEvidence {
  if (!row) throw new Error("Lead evidence row is required")
  return {
    id: externalId(tenantId, row.id),
    leadId: row.leadId ?? undefined,
    companyId: row.companyId,
    contactId: row.contactId ?? undefined,
    providerId: row.providerId,
    sourceId: row.sourceId,
    claim: row.claim,
    capturedAt: row.capturedAt.toISOString(),
    observedAt: row.observedAt?.toISOString(),
    confidence: row.confidence,
    license: row.license,
  }
}

function toUsageEntry(row: Awaited<ReturnType<PrismaClient["providerUsage"]["findFirst"]>>, tenantId: string): ProviderUsageEntry {
  if (!row) throw new Error("Provider usage row is required")
  return {
    id: externalId(tenantId, row.id),
    providerId: row.providerId,
    operation: row.operation,
    credits: row.credits,
    totalCallCount: row.totalCallCount,
    cachedCallCount: row.cachedCallCount,
    newCallCount: row.newCallCount,
    status: row.status as ProviderUsageEntry["status"],
    requestId: row.requestId ?? undefined,
    searchJobId: row.searchJobId ?? undefined,
    recordedAt: row.recordedAt.toISOString(),
  }
}

function toStageHistory(row: Awaited<ReturnType<PrismaClient["leadStageHistory"]["findFirst"]>>, tenantId: string): LeadStageHistory {
  if (!row) throw new Error("Lead stage history row is required")
  return {
    id: externalId(tenantId, row.id),
    leadId: row.leadId,
    fromStage: parseLeadStage(row.fromStage),
    toStage: parseLeadStage(row.toStage),
    reason: row.reason,
    changedAt: row.changedAt.toISOString(),
  }
}

function parseSearchResults(value: unknown): SearchLeadResult[] {
  return Array.isArray(value) ? value as SearchLeadResult[] : []
}

function parseLeadStage(value: string): LeadStage {
  if (["new", "verified", "qualified", "in_campaign", "disqualified"].includes(value)) return value as LeadStage
  throw new Error(`Invalid lead stage: ${value}`)
}

function latestVerificationChannels(rows: Array<{ channel: string; status: string }>) {
  const latest = new Map(rows.map((row) => [row.channel, parseVerificationStatus(row.status)]))
  return {
    email: latest.get("email") ?? "unknown" as const,
    phone: latest.get("phone") ?? "unknown" as const,
    reverseEvidence: latest.get("reverse_evidence") ?? "unknown" as const,
  }
}

function parseVerificationStatus(value: string): VerificationStatus {
  if (["verified", "risky", "undeliverable", "unknown"].includes(value)) return value as VerificationStatus
  throw new Error(`Invalid verification status: ${value}`)
}

function parseLeadScores(value: unknown): LeadScores {
  const scores = value as Partial<LeadScores>
  return {
    credibility: typeof scores.credibility === "number" ? scores.credibility : 0,
    maturity: typeof scores.maturity === "number" ? scores.maturity : 0,
    priority: typeof scores.priority === "number" ? scores.priority : 0,
    reasons: stringArray(scores.reasons),
  }
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

function safeCount(value: bigint | number | undefined): number {
  const number = typeof value === "bigint" ? Number(value) : Number(value ?? 0)
  return Number.isSafeInteger(number) && number >= 0 ? number : 0
}

function persistedLeadSourceCategory(sourceIds: readonly string[]): LeadPageResult["leads"][number]["sourceCategory"] {
  if (sourceIds.some((id) => id.startsWith("overseas-"))) return "海外线索"
  if (sourceIds.some((id) => id.startsWith("desktop:"))) return "桌面端导入"
  if (sourceIds.some((id) => id.startsWith("source-manual-"))) return "手动添加"
  return "搜索"
}

function leadPageWhere(tenantId: string, input: LeadPageQuery, userId: string): Prisma.Sql {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`l."tenantId"=${tenantId}`,
  ]
  if (input.view === "square") {
    conditions.push(Prisma.sql`l."squareStatus"='LISTED'`)
  } else {
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM "UserLeadRelation" ulr
      WHERE ulr."tenantId"=l."tenantId" AND ulr."leadId"=l.id
        AND ulr."userId"=${userId} AND ulr.status='ACTIVE'
        ${input.relation ? Prisma.sql`AND ulr."relationType"=${input.relation}::"UserLeadRelationType"` : Prisma.empty}
    )`)
  }
  if (input.group) {
    // Only members of the caller's own Customer Group. Joining CustomerGroup on userId makes
    // another user's group id return zero rows rather than leaking their membership.
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM "CustomerGroupMembership" cgm
      JOIN "CustomerGroup" cg ON cg.id=cgm."groupId"
      WHERE cgm."tenantId"=l."tenantId" AND cgm."leadId"=l.id
        AND cgm."groupId"=${input.group} AND cg."userId"=${userId}
    )`)
  }
  if (input.tab === "pending") conditions.push(Prisma.sql`l."verificationStatus" <> 'verified'`)
  if (input.tab === "risk") conditions.push(Prisma.sql`(l."verificationStatus"='undeliverable' OR l.stage='disqualified')`)
  if (input.q) {
    const pattern = `%${input.q}%`
    conditions.push(Prisma.sql`(c.name ILIKE ${pattern} OR COALESCE(ct."fullName",'') ILIKE ${pattern} OR COALESCE(ct.email,'') ILIKE ${pattern})`)
  }
  if (input.countries.length) conditions.push(Prisma.sql`c.country IN (${Prisma.join(input.countries)})`)
  if (input.stages.length) {
    const dbStages = uniqueStrings(input.stages.flatMap((stage) => ({
      "新发现": ["new"], "已验证": ["verified", "qualified"], "已触达": ["in_campaign"],
      "高风险": ["disqualified"],
    }[stage] ?? [])))
    conditions.push(dbStages.length ? Prisma.sql`l.stage IN (${Prisma.join(dbStages)})` : Prisma.sql`FALSE`)
  }
  if (input.sources.length) {
    const predicates = input.sources.map((source) => {
      if (source === "海外线索") return Prisma.sql`EXISTS (SELECT 1 FROM jsonb_array_elements_text(l."sourceIds"::jsonb) src WHERE src LIKE 'overseas-%')`
      if (source === "桌面端导入") return Prisma.sql`EXISTS (SELECT 1 FROM jsonb_array_elements_text(l."sourceIds"::jsonb) src WHERE src LIKE 'desktop:%')`
      if (source === "手动添加") return Prisma.sql`EXISTS (SELECT 1 FROM jsonb_array_elements_text(l."sourceIds"::jsonb) src WHERE src LIKE 'source-manual-%')`
      if (source === "搜索") return Prisma.sql`NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(l."sourceIds"::jsonb) src WHERE src LIKE 'overseas-%' OR src LIKE 'desktop:%' OR src LIKE 'source-manual-%')`
      return Prisma.sql`FALSE`
    })
    conditions.push(Prisma.sql`(${Prisma.join(predicates, " OR ")})`)
  }
  const priority = Prisma.sql`COALESCE(l."currentPriorityScore", NULLIF(l.scores->>'priority','')::double precision, 0)`
  if (input.scoreBand === "high") conditions.push(Prisma.sql`${priority} >= 80`)
  if (input.scoreBand === "mid") conditions.push(Prisma.sql`${priority} >= 60 AND ${priority} < 80`)
  if (input.scoreBand === "low") conditions.push(Prisma.sql`${priority} < 60`)
  if (input.verifications.includes("phone")) conditions.push(Prisma.sql`(COALESCE(BTRIM(c.phone),'')<>'' OR COALESCE(BTRIM(ct.phone),'')<>'')`)
  if (input.verifications.includes("email")) conditions.push(Prisma.sql`(l."verificationStatus"='verified' OR ct."verificationStatus"='verified')`)
  if (input.verifications.includes("customs")) conditions.push(Prisma.sql`EXISTS (
    SELECT 1 FROM "VerificationResult" vr
    WHERE vr."tenantId"=l."tenantId" AND vr."leadId"=l.id
      AND vr.channel='reverse_evidence' AND vr.status='verified'
  )`)
  return Prisma.join(conditions, " AND ")
}

function storageId(tenantId: string, id: string): string {
  return JSON.stringify([tenantId, id])
}

function compatibleStorageIds(tenantId: string, id: string): string[] {
  return uniqueStrings([storageId(tenantId, id), id])
}

function oneCompatibleStorageRow<T>(rows: T[]): T | undefined {
  if (rows.length > 1) throw new Error("Ambiguous persisted identifier")
  return rows[0]
}

function externalId(tenantId: string, id: string): string {
  try {
    const value: unknown = JSON.parse(id)
    if (Array.isArray(value) && value.length === 2 && value[0] === tenantId && typeof value[1] === "string") {
      return value[1]
    }
  } catch {
    // Rows written before tuple encoding retain their stored ID as a safe fallback.
  }
  return id
}

function emptyCompany(id: string): CompanyRecord {
  const now = new Date().toISOString()
  return { id, name: "Unknown company", normalizedName: "unknown company", sourceIds: [], createdAt: now, updatedAt: now }
}

function companyDedupKey(input: Pick<CompanyRecord, "domain" | "name" | "address" | "phone">): string {
  if (input.domain) return `domain:${normalizeDomain(input.domain)}`
  if (input.phone) return `phone:${digits(input.phone)}`
  return `name-address:${normalizeName(input.name)}:${normalizeName(input.address ?? "")}`
}

function contactDedupKey(input: Pick<ContactRecord, "companyId" | "fullName" | "email" | "linkedinUrl" | "phone">): string {
  if (input.email) return `email:${input.email.toLowerCase()}`
  if (input.linkedinUrl) return `linkedin:${input.linkedinUrl.toLowerCase()}`
  if (input.phone) return `phone:${digits(input.phone)}`
  return `company-name:${input.companyId}:${normalizeName(input.fullName)}`
}

function leadDedupKey(input: Pick<LeadRecord, "companyId" | "contactId">): string {
  return `${input.companyId}:${input.contactId ?? "company"}`
}

function normalizeDomain(value: string): string {
  const url = /^https?:\/\//i.test(value) ? value : `https://${value}`
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase()
  } catch {
    return value.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0]?.toLowerCase() ?? ""
  }
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim()
}

function digits(value: string): string {
  return value.replace(/\D/g, "")
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)))
}

function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue
}
