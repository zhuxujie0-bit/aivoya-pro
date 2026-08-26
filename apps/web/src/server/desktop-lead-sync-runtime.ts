import { parseSyncTenants, syncDesktopLeadsForTenant, type DesktopSyncResult } from "./desktop-lead-syncer"

/**
 * HTTP + background wiring for the desktop→web lead sync.
 *
 *   POST /api/v1/desktop-leads/sync  { tenantId?, webTenantId?, full? }
 *     - tenantId given  → sync that one canonical tenant (full: ignore watermark / backfill)
 *     - tenantId absent → sync every tenant configured in DESKTOP_LEAD_SYNC_TENANTS
 *
 * The background poll (startDesktopLeadSyncPoll) reuses the same syncTenant over the configured tenant
 * map on an interval, gated by DESKTOP_LEAD_SYNC_ENABLED. Both share the syncer's in-memory watermark,
 * and every write is idempotent, so poll + manual calls never conflict.
 */

export function isDesktopLeadSyncApiPath(pathname: string): boolean {
  return pathname === "/api/v1/desktop-leads/sync"
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

export function createDesktopLeadSyncRuntime(options: { env?: Record<string, string | undefined> } = {}) {
  const env = options.env ?? {}
  return {
    async handle(request: Request): Promise<Response> {
      if (request.method !== "POST") return json({ ok: false, error: "Use POST." }, 405)
      const body = (await request.json().catch(() => ({}))) as {
        tenantId?: string
        canonicalTenantId?: string
        webTenantId?: string
        full?: boolean
        reset?: boolean
      }
      const full = body.full === true || body.reset === true
      const canonicalTenantId = (body.canonicalTenantId || body.tenantId || "").trim()

      if (canonicalTenantId) {
        const result = await syncDesktopLeadsForTenant(env, { canonicalTenantId, webTenantId: body.webTenantId, full })
        return json(result, result.ok ? 200 : 400)
      }

      const tenants = parseSyncTenants(env)
      if (tenants.length === 0) {
        return json({ ok: false, error: "no tenantId given and DESKTOP_LEAD_SYNC_TENANTS is empty" }, 400)
      }
      const results: DesktopSyncResult[] = []
      for (const tenant of tenants) {
        results.push(await syncDesktopLeadsForTenant(env, { ...tenant, full }))
      }
      return json({ ok: results.every((r) => r.ok), tenants: results })
    },
  }
}

/**
 * Start the background poll. Returns a stop() handle. No-op (returns null) when the sync is disabled or
 * no tenants are configured — safe to call unconditionally at server start.
 */
export function startDesktopLeadSyncPoll(
  env: Record<string, string | undefined>,
  log: (message: string) => void = () => undefined,
): { stop: () => void } | null {
  if (env.DESKTOP_LEAD_SYNC_ENABLED !== "true") return null
  const tenants = parseSyncTenants(env)
  if (tenants.length === 0) {
    log("[desktop-sync] enabled but DESKTOP_LEAD_SYNC_TENANTS is empty — poll not started")
    return null
  }
  const intervalSeconds = Math.max(5, Number(env.DESKTOP_LEAD_SYNC_INTERVAL_SECONDS) || 30)
  let running = false

  const tick = async () => {
    if (running) return
    running = true
    try {
      for (const tenant of tenants) {
        const result = await syncDesktopLeadsForTenant(env, tenant)
        // Only announce genuinely-new leads. The newest row can re-appear as an idempotent "merged"
        // each tick (the in-memory watermark is JS-Date millisecond precision vs Postgres microseconds),
        // which is harmless — logging it would just be noise.
        if (result.ok && (result.created ?? 0) > 0) {
          log(`[desktop-sync] ${tenant.canonicalTenantId}→${result.webTenantId}: +${result.created} new, ${result.merged} merged`)
        } else if (!result.ok) {
          log(`[desktop-sync] ${tenant.canonicalTenantId}: ${result.error}`)
        }
      }
    } catch (error) {
      log(`[desktop-sync] poll error: ${(error as Error).message}`)
    } finally {
      running = false
    }
  }

  const timer = setInterval(() => { void tick() }, intervalSeconds * 1000)
  if (typeof timer.unref === "function") timer.unref()
  log(`[desktop-sync] poll started (every ${intervalSeconds}s, ${tenants.length} tenant(s))`)
  return { stop: () => clearInterval(timer) }
}
