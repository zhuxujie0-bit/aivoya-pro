import { createDatabaseClient, type DatabaseClient } from "@aivoya/database"

import { prisma as webPrisma } from "./db"
import { createPrismaSearchLeadsRepositoryFactory } from "./search-leads-prisma-repository"
import type { CompanySocialLinks, LeadEvidence } from "./search-leads-api"

/**
 * Desktop → Aivoya customer-pool sync.
 *
 * Desktop-collected leads land in the CANONICAL `aivoya` DB (desktop_leads + lead_contact_points +
 * desktop_lead_sources + desktop_lead_evidence, modeled in @aivoya/database as Lead/…). This module
 * reads them from canonical and upserts them into the WEB customer pool (aivoya_web) via the existing
 * search-leads repository, so a desktop "Gestamp" merges with an Apollo-discovered "Gestamp" (the
 * repository computes companyDedupKey internally: domain > phone > name-address).
 *
 * Two separate Postgres databases, no shared transaction → eventual consistency. Idempotency is free:
 * every repository write is dedupe-keyed (upsertCompany/Contact/Lead) and appendEvidence upserts by a
 * DETERMINISTIC id (`evidence-desktop-<leadId>`), so re-running never duplicates.
 *
 * Reads require the canonical RLS tenant context. withTenantTransaction() from @aivoya/database binds
 * to the process singleton (process.env.DATABASE_URL = aivoya_web in the web process), so it CANNOT be
 * used here — we open an explicit canonical client (CANONICAL_DATABASE_URL) and set app.tenant_id on
 * its own transaction.
 */

const SYNC_ACTOR_ID = "00000000-0000-0000-0000-000000000000"
const DESKTOP_LICENSE = "Desktop-collected; user is responsible for source permission."
const READ_BATCH = 500

// canonical LeadContactKind → CompanySocialLinks key
const SOCIAL_KIND_MAP: Record<string, keyof CompanySocialLinks> = {
  LINKEDIN: "linkedin",
  FACEBOOK: "facebook",
  INSTAGRAM: "instagram",
  YOUTUBE: "youtube",
  X: "twitter",
}

export interface DesktopSyncResult {
  ok: boolean
  error?: string
  canonicalTenantId?: string
  webTenantId?: string
  scanned?: number
  created?: number
  merged?: number
  watermark?: string
  results?: Array<{ name: string; domain?: string; merged: boolean }>
}

let canonicalClient: DatabaseClient | null = null
function getCanonicalClient(env: Record<string, string | undefined>): DatabaseClient | null {
  const url = env.CANONICAL_DATABASE_URL?.trim()
  if (!url) return null
  canonicalClient ??= createDatabaseClient(url)
  return canonicalClient
}

// The web repository writes to aivoya_web (web @prisma/client). Bind it to the shared lazy web client.
const repositoryFactory = createPrismaSearchLeadsRepositoryFactory(webPrisma)

// In-memory per-(canonicalTenant→webTenant) high-water mark on desktop_leads.updated_at. Avoids a new
// aivoya_web table/migration: on a fresh process the first pass scans everything (idempotent, cheap),
// then only rows updated after the watermark are re-read.
const watermarks = new Map<string, Date>()
const watermarkKey = (canonicalTenantId: string, webTenantId: string) => `${canonicalTenantId}→${webTenantId}`

type CanonicalLead = Awaited<ReturnType<typeof readDesktopLeads>>["leads"][number]

/**
 * Pick each committed lead's importer, earliest batch first: a desktop lead can appear in several
 * import batches (retry, dedup-merge) and "whoever imported it first owns it". Items without a
 * committedLeadId (previewed but never committed, or failed commits) carry no ownership.
 */
export function pickEarliestImporters(
  items: ReadonlyArray<{ committedLeadId: string | null; batch: { createdById: string; createdAt: Date } }>,
): Map<string, string> {
  const importerByLeadId = new Map<string, string>()
  for (const item of [...items].sort((a, b) => a.batch.createdAt.getTime() - b.batch.createdAt.getTime())) {
    if (item.committedLeadId && !importerByLeadId.has(item.committedLeadId)) {
      importerByLeadId.set(item.committedLeadId, item.batch.createdById)
    }
  }
  return importerByLeadId
}

