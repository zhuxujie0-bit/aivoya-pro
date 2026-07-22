import argon2 from 'argon2'
import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { DevLoginRequestSchema, type DevLoginRequest } from '@aivoya/contracts'
import { getPrismaClient } from '@aivoya/database'
import { z } from 'zod'
import { SessionService } from '../session.service.js'

const invalidCredentialHash = '$argon2id$v=19$m=65536,p=4,t=3$G9qOhVglY0swIZ189bl3Yw$8TL/zTSRD5NKxiYidorDfEulrk31VesRsGrQV5wAHKw'

const DevLoginIdentityRowSchema = z.object({
  user_id: z.string().uuid(),
  user_status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']),
  dev_credential_hash: z.string().min(1).nullable(),
  membership_id: z.string().uuid().nullable(),
  membership_status: z.enum(['ACTIVE', 'SUSPENDED', 'REMOVED']).nullable(),
  tenant_id: z.string().uuid().nullable(),
  tenant_slug: z.string().min(1).max(63).nullable(),
  tenant_status: z.enum(['ACTIVE', 'SUSPENDED', 'CLOSED']).nullable(),
})

type DevLoginIdentityRow = z.infer<typeof DevLoginIdentityRowSchema>

export interface DevLoginMetadata {
  readonly ipAddress: string | undefined
  readonly userAgent: string | undefined
}

function invalidCredentials(): UnauthorizedException {
  return new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' })
}

function isActiveMembership(
  row: DevLoginIdentityRow,
): row is DevLoginIdentityRow & {
  membership_id: string
  tenant_id: string
  tenant_slug: string
} {
  return row.membership_id !== null
    && row.membership_status === 'ACTIVE'
    && row.tenant_id !== null
    && row.tenant_slug !== null
    && row.tenant_status === 'ACTIVE'
}

@Injectable()
export class DevLoginService {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  async login(
    request: DevLoginRequest,
    metadata: DevLoginMetadata,
  ): Promise<{ token: string; expiresAt: Date }> {
    const input = DevLoginRequestSchema.parse(request)
    const rows = DevLoginIdentityRowSchema.array().parse(
      await getPrismaClient().$queryRaw<DevLoginIdentityRow[]>`
        SELECT * FROM app_private.resolve_dev_login_identity(${input.email})
      `,
    )
    const identity = rows[0]
    let passwordMatches = false

    try {
      passwordMatches = await argon2.verify(
        identity?.dev_credential_hash ?? invalidCredentialHash,
        input.password,
        { type: argon2.argon2id } as never,
      )
    } catch {
      passwordMatches = false
    }

    if (!identity || !passwordMatches || identity.user_status !== 'ACTIVE') {
      throw invalidCredentials()
    }

    const memberships = rows.filter(isActiveMembership)
    let membership: (typeof memberships)[number] | undefined
    if (input.tenantSlug) {
      membership = memberships.find((row) => row.tenant_slug === input.tenantSlug)
      if (!membership) throw invalidCredentials()
    } else {
      if (memberships.length === 0) throw invalidCredentials()
      if (memberships.length > 1) {
        throw new ConflictException({ code: 'AUTH_TENANT_REQUIRED' })
      }
      membership = memberships[0]
    }
    if (!membership) throw invalidCredentials()

    return this.sessions.issue({
      userId: identity.user_id,
      tenantId: membership.tenant_id,
      membershipId: membership.membership_id,
      remember: input.remember,
      ...(metadata.ipAddress ? { ipAddress: metadata.ipAddress } : {}),
      ...(metadata.userAgent ? { userAgent: metadata.userAgent } : {}),
    })
  }
}
