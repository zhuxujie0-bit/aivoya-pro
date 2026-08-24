import type { PrismaClient } from "@prisma/client"
import type {
  CanonicalBuyerSource,
  CanonicalSourceEvidence,
  HistoricalBuyerReadRecord,
} from "@aivoya/buyer-qualification"

type JsonRecord = Record<string, unknown>

export interface QualificationV2LegacyReadRepository {
  listBuyers(input: { tenantId: string; buyerId?: string; limit: number }): Promise<HistoricalBuyerReadRecord[]>
}

/**
 * Reads the legacy PostgreSQL model without updating any score, lead, campaign, or
 * suppression state. Tenant predicates are repeated on every related query so
 * a malformed foreign key cannot cross a tenant boundary.
 */
export function createQualificationV2LegacyReadRepository(
  client: PrismaClient,
): QualificationV2LegacyReadRepository {
  return {
    async listBuyers({ tenantId, buyerId, limit }) {
      await enforceReadOnly(client)
      const tables = await listTables(client)
      const leads = await client.lead.findMany({
        where: { tenantId, ...(buyerId ? { id: buyerId } : {}) },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: limit,
        select: { id: true, tenantId: true, companyId: true, contactId: true, sourceIds: true, scores: true, createdAt: true },
      })
      return Promise.all(leads.map(async (lead) => {
        const [company, contact, domains, leadEvidence, verifications, snapshot, interactions, sendJobs, crmFields] = await Promise.all([
          client.company.findFirst({
            where: { tenantId, id: lead.companyId },
            select: { id: true, name: true, domain: true, phone: true, address: true, country: true, category: true, sourceIds: true, updatedAt: true },
          }),
          lead.contactId ? client.contact.findFirst({
            where: { tenantId, id: lead.contactId },
            select: { id: true, fullName: true, title: true, email: true, phone: true, linkedinUrl: true, verificationStatus: true, sourceIds: true, updatedAt: true },
          }) : null,
          tables.has("CompanyDomain")
            ? client.companyDomain.findMany({
                where: { tenantId, companyId: lead.companyId }, orderBy: { id: "asc" },
                select: { id: true, domain: true, verificationSource: true, verifiedAt: true, updatedAt: true },
              })
            : [],
          client.leadEvidence.findMany({
            where: { tenantId, companyId: lead.companyId, OR: [{ leadId: lead.id }, { leadId: null }] },
            orderBy: { id: "asc" },
          }),
          client.verificationResult.findMany({ where: { tenantId, leadId: lead.id }, orderBy: { id: "asc" } }),
          tables.has("LeadScoreSnapshot") ? currentScoreSnapshot(client, tenantId, lead.id) : null,
          client.interactionEvent.findMany({ where: { tenantId, leadId: lead.id }, orderBy: { id: "asc" } }),
          client.sendJob.findMany({ where: { tenantId, leadId: lead.id }, select: { id: true } }),
          legacyCrmFields(client, lead.id),
        ])
        if (!company) throw new Error(`QUALIFICATION_V2_COMPANY_NOT_FOUND:${lead.id}`)
        const [suppressions, unsubscribes] = contact?.email
          ? await Promise.all([
              client.suppressionEntry.findMany({ where: { tenantId, email: normalizedEmail(contact.email) }, orderBy: { id: "asc" } }),
              client.unsubscribeEvent.findMany({ where: { tenantId, email: normalizedEmail(contact.email) }, orderBy: { id: "asc" } }),
            ])
          : [[], []]
        const sendJobIds = sendJobs.map(({ id }) => id)
        const bouncedAttempts = sendJobIds.length
          ? await client.sendAttempt.findMany({
              where: { tenantId, sendJobId: { in: sendJobIds }, status: "bounced" },
              orderBy: { id: "asc" },
            })
          : []
        const evidence: CanonicalSourceEvidence[] = []
        const companyEvidence = addCompanyEvidence(evidence, tenantId, company)
        const domainEvidence = addDomainEvidence(evidence, tenantId, company.id, domains)
        const latestVerification = [...verifications].sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime())[0]
        const contactEvidence = contact ? addContactEvidence(evidence, tenantId, {
          ...contact,
          verificationSource: latestVerification?.providerId ?? null,
          verificationCheckedAt: latestVerification?.capturedAt ?? null,
        }, verifications) : undefined
        for (const item of leadEvidence) {
          evidence.push({
            key: `lead-evidence:${item.id}`,
            tenantId,
            legacyId: item.id,
            providerId: item.providerId,
            sourceId: item.sourceId,
            claim: item.claim,
            capturedAt: item.capturedAt.toISOString(),
            ...(item.observedAt ? { observedAt: item.observedAt.toISOString() } : {}),
            confidence: ratio(item.confidence),
          })
        }
        const suppression = [
          ...suppressions.map((item) => suppressionRecord(evidence, tenantId, `suppression:${item.id}`, item.id, item.reason, "email", item.createdAt)),
          ...unsubscribes.map((item) => suppressionRecord(evidence, tenantId, `unsubscribe:${item.id}`, item.id, "unsubscribe", "email", item.createdAt)),
          ...interactions
            .filter(({ type }) => ["bounced", "unsubscribed", "complaint"].includes(type))
            .map((item) => suppressionRecord(evidence, tenantId, `interaction:${item.id}`, item.id, item.type, item.channel, item.createdAt)),
          ...bouncedAttempts.map((item) => suppressionRecord(evidence, tenantId, `send-attempt:${item.id}`, item.id, "hard_bounce", "email", item.attemptedAt)),
        ]
        if (contact?.verificationStatus === "undeliverable") {
          suppression.push(suppressionRecord(
            evidence,
            tenantId,
            `contact-undeliverable:${contact.id}`,
            contact.id,
            "hard_bounce",
            "email",
            latestVerification?.capturedAt ?? contact.updatedAt,
          ))
        }
        const scores = jsonRecord(lead.scores)
        const searchLead = numericScore(scores)
        const sourceIds = strings(lead.sourceIds)
        const sourceCountKey = contact ? `contact:${contact.id}:source-count` : undefined
        if (contact && sourceCountKey) {
          evidence.push(legacyEvidence({
            key: sourceCountKey,
            tenantId,
            sourceId: contact.id,
            providerId: "legacy-record",
            claim: `Contact has ${strings(contact.sourceIds).length} stored source references`,
            capturedAt: contact.updatedAt,
            confidence: strings(contact.sourceIds).length > 0 ? 0.7 : 0.3,
          }))
        }
        const buyer: CanonicalBuyerSource = {
          tenantId,
          buyerId: lead.id,
          leadId: lead.id,
          company: {
            id: company.id,
            name: cited(company.name, companyEvidence.name),
            ...(company.domain ? { domain: cited(company.domain, companyEvidence.domain) } : {}),
            ...(company.phone ? { phone: cited(company.phone, companyEvidence.phone) } : {}),
            ...(company.address ? { address: cited(company.address, companyEvidence.address) } : {}),
            ...(company.country ? { geography: cited(company.country, companyEvidence.country) } : {}),
            ...(company.category ? { category: cited(company.category, companyEvidence.category) } : {}),
            ...(domainEvidence.length ? { providerIdentifiers: cited(domainEvidence.map(({ value }) => value), domainEvidence.map(({ key }) => key)) } : {}),
            conflicts: companyConflicts(company, companyEvidence, domainEvidence),
          },
          ...(contact ? {
            contact: {
              id: contact.id,
              fullName: cited(contact.fullName, contactEvidence!.name),
              ...(contact.title ? { title: cited(contact.title, contactEvidence!.title) } : {}),
              ...(contact.email ? { email: cited(contact.email, contactEvidence!.email) } : {}),
              ...(contact.phone ? { phone: cited(contact.phone, contactEvidence!.phone) } : {}),
              ...(contact.linkedinUrl ? { linkedinUrl: cited(contact.linkedinUrl, contactEvidence!.linkedin) } : {}),
              emailVerification: cited(normalizeVerification(contact.verificationStatus), contactEvidence!.verification),
              ...(latestVerification?.capturedAt ? { verifiedAt: cited(latestVerification.capturedAt.toISOString(), contactEvidence!.verification) } : {}),
              sourceCount: cited(strings(contact.sourceIds).length, sourceCountKey!),
              ...(company.domain && contact.email ? {
                employmentDomainMatch: cited(emailDomain(contact.email) === normalizedDomain(company.domain), [contactEvidence!.email, companyEvidence.domain]),
              } : {}),
            },
          } : {}),
          suppression: uniqueSuppression(suppression),
          legacy: {
            ...(searchLead ? { searchLead } : {}),
            crm: {
              ruleVersion: snapshot?.ruleVersion || "legacy-lead-current-fields",
              credibility: snapshot?.credibilityScore ?? crmFields.credibility,
              maturity: snapshot?.maturityScore ?? crmFields.maturity,
              priority: snapshot?.priorityScore ?? crmFields.priority,
            },
          },
        }
        void sourceIds // retained in the lead record but not treated as scored evidence without a resolvable source row
        return { buyer, evidence }
      }))
    },
  }
}

