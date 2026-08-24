import { Injectable } from '@nestjs/common'
import { PERMISSION_KEYS, type PermissionKey } from '@aivoya/contracts'
import { getPrismaClient } from '@aivoya/database'
import { z } from 'zod'
import type { SessionPrincipal } from '../session-principal.js'
import { createOpaqueSessionToken, digestSessionToken } from '../session-token.js'

const accessPrincipalRow = z.object({
  user_id: z.string().uuid(),
  session_id: z.string().uuid(),
  access_token_id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  membership_id: z.string().uuid(),
  email: z.string().email(),
  display_name: z.string().min(1).max(160),
  locale: z.string().min(2).max(16),
  tenant_slug: z.string().min(1).max(63),
  tenant_name: z.string().min(1).max(160),
  tenant_timezone: z.string().min(1).max(64),
  tenant_locale: z.string().min(2).max(16),
  roles: z.array(z.string().min(1).max(64)),
  permissions: z.array(z.enum(PERMISSION_KEYS)),
  access_expires_at: z.coerce.date(),
  session_expires_at: z.coerce.date(),
})

const bytes = (value: Buffer): Uint8Array<ArrayBuffer> => Uint8Array.from(value)

@Injectable()
export class DesktopAccessTokenRepository {
  async issue(sessionId: string, sessionExpiresAt: Date): Promise<{ token: string; expiresAt: Date }> {
    const token = createOpaqueSessionToken()
    const expiresAt = new Date(Math.min(
      sessionExpiresAt.getTime(),
      Date.now() + 15 * 60 * 1_000,
    ))
    const rows = await getPrismaClient().$queryRaw<Array<{ id: string }>>`
      SELECT app_private.issue_desktop_access_token(
        ${bytes(digestSessionToken(token))},
        ${sessionId}::uuid,
        ${expiresAt}
      )::text AS id
    `
    if (!rows[0]?.id) throw new Error('DESKTOP_ACCESS_ISSUE_FAILED')
    return { token, expiresAt }
  }

  async resolve(token: string): Promise<SessionPrincipal | null> {
    const rows = await getPrismaClient().$queryRaw<Array<z.infer<typeof accessPrincipalRow>>>`
      SELECT * FROM app_private.resolve_desktop_access_principal(${digestSessionToken(token)})
    `
    if (rows.length === 0) return null
    const value = accessPrincipalRow.parse(rows[0])
    return {
      userId: value.user_id,
      sessionId: value.session_id,
      tenantId: value.tenant_id,
      membershipId: value.membership_id,
      email: value.email,
      displayName: value.display_name,
      locale: value.locale,
      tenantSlug: value.tenant_slug,
      tenantName: value.tenant_name,
      tenantTimezone: value.tenant_timezone,
      tenantLocale: value.tenant_locale,
      roles: [...new Set(value.roles)],
      permissions: [...new Set(value.permissions)] as PermissionKey[],
      expiresAt: value.session_expires_at,
    }
  }

  async revokeSession(sessionId: string): Promise<number> {
    const rows = await getPrismaClient().$queryRaw<Array<{ count: bigint }>>`
      SELECT app_private.revoke_desktop_access_tokens(${sessionId}::uuid) AS count
    `
    return Number(rows[0]?.count ?? 0n)
  }
}
