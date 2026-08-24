import { createHash } from 'node:crypto'
import { Injectable } from '@nestjs/common'
import { PERMISSION_KEYS, type PermissionKey } from '@aivoya/contracts'
import { getPrismaClient } from '@aivoya/database'
import { z } from 'zod'
import {
  createOpaqueSessionToken,
  digestSessionToken,
} from './session-token.js'
import type { SessionPrincipal } from './session-principal.js'

export type IssueSessionInput = Readonly<{
  userId: string
  tenantId: string
  membershipId: string
  remember: boolean
  ipAddress?: string
  userAgent?: string
  hardExpiresAt?: Date
}>

const sessionPrincipalRow = z.object({
  user_id: z.string().uuid(),
  session_id: z.string().uuid(),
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
  expires_at: z.coerce.date(),
})

const bytes = (value: Buffer): Uint8Array<ArrayBuffer> => Uint8Array.from(value)

const hash = (value: string | undefined): Uint8Array<ArrayBuffer> | null =>
  value ? bytes(createHash('sha256').update(value, 'utf8').digest()) : null

@Injectable()
export class SessionRepository {
  async issue(
    input: IssueSessionInput,
  ): Promise<{ token: string; expiresAt: Date }> {
    const token = createOpaqueSessionToken()
    const now = new Date()
    const requestedExpiresAt = new Date(
      now.getTime() + (input.remember ? 30 : 0.5) * 24 * 60 * 60 * 1000,
    )
    const expiresAt = input.hardExpiresAt && input.hardExpiresAt < requestedExpiresAt
      ? input.hardExpiresAt
      : requestedExpiresAt
    const idleExpiresAt = new Date(
      Math.min(expiresAt.getTime(), now.getTime() + 12 * 60 * 60 * 1000),
    )

    await getPrismaClient().session.create({
      data: {
        tokenHash: bytes(digestSessionToken(token)),
        userId: input.userId,
        tenantId: input.tenantId,
        membershipId: input.membershipId,
        idleExpiresAt,
        expiresAt,
        ipHash: hash(input.ipAddress),
        userAgentHash: hash(input.userAgent),
      },
    })

    return { token, expiresAt }
  }

  async resolve(token: string): Promise<SessionPrincipal | null> {
    const database = getPrismaClient()
    const digest = digestSessionToken(token)
    const rows = await database.$queryRaw<
      Array<z.infer<typeof sessionPrincipalRow>>
    >`SELECT * FROM app_private.resolve_session_principal(${digest})`

    if (rows.length === 0) return null

    const value = sessionPrincipalRow.parse(rows[0])
    await database.$queryRaw`SELECT 1 FROM app_private.touch_session(${value.session_id}::uuid)`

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
      expiresAt: value.expires_at,
    }
  }

  async revoke(
    token: string,
    reason: 'LOGOUT' | 'ROTATED' | 'ADMIN',
  ): Promise<SessionPrincipal | null> {
    const principal = await this.resolve(token)
    if (!principal) return null

    const result = await getPrismaClient().session.updateMany({
      where: { tokenHash: bytes(digestSessionToken(token)), revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    })
    return result.count === 1 ? principal : null
  }
}