async function enforceReadOnly(client: PrismaClient): Promise<void> {
  await client.$executeRawUnsafe("SET default_transaction_read_only = on")
  const rows = await client.$queryRawUnsafe<Array<{ transaction_read_only: string }>>("SHOW transaction_read_only")
  if ((rows[0]?.transaction_read_only ?? "off") !== "on") throw new Error("QUALIFICATION_V2_READ_ONLY_MODE_REQUIRED")
}

async function listTables(client: PrismaClient): Promise<Set<string>> {
  const rows = await client.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT tablename AS name FROM pg_catalog.pg_tables WHERE schemaname = 'public'",
  )
  return new Set(rows.map(({ name }) => name))
}

async function listColumns(client: PrismaClient, table: string): Promise<Set<string>> {
  const rows = await client.$queryRawUnsafe<Array<{ name: string }>>(
    `SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}'`,
  )
  return new Set(rows.map(({ name }) => name))
}

async function currentScoreSnapshot(client: PrismaClient, tenantId: string, leadId: string) {
  return client.leadScoreSnapshot.findFirst({
    where: { tenantId, leadId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { ruleVersion: true, credibilityScore: true, maturityScore: true, priorityScore: true },
  })
}

async function legacyCrmFields(client: PrismaClient, leadId: string): Promise<{
  credibility: number | null
  maturity: number | null
  priority: number | null
}> {
  const columns = await listColumns(client, "Lead")
  const required = ["currentCredibilityScore", "currentMaturityScore", "currentPriorityScore"]
  if (!required.every((column) => columns.has(column))) return { credibility: null, maturity: null, priority: null }
  const rows = await client.$queryRawUnsafe<Array<{
    currentCredibilityScore: number | null
    currentMaturityScore: number | null
    currentPriorityScore: number | null
  }>>('SELECT "currentCredibilityScore", "currentMaturityScore", "currentPriorityScore" FROM "Lead" WHERE "id" = $1 LIMIT 1', leadId)
  return {
    credibility: rows[0]?.currentCredibilityScore ?? null,
    maturity: rows[0]?.currentMaturityScore ?? null,
    priority: rows[0]?.currentPriorityScore ?? null,
  }
}

function addCompanyEvidence(evidence: CanonicalSourceEvidence[], tenantId: string, company: {
  id: string; name: string; domain: string | null; phone: string | null; address: string | null; country: string | null;
  category: string | null; verificationSource?: string | null; updatedAt: Date
}): Record<"name" | "domain" | "phone" | "address" | "country" | "category", string> {
  const keys = { name: `company:${company.id}:name`, domain: `company:${company.id}:domain`, phone: `company:${company.id}:phone`, address: `company:${company.id}:address`, country: `company:${company.id}:country`, category: `company:${company.id}:category` }
  for (const [field, key] of Object.entries(keys)) {
    const value = company[field as keyof typeof company]
    if (typeof value !== "string" || !value.trim()) continue
    evidence.push(legacyEvidence({ key, tenantId, sourceId: company.id, providerId: company.verificationSource || "legacy-company", claim: `${field}=${value}`, capturedAt: company.updatedAt, confidence: 0.7 }))
  }
  return keys
}

function addDomainEvidence(evidence: CanonicalSourceEvidence[], tenantId: string, companyId: string, domains: Array<{
  id: string; domain: string; verificationSource: string | null; verifiedAt: Date | null; updatedAt: Date
}>): Array<{ key: string; value: string }> {
  return domains.map((domain) => {
    const key = `company-domain:${domain.id}`
    evidence.push(legacyEvidence({ key, tenantId, sourceId: domain.id, providerId: domain.verificationSource || "legacy-domain", claim: `company=${companyId};domain=${domain.domain}`, capturedAt: domain.verifiedAt ?? domain.updatedAt, confidence: domain.verifiedAt ? 0.85 : 0.6 }))
    return { key, value: domain.domain }
  })
}

function addContactEvidence(evidence: CanonicalSourceEvidence[], tenantId: string, contact: {
  id: string; fullName: string; title: string | null; email: string | null; phone: string | null; linkedinUrl: string | null;
  verificationStatus: string; verificationSource: string | null; verificationCheckedAt: Date | null; updatedAt: Date
}, verifications: Array<{ id: string; providerId: string; sourceId: string; status: string; capturedAt: Date }>) {
  const keys = { name: `contact:${contact.id}:name`, title: `contact:${contact.id}:title`, email: `contact:${contact.id}:email`, phone: `contact:${contact.id}:phone`, linkedin: `contact:${contact.id}:linkedin`, verification: `contact:${contact.id}:verification` }
  for (const [field, key] of Object.entries(keys).slice(0, 5)) {
    const sourceField = field === "name" ? "fullName" : field === "linkedin" ? "linkedinUrl" : field
    const value = contact[sourceField as keyof typeof contact]
    if (typeof value !== "string" || !value.trim()) continue
    evidence.push(legacyEvidence({ key, tenantId, sourceId: contact.id, providerId: contact.verificationSource || "legacy-contact", claim: `${field}=${value}`, capturedAt: contact.updatedAt, confidence: 0.7, freshnessRequired: field === "email" || field === "title" }))
  }
  const latestVerification = [...verifications].sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime())[0]
  evidence.push(legacyEvidence({ key: keys.verification, tenantId, sourceId: latestVerification?.sourceId || contact.id, providerId: latestVerification?.providerId || contact.verificationSource || "email-verifier", claim: `email_verification=${latestVerification?.status || contact.verificationStatus}`, capturedAt: latestVerification?.capturedAt ?? contact.verificationCheckedAt ?? contact.updatedAt, confidence: normalizeVerification(latestVerification?.status || contact.verificationStatus) === "verified" ? 0.95 : 0.5, freshnessRequired: true }))
  return keys
}

