import { Prisma } from "@prisma/client"
import { prisma as defaultPrisma } from "./db"
import type { ActorResolver } from "./request-actor"
import { findCompanyWebsite } from "./website-finder"
import { enrichFromWebsite, extractSocialsFromWebsite } from "./website-enricher"
import { enrichCompanyViaProspeo, enrichPersonViaProspeo } from "./prospeo-enricher"

/**
 * Backend jobs for the lead pool's company websites:
 *   POST /api/v1/website-backfill  { limit?, reset? }  → fill missing official domains (free lookup)
 *   POST /api/v1/website-enrich    { limit?, reset? }  → for companies WITH a domain, fetch the
 *        homepage, extract social links, and let the AI summarize the company (industry/products/fit).
 * Both process bounded batches, keep an in-memory "attempted" set so repeated batches advance through
 * the backlog, and are best-effort (leave a field empty when nothing confident is found).
 */

const DELAY_MS = 350

export function isWebsiteBackfillApiPath(pathname: string): boolean {
  return pathname === "/api/v1/website-backfill"
    || pathname === "/api/v1/website-enrich"
    || pathname === "/api/v1/companies/social-links"
    || pathname === "/api/v1/companies/prospeo-enrich"
    || pathname === "/api/v1/contacts/prospeo-reveal"
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function createWebsiteBackfillRuntime(options: {
  prisma?: typeof defaultPrisma
  env?: Record<string, string | undefined>
  actorResolver: ActorResolver
}) {
  const prisma = options.prisma ?? defaultPrisma
  const env = options.env ?? {}
  const actorResolver = options.actorResolver
  const attemptedBackfill = new Set<string>()
  const attemptedEnrich = new Set<string>()
  const attemptedSocials = new Set<string>()

  async function backfill(limit: number, tenantId: string): Promise<Response> {
    const companies = await prisma.company.findMany({
      where: {
        tenantId,
        OR: [{ domain: null }, { domain: "" }],
        ...(attemptedBackfill.size ? { id: { notIn: [...attemptedBackfill] } } : {}),
      },
      select: { id: true, name: true, country: true },
      take: limit,
      orderBy: { createdAt: "desc" },
    })
    let filled = 0
    const results: Array<{ name: string; domain: string }> = []
    for (const company of companies) {
      attemptedBackfill.add(company.id)
      const found = await findCompanyWebsite({ name: company.name, country: company.country ?? undefined }).catch(() => null)
      if (found) {
        await prisma.company.update({ where: { id: company.id }, data: { domain: found.domain, website: found.website } })
          .then(() => { filled += 1; results.push({ name: company.name, domain: found.domain }) })
          .catch(() => undefined)
      }
      await sleep(DELAY_MS)
    }
    const remaining = await prisma.company.count({ where: { tenantId, OR: [{ domain: null }, { domain: "" }] } })
    return json({ ok: true, action: "backfill", scanned: companies.length, filled, remaining, attempted: attemptedBackfill.size, results })
  }

  async function enrich(limit: number, tenantId: string): Promise<Response> {
    // Companies that HAVE a domain but haven't been enriched yet (no AI description).
    const companies = await prisma.company.findMany({
      where: {
        tenantId,
        domain: { not: null },
        NOT: { domain: "" },
        OR: [{ description: null }, { description: "" }],
        ...(attemptedEnrich.size ? { id: { notIn: [...attemptedEnrich] } } : {}),
      },
      select: { id: true, name: true, website: true, domain: true },
      take: limit,
      orderBy: { createdAt: "desc" },
    })
    let enriched = 0
    let socials = 0
    const results: Array<{ name: string; summary?: boolean; socials?: string[] }> = []
    for (const company of companies) {
      attemptedEnrich.add(company.id)
      const website = company.website || `https://${company.domain}`
      const result = await enrichFromWebsite({ name: company.name, website, env }).catch(() => null)
      if (result && (result.summary || result.socialLinks)) {
        const socialList = result.socialLinks ? Object.values(result.socialLinks).filter(Boolean) as string[] : []
        await prisma.company.update({
          where: { id: company.id },
          data: {
            ...(result.summary ? { description: result.summary } : {}),
            ...(result.socialLinks ? { socialLinks: result.socialLinks as Prisma.InputJsonValue } : {}),
          },
        }).then(() => {
          enriched += 1
          if (socialList.length) socials += 1
          results.push({ name: company.name, summary: Boolean(result.summary), socials: socialList })
        }).catch(() => undefined)
      }
      await sleep(DELAY_MS)
    }
    const remaining = await prisma.company.count({
      where: { tenantId, domain: { not: null }, NOT: { domain: "" }, OR: [{ description: null }, { description: "" }] },
    })
    return json({ ok: true, action: "enrich", scanned: companies.length, enriched, withSocials: socials, remaining, attempted: attemptedEnrich.size, results })
  }

  // Socials-only refresh (no AI cost): re-fetch homepages and OVERWRITE stored socialLinks with the
  // tightened extraction, repairing earlier third-party/junk matches. Scans all companies with a domain.
  async function refreshSocials(limit: number, tenantId: string): Promise<Response> {
    const companies = await prisma.company.findMany({
      where: {
        tenantId,
        domain: { not: null },
        NOT: { domain: "" },
        ...(attemptedSocials.size ? { id: { notIn: [...attemptedSocials] } } : {}),
      },
      select: { id: true, name: true, website: true, domain: true },
      take: limit,
      orderBy: { createdAt: "desc" },
    })
    let withSocials = 0
    const results: Array<{ name: string; socials: string[] }> = []
    for (const company of companies) {
      attemptedSocials.add(company.id)
      const website = company.website || `https://${company.domain}`
      const links = await extractSocialsFromWebsite({ name: company.name, website }).catch(() => null)
      if (links) {
        const list = Object.values(links).filter(Boolean) as string[]
        await prisma.company.update({ where: { id: company.id }, data: { socialLinks: links as Prisma.InputJsonValue } })
          .then(() => { if (list.length) { withSocials += 1; results.push({ name: company.name, socials: list }) } })
          .catch(() => undefined)
      }
      await sleep(DELAY_MS)
    }
    return json({ ok: true, action: "refresh-socials", scanned: companies.length, withSocials, attempted: attemptedSocials.size, results })
  }

  return {
    async handle(request: Request): Promise<Response> {
      const url = new URL(request.url)
      const pathname = url.pathname
      // Read-only: the drawer reads a tenant's stored socials straight from the DB (by domain),
      // so social icons and the persisted enrichment state reflect the database.
      if (pathname === "/api/v1/companies/social-links" && request.method === "GET") {
        const actor = await actorResolver.resolve(request)
        const domain = (url.searchParams.get("domain") || "").trim().toLowerCase().replace(/^https?:\/\//u, "").replace(/^www\./u, "").replace(/\/.*$/u, "")
        if (!domain) return json({ ok: true, socialLinks: {} })
        const row = await prisma.company.findFirst({
          where: { tenantId: actor.tenantId, domain },
          select: { socialLinks: true, socialEnrichmentStatus: true, socialEnrichmentCheckedAt: true, socialEnrichmentRetryAt: true },
          orderBy: { updatedAt: "desc" },
        }).catch(() => null)
        const socialLinks = row?.socialLinks && typeof row.socialLinks === "object" ? row.socialLinks : {}
        const status = row?.socialEnrichmentStatus === "found" || row?.socialEnrichmentStatus === "no_match"
          ? row.socialEnrichmentStatus
          : Object.keys(socialLinks).length > 0 ? "found" : "never_checked"
        return json({
          ok: true,
          socialLinks,
          status,
          checkedAt: row?.socialEnrichmentCheckedAt?.toISOString(),
          retryAt: row?.socialEnrichmentRetryAt?.toISOString(),
        })
      }
      if (request.method !== "POST") return json({ ok: false, error: { message: "Use POST." } }, 405)
      const body = await request.json().catch(() => ({})) as {
        limit?: number; tenantId?: string; reset?: boolean; mode?: string
        id?: string; domain?: string; name?: string
        firstName?: string; lastName?: string; fullName?: string; linkedinUrl?: string; email?: string
        companyName?: string; companyDomain?: string; includeMobile?: boolean
      }
      const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined)
      const normDomain = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\//u, "").replace(/^www\./u, "").replace(/\/.*$/u, "")

      // Prospeo deep company enrichment (premium, 1 credit/match): fill domain, ALL socials, phone,
      // address, industry, employees, revenue for a single high-value company.
      if (pathname === "/api/v1/companies/prospeo-enrich") {
        let company: { id: string; name: string; domain: string | null; socialLinks: unknown } | null = null
        if (str(body.id)) company = await prisma.company.findUnique({ where: { id: str(body.id)! }, select: { id: true, name: true, domain: true, socialLinks: true } }).catch(() => null)
        else if (str(body.domain)) company = await prisma.company.findFirst({ where: { domain: normDomain(str(body.domain)!) }, select: { id: true, name: true, domain: true, socialLinks: true }, orderBy: { updatedAt: "desc" } }).catch(() => null)
        const useDomain = str(body.domain) || company?.domain || undefined
        const useName = str(body.name) || company?.name || undefined
        if (!useDomain && !useName) return json({ ok: false, error: { message: "provide id, domain or name" } }, 400)
        const enr = await enrichCompanyViaProspeo({ domain: useDomain, name: useName, env }).catch(() => null)
        if (!enr) return json({ ok: true, matched: false })
        const existing = company?.socialLinks && typeof company.socialLinks === "object" ? company.socialLinks as Record<string, string> : {}
        const socialLinks = { ...existing, ...(enr.socialLinks ?? {}) }
        if (company) {
          await prisma.company.update({
            where: { id: company.id },
            data: {
              ...(enr.domain ? { domain: enr.domain } : {}),
              ...(enr.website ? { website: enr.website } : {}),
              ...(enr.phone ? { phone: enr.phone } : {}),
              ...(enr.address ? { address: enr.address } : {}),
              ...(enr.city ? { city: enr.city } : {}),
              ...(enr.state ? { state: enr.state } : {}),
              ...(enr.country ? { country: enr.country } : {}),
              ...(enr.industry ? { category: enr.industry } : {}),
              ...(enr.description ? { description: enr.description } : {}),
              socialLinks,
            },
          }).catch(() => undefined)
        }
        return json({ ok: true, matched: true, charged: enr.charged, enrichment: { ...enr, socialLinks } })
      }

      // Prospeo person reveal (verified email = 1 credit; mobile = 10 credits, opt-in). For a chosen
      // decision-maker only.
      if (pathname === "/api/v1/contacts/prospeo-reveal") {
        const person = await enrichPersonViaProspeo({
          firstName: str(body.firstName),
          lastName: str(body.lastName),
          fullName: str(body.fullName),
          linkedinUrl: str(body.linkedinUrl),
          email: str(body.email),
          companyName: str(body.companyName),
          companyDomain: str(body.companyDomain) || str(body.domain),
          includeMobile: body.includeMobile === true,
          env,
        }).catch(() => null)
        return json({ ok: true, matched: Boolean(person), person })
      }

      const limit = Math.min(Math.max(Number(body.limit) || 25, 1), 100)
      const tenantId = typeof body.tenantId === "string" && body.tenantId ? body.tenantId : "default"
      if (pathname === "/api/v1/website-enrich") {
        if (body.mode === "socials") {
          if (body.reset) attemptedSocials.clear()
          return refreshSocials(limit, tenantId)
        }
        if (body.reset) attemptedEnrich.clear()
        return enrich(limit, tenantId)
      }
      if (body.reset) attemptedBackfill.clear()
      return backfill(limit, tenantId)
    },
  }
}
