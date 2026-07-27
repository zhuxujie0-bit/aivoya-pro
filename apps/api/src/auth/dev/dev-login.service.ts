import argon2 from 'argon2'
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common'
import { DevLoginRequestSchema, type DevLoginRequest } from '@aivoya/contracts'
import { getPrismaClient, SecurityEventService } from '@aivoya/database'
import { createHash } from 'node:crypto'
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
  readonly requestId: string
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
  private readonly logger = new Logger(DevLoginService.name)

  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SecurityEventService) private readonly securityEvents: SecurityEventService,
  ) {}

  private async recordSecurityEvent(
    input: Parameters<SecurityEventService['record']>[0],
  ): Promise<void> {
    try {
      await this.securityEvents.record(input)
    } catch {
      this.logger.error('SECURITY_EVENT_RECORD_FAILED')
    }
  }

  private async reject(metadata: DevLoginMetadata): Promise<never> {
    await this.recordSecurityEvent({
      type: 'LOGIN_FAILED',
      outcome: 'DENIED',
      requestId: metadata.requestId,
      ...securityHashes(metadata),
      details: { reason: 'INVALID_CREDENTIALS' },
    })
    throw invalidCredentials()
  }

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
      return this.reject(metadata)
    }

    const memberships = rows.filter(isActiveMembership)
    let membership: (typeof memberships)[number] | undefined
    if (input.tenantSlug) {
      membership = memberships.find((row) => row.tenant_slug === input.tenantSlug)
      if (!membership) return this.reject(metadata)
    } else {
      if (memberships.length === 0) return this.reject(metadata)
      if (memberships.length > 1) {
        throw new ConflictException({ code: 'AUTH_TENANT_REQUIRED' })
      }
      membership = memberships[0]
    }
    if (!membership) return this.reject(metadata)

    const issued = await this.sessions.issue({
      userId: identity.user_id,
      tenantId: membership.tenant_id,
      membershipId: membership.membership_id,
      remember: input.remember,
      ...(metadata.ipAddress ? { ipAddress: metadata.ipAddress } : {}),
      ...(metadata.userAgent ? { userAgent: metadata.userAgent } : {}),
    })
    await this.recordSecurityEvent({
      type: 'LOGIN_SUCCEEDED',
      outcome: 'SUCCESS',
      actorUserId: identity.user_id,
      tenantHint: membership.tenant_id,
      requestId: metadata.requestId,
      ...securityHashes(metadata),
      details: {},
    })
    return issued
  }
}

function hash(value: string | undefined): Uint8Array | undefined {
  return value
    ? Uint8Array.from(createHash('sha256').update(value, 'utf8').digest())
    : undefined
}

function securityHashes(metadata: DevLoginMetadata): {
  readonly ipHash?: Uint8Array
  readonly userAgentHash?: Uint8Array
} {
  const ipHash = hash(metadata.ipAddress)
  const userAgentHash = hash(metadata.userAgent)
  return {
    ...(ipHash ? { ipHash } : {}),
    ...(userAgentHash ? { userAgentHash } : {}),
  }
}
