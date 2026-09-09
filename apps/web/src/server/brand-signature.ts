import { randomUUID } from "node:crypto"
import { Client } from "pg"

/**
 * Reads the tenant's brand email signature from the canonical DB so it can be appended to outgoing
 * mail at compose time (inside executeSend, before the SMTP content fingerprint is computed — so the
 * signature is part of the approved+sent body, never a send-time mutation).
 *
 * The signature is stored as `brand_profile_versions.voice` of the tenant's current brand-profile
 * version (the brand API maps `signature` <-> `voice`). Lives in the canonical DB (same connection
 * the quota gate uses via CANONICAL_DATABASE_URL) with RLS keyed on app.tenant_id.
 *
 * FAIL-OPEN: any missing config / non-uuid tenant / query error returns null so email sending is
 * never blocked — worst case the email goes out without a signature.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

export async function getTenantEmailSignature(tenantId: string, actorId: string): Promise<string | null> {
  const url = process.env.CANONICAL_DATABASE_URL?.trim()
  if (!url || !UUID_RE.test(tenantId)) return null
  const client = new Client({ connectionString: url })
  try {
    await client.connect()
    await client.query("BEGIN")
    await client.query(
      "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
      [tenantId, UUID_RE.test(actorId) ? actorId : tenantId, randomUUID()],
    )
    const result = await client.query<{ voice: string }>(
      `SELECT v.voice
       FROM public.brand_profiles p
       JOIN public.brand_profile_versions v
         ON v.tenant_id = p.tenant_id AND v.profile_id = p.id AND v.version_number = p.current_version_number
       WHERE p.tenant_id = $1::uuid`,
      [tenantId],
    )
    await client.query("COMMIT")
    const voice = result.rows[0]?.voice
    return typeof voice === "string" && voice.trim() ? voice.trim() : null
  } catch {
    return null
  } finally {
    await client.end().catch(() => undefined)
  }
}
