import argon2 from 'argon2'
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common'
import { AuthLoginRequestSchema, type AuthLoginRequest } from '@aivoya/contracts'
import { getPrismaClient, SecurityEventService } from '@aivoya/database'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { SessionService } from './session.service.js'
import { AuthLoginAbuseService } from './auth-login-abuse.service.js'
import { AuthHumanVerificationService } from './auth-human-verification.service.js'
import { challengeRequiredForDevicePosture } from './login-challenge-policy.js'

const invalidCredentialHash = '$argon2id$v=19$m=65536,p=4,t=3$G9qOhVglY0swIZ189bl3Yw$8TL/zTSRD5NKxiYidorDfEulrk31VesRsGrQV5wAHKw'
const argon2idHashMarker = /^\$argon2id\$/

const PasswordLoginIdentityRowSchema = z.object({
  user_id: z.string().uuid(),
  user_status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']),
  password_hash: z.string().min(1),
  algorithm: z.literal('ARGON2ID'),
  membership_id: z.string().uuid().nullable(),
  membership_status: z.enum(['ACTIVE', 'SUSPENDED', 'REMOVED']).nullable(),
  tenant_id: z.string().uuid().nullable(),
  tenant_slug: z.string().min(1).max(63).nullable(),
  tenant_status: z.enum(['ACTIVE', 'SUSPENDED', 'CLOSED']).nullable(),
})

type PasswordLoginIdentityRow = z.infer<typeof PasswordLoginIdentityRowSchema>

export interface PasswordLoginMetadata {
  readonly requestId: string
  readonly ipAddress: string | undefined
  readonly userAgent: string | undefined
  readonly trustedDeviceToken: string | undefined
}

function invalidCredentials(): UnauthorizedException {
  return new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' })
}

function isActiveMembership(
  row: PasswordLoginIdentityRow,
): row is PasswordLoginIdentityRow & {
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
export class PasswordLoginService {
  private readonly logger = new Logger(PasswordLoginService.name)

  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SecurityEventService) private readonly securityEvents: SecurityEventService,
    @Inject(AuthLoginAbuseService) private readonly abuse: AuthLoginAbuseService,
    @Inject(AuthHumanVerificationService) private readonly humanVerification: AuthHumanVerificationService,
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

  private async reject(normalizedEmail: string, metadata: PasswordLoginMetadata): Promise<never> {
    await this.abuse.recordInvalidCredential({ normalizedEmail, ipAddress: metadata.ipAddress })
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
    request: AuthLoginRequest,
    metadata: PasswordLoginMetadata,
  ): Promise<{ token: string; expiresAt: Date; trustedDeviceToken?: string }> {
    const input = AuthLoginRequestSchema.parse(request)
    const subject = { normalizedEmail: input.email, ipAddress: metadata.ipAddress }
    await this.abuse.preflight(subject)
    const riskRequiresVerification = await this.abuse.requiresHumanVerification(subject)
    const trustedDevice = await this.humanVerification.isTrustedDevice(
      metadata.trustedDeviceToken,
      input.email,
    )
    if (riskRequiresVerification || challengeRequiredForDevicePosture(input.remember)) {
      await this.humanVerification.consumeProof({
        ...subject,
        proof: input.humanVerificationProof,
      })
    }
    const rows = PasswordLoginIdentityRowSchema.array().parse(
      await getPrismaClient().$queryRaw<PasswordLoginIdentityRow[]>`
        SELECT * FROM app_private.resolve_password_login_identity(${input.email})
      `,
    )
    const identity = rows[0]
    let passwordMatches = false

    const releaseArgon2 = await this.abuse.acquireArgon2()
    try {
      passwordMatches = await argon2.verify(
        isArgon2idHash(identity?.password_hash) ? identity!.password_hash : invalidCredentialHash,
        input.password,
        { type: argon2.argon2id } as never,
      )
    } catch {
      passwordMatches = false
    } finally {
      await releaseArgon2()
    }

    if (!identity || !passwordMatches || identity.user_status !== 'ACTIVE') {
      return this.reject(input.email, metadata)
    }

    const memberships = rows.filter(isActiveMembership)
    let membership: (typeof memberships)[number] | undefined
    if (input.tenantSlug) {
      membership = memberships.find((row) => row.tenant_slug === input.tenantSlug)
      if (!membership) return this.reject(input.email, metadata)
    } else {
      if (memberships.length === 0) return this.reject(input.email, metadata)
      if (memberships.length > 1) {
        throw new ConflictException({ code: 'AUTH_TENANT_REQUIRED' })
      }
      membership = memberships[0]
    }
    if (!membership) return this.reject(input.email, metadata)

    await this.abuse.clearIdentityFailures(input.email)
    const trustedDeviceToken = input.remember
      ? (trustedDevice && metadata.trustedDeviceToken
          ? metadata.trustedDeviceToken
          : await this.humanVerification.issueTrustedDevice(input.email))
      : undefined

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
    return { ...issued, ...(trustedDeviceToken ? { trustedDeviceToken } : {}) }
  }
}

function isArgon2idHash(value: string | undefined): value is string {
  return value !== undefined && argon2idHashMarker.test(value)
}

function hash(value: string | undefined): Uint8Array | undefined {
  return value
    ? Uint8Array.from(createHash('sha256').update(value, 'utf8').digest())
    : undefined
}

function securityHashes(metadata: PasswordLoginMetadata): {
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
