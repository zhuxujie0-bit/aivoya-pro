import type { PrismaClient } from "@prisma/client"

import { prisma as defaultPrisma } from "./db"

/**
 * Per-tenant feature flags stored in the canonical `tenant_feature_flags` table.
 *
 * The table has FORCE ROW LEVEL SECURITY with a `tenant_isolation` policy
 * (`tenant_id = app_private.current_tenant_id()`), so every read/write MUST run
 * inside a transaction that sets the `app.tenant_id` GUC — the same contract
 * `withTenantTransaction` enforces. We use raw SQL (not a Prisma model) because
 * the web's own prisma schema does not model this canonical table; the row shape
 * is tiny and stable so raw SQL keeps this dependency-free of a schema change.
 */

/** 主动回复 · 自动跟进（信任模式）总开关。UI「系统设置 → 合规与安全」写入，收件自动回复流水线读取。 */
export const INBOX_AUTONOMOUS_REPLY_FLAG = "inbox_autonomous_reply"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function assertTenantId(tenantId: string): void {
  if (!UUID_RE.test(tenantId)) {
    throw new Error(`tenant-feature-flag: tenantId must be a UUID, got "${tenantId}"`)
  }
}

/**
 * Reads a feature flag for a tenant. Returns the stored boolean, or `null` when
 * no row exists (so callers can distinguish "explicitly off" from "never set" and
 * fall back to an env default).
 */
export async function getFeatureFlag(
  tenantId: string,
  key: string,
  prisma: PrismaClient = defaultPrisma,
): Promise<boolean | null> {
  assertTenantId(tenantId)
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
    const rows = await tx.$queryRaw<Array<{ enabled: boolean }>>`
      SELECT enabled FROM tenant_feature_flags
      WHERE tenant_id = ${tenantId}::uuid AND key = ${key}
      LIMIT 1`
    return rows.length > 0 ? rows[0]!.enabled : null
  })
}

/** Upserts a feature flag for a tenant (idempotent). */
export async function setFeatureFlag(
  tenantId: string,
  key: string,
  enabled: boolean,
  prisma: PrismaClient = defaultPrisma,
): Promise<void> {
  assertTenantId(tenantId)
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
    await tx.$executeRaw`
      INSERT INTO tenant_feature_flags (tenant_id, key, enabled, created_at, updated_at)
      VALUES (${tenantId}::uuid, ${key}, ${enabled}, now(), now())
      ON CONFLICT (tenant_id, key)
      DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`
  })
}