async function readDesktopLeads(canonical: DatabaseClient, canonicalTenantId: string, since: Date | undefined) {
  return canonical.$transaction(async (tx) => {
    // RLS: desktop_leads FORCE row-level-security keyed on app_private.current_tenant_id().
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${canonicalTenantId}, true)`
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${SYNC_ACTOR_ID}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${SYNC_ACTOR_ID}, true)`
    const leads = await tx.lead.findMany({
      where: { tenantId: canonicalTenantId, ...(since ? { updatedAt: { gt: since } } : {}) },
      include: { contacts: true, sources: true, evidence: true },
      orderBy: { updatedAt: "asc" },
      take: READ_BATCH,
    })
    // Importer lookup MUST stay inside this transaction: lead_import_items/batches are FORCE RLS
    // like desktop_leads — outside the set_config'd transaction they silently read as empty.
    const items = leads.length
      ? await tx.leadImportItem.findMany({
          where: { tenantId: canonicalTenantId, committedLeadId: { in: leads.map((l) => l.id) } },
          select: { committedLeadId: true, batch: { select: { createdById: true, createdAt: true } } },
        })
      : []
    return { leads, importerByLeadId: pickEarliestImporters(items) }
  })
}

function firstContact(contacts: CanonicalLead["contacts"], kind: string): string | undefined {
  const hit = contacts.find((c) => c.kind === kind)
  const value = hit?.value?.trim()
  return value || undefined
}

function aggregateSocials(contacts: CanonicalLead["contacts"]): CompanySocialLinks {
  const out: CompanySocialLinks = {}
  for (const c of contacts) {
    const key = SOCIAL_KIND_MAP[c.kind]
    const value = c.value?.trim()
    if (key && value && !out[key]) out[key] = value
  }
  return out
}

function buildClaim(lead: CanonicalLead): string {
  const bits = [
    lead.displayName,
    lead.companyRoles?.length ? lead.companyRoles.join("/") : "",
    lead.primaryDomain ?? "",
    [lead.city, lead.country].filter(Boolean).join(", "),
  ].filter(Boolean)
  return `【桌面采集】${bits.join(" · ")}`.slice(0, 480)
}