function companyConflicts(company: { domain: string | null }, companyEvidence: Record<string, string>, domainEvidence: Array<{ key: string; value: string }>): CanonicalBuyerSource["company"]["conflicts"] {
  if (!company.domain || !domainEvidence.length) return []
  const contradictory = domainEvidence.filter(({ value }) => normalizedDomain(value) !== normalizedDomain(company.domain!))
  if (!contradictory.length) return []
  return [{ field: "domain", severity: "high", resolution: "needs_enrichment", evidenceKeys: [companyEvidence.domain, ...contradictory.map(({ key }) => key)], explanation: "Stored company domains contradict the primary company domain." }]
}

function suppressionRecord(evidence: CanonicalSourceEvidence[], tenantId: string, key: string, sourceId: string, rawKind: string, channel: string, capturedAt: Date): CanonicalBuyerSource["suppression"][number] {
  const kind = suppressionKind(rawKind)
  evidence.push(legacyEvidence({ key, tenantId, sourceId, providerId: "suppression", claim: `${kind}:${channel}`, capturedAt, confidence: 1, critical: true }))
  return { kind, channel, evidenceKey: key }
}

function legacyEvidence(input: { key: string; tenantId: string; sourceId: string; providerId: string; claim: string; capturedAt: Date; confidence: number; critical?: boolean; freshnessRequired?: boolean }): CanonicalSourceEvidence {
  return { ...input, legacyId: input.sourceId, capturedAt: input.capturedAt.toISOString() }
}

function cited<T>(value: T, keys: string | string[]) { return { value, evidenceKeys: Array.isArray(keys) ? keys : [keys] } }
function ratio(value: number) { return Math.max(0, Math.min(1, value > 1 ? value / 100 : value)) }
function normalizedEmail(value: string) { return value.trim().toLowerCase() }
function emailDomain(value: string) { return normalizedDomain(value.split("@")[1] ?? "") }
function normalizedDomain(value: string) { return value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0] ?? "" }
function strings(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [] }
function jsonRecord(value: unknown): JsonRecord { return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonRecord : {} }
function numeric(value: unknown): number | undefined { return typeof value === "number" && Number.isFinite(value) ? value : undefined }
function numericScore(scores: JsonRecord): NonNullable<CanonicalBuyerSource["legacy"]>["searchLead"] | undefined {
  const credibility = numeric(scores.credibility)
  const maturity = numeric(scores.maturity)
  const priority = numeric(scores.priority)
  if (credibility === undefined || maturity === undefined || priority === undefined) return undefined
  return { credibility, maturity, priority, reasons: strings(scores.reasons) }
}
function normalizeVerification(value: string): "verified" | "risky" | "undeliverable" | "unknown" {
  const normalized = value.trim().toLowerCase()
  if (["valid", "verified", "deliverable"].includes(normalized)) return "verified"
  if (["risky", "catch-all", "catch_all"].includes(normalized)) return "risky"
  if (["invalid", "undeliverable", "hard_bounce", "bounced"].includes(normalized)) return "undeliverable"
  return "unknown"
}
function suppressionKind(value: string): CanonicalBuyerSource["suppression"][number]["kind"] {
  if (value === "unsubscribe" || value === "unsubscribed") return "unsubscribe"
  if (value === "hard_bounce" || value === "bounced") return "hard_bounce"
  if (value === "complaint") return "complaint"
  if (value === "channel_block") return "channel_block"
  return "manual_suppression"
}
function uniqueSuppression(values: CanonicalBuyerSource["suppression"]): CanonicalBuyerSource["suppression"] {
  return [...new Map(values.map((value) => [`${value.kind}:${value.channel}:${value.evidenceKey}`, value])).values()]
    .sort((a, b) => `${a.kind}:${a.channel}:${a.evidenceKey}`.localeCompare(`${b.kind}:${b.channel}:${b.evidenceKey}`))
}