function toNumber(value: unknown): number {
  if (typeof value === "number") return value
  if (value && typeof (value as { toNumber?: () => number }).toNumber === "function") {
    return (value as { toNumber: () => number }).toNumber()
  }
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/**
 * Sync one canonical tenant's desktop leads into one web-pool tenant. Idempotent. `full: true` ignores
 * the in-memory watermark and re-scans from the beginning (used by the manual/backfill endpoint).
 */
export async function syncDesktopLeadsForTenant(
  env: Record<string, string | undefined>,
  opts: { canonicalTenantId: string; webTenantId?: string; full?: boolean },
): Promise<DesktopSyncResult> {
  const canonical = getCanonicalClient(env)
  if (!canonical) return { ok: false, error: "CANONICAL_DATABASE_URL is not configured" }

  const canonicalTenantId = opts.canonicalTenantId
  const webTenantId = (opts.webTenantId || "default").trim() || "default"
  const key = watermarkKey(canonicalTenantId, webTenantId)
  const since = opts.full ? undefined : watermarks.get(key)

  let leads: CanonicalLead[]
  let importerByLeadId: Map<string, string>
  try {
    ;({ leads, importerByLeadId } = await readDesktopLeads(canonical, canonicalTenantId, since))
  } catch (error) {
    return { ok: false, error: `canonical read failed: ${(error as Error).message}`, canonicalTenantId, webTenantId }
  }

  // Importer canonical user id → web WorkspaceMember id, loaded once per round. WorkspaceMember is a
  // WEB-side table (separate DB in dev), so this lookup must NOT be joined into the canonical
  // transaction above. Importers without a member record (e.g. admin) resolve to undefined: the lead
  // syncs unowned, never errors — admins see everything anyway.
  let memberIdByUserId = new Map<string, string>()
  if (importerByLeadId.size > 0) {
    const members = await webPrisma.workspaceMember.findMany({
      where: { tenantId: webTenantId, userId: { not: null } },
      select: { id: true, userId: true },
    })
    memberIdByUserId = new Map(
      members.flatMap((m) => (m.userId ? [[m.userId, m.id] as const] : [])),
    )
  }

  const repository = repositoryFactory.forTenant(webTenantId)
  let created = 0
  let merged = 0
  let maxUpdatedAt = since
  const results: DesktopSyncResult["results"] = []

  for (const lead of leads) {
    const domain = lead.primaryDomain?.trim() || undefined
    const socials = aggregateSocials(lead.contacts)
    const phone = firstContact(lead.contacts, "PHONE")
    const email = firstContact(lead.contacts, "EMAIL")
    const linkedin = firstContact(lead.contacts, "LINKEDIN")
    const sourceId = `desktop:${lead.id}`

    const { company, duplicate } = await repository.upsertCompany({
      name: lead.displayName,
      normalizedName: lead.normalizedName,
      domain,
      website: lead.websiteUrl?.trim() || undefined,
      phone,
      address: lead.address?.trim() || undefined,
      country: lead.country?.trim() || undefined,
      state: lead.region?.trim() || undefined,
      city: lead.city?.trim() || undefined,
      category: lead.companyRoles?.[0] || undefined,
      socialLinks: Object.keys(socials).length ? socials : undefined,
      description: lead.description?.trim() || undefined,
      sourceIds: [sourceId],
    })

    let contactId: string | undefined
    if (email || linkedin) {
      const { contact } = await repository.upsertContact({
        companyId: company.id,
        // 不把「待补全联系人」当姓名写进库：它是占位语、不是这个人的名字，一旦落库就会被
        // 下游当成真实姓名显示（受众行、客户库、会话标题都会印出来），展示层的降级逻辑
        // 也因为「有值」而永远走不到「显示邮箱」那一支。留空，由展示层决定怎么呈现。
        fullName: "",
        email,
        phone,
        linkedinUrl: linkedin,
        verificationStatus: "unknown",
        sourceIds: [sourceId],
      })
      contactId = contact.id
    }

    const confidence = Math.max(0, Math.min(1, toNumber(lead.confidence)))
    const firstSource = lead.sources?.[0]
    const capturedAt = (firstSource?.collectedAt ?? lead.updatedAt).toISOString()
    const evidenceId = `evidence-desktop-${lead.id}`
    const evidence: LeadEvidence = {
      id: evidenceId,
      companyId: company.id,
      contactId,
      providerId: "desktop",
      sourceId: firstSource?.sourceUrl?.trim() || "desktop",
      claim: buildClaim(lead),
      capturedAt,
      confidence,
      license: DESKTOP_LICENSE,
    }
    await repository.appendEvidence(evidence)

    const importerUserId = importerByLeadId.get(lead.id)
    const { lead: webLead } = await repository.upsertLead({
      companyId: company.id,
      contactId,
      stage: "new",
      sourceIds: [sourceId],
      evidenceIds: [evidenceId],
      scores: { credibility: Math.round(confidence * 100), maturity: 0, priority: 0, reasons: ["桌面采集"] },
      verificationStatus: "unknown",
      // 导入者的 WorkspaceMember；查不到（无 member 记录 / 未经导入批次）时为 undefined —— 照常同步、
      // 不写归属。upsertLead 只在既有归属为空时才补写，30 秒轮询的重同步不会覆盖手动改派。
      ownerMemberId: importerUserId ? memberIdByUserId.get(importerUserId) : undefined,
    })

    // 导入者的线索同步后直接进其「我的客户」：列表的「我的/可认领」只认 userLeadRelation，
    // 而 upsertLead 只写 ownerMemberId，所以这里补建 CLAIMED 关系。幂等（已存在则复用）。
    if (importerUserId) {
      await repository.activateLeadRelation(webLead.id, importerUserId, "CLAIMED", new Date().toISOString())
        .catch((error) => console.warn(`[desktop-sync] 自动认领失败 lead=${webLead.id}:`, error instanceof Error ? error.message : error))
    }

    if (duplicate) merged += 1
    else created += 1
    results.push({ name: lead.displayName, domain, merged: duplicate })
    if (!maxUpdatedAt || lead.updatedAt > maxUpdatedAt) maxUpdatedAt = lead.updatedAt
  }

  if (maxUpdatedAt) watermarks.set(key, maxUpdatedAt)

  return {
    ok: true,
    canonicalTenantId,
    webTenantId,
    scanned: leads.length,
    created,
    merged,
    watermark: maxUpdatedAt?.toISOString(),
    results: results.slice(0, 25),
  }
}

/**
 * Tenant map from env DESKTOP_LEAD_SYNC_TENANTS: comma-separated `canonicalUuid` or
 * `canonicalUuid=webTenantId` (web defaults to "default"). Canonical desktop_leads are tenant-scoped by
 * UUID under RLS; the web pool uses "default" in dev — so the mapping must be explicit.
 */
export function parseSyncTenants(
  env: Record<string, string | undefined>,
): Array<{ canonicalTenantId: string; webTenantId: string }> {
  const raw = env.DESKTOP_LEAD_SYNC_TENANTS?.trim()
  if (!raw) return []
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [canonical, web] = entry.split("=").map((part) => part.trim())
      return { canonicalTenantId: canonical, webTenantId: web || "default" }
    })
    .filter((entry) => entry.canonicalTenantId)
}
