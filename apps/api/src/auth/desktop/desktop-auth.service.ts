import argon2 from 'argon2'
import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import type { DesktopLoginRequest, DesktopSessionResponse } from '@aivoya/contracts'
import { MeService } from '../me.service.js'
import type { SessionPrincipal } from '../session-principal.js'
import { SessionService } from '../session.service.js'
import { DesktopAccessTokenRepository } from './desktop-access-token.repository.js'
import {
  PasswordLoginRepository,
  type PasswordLoginIdentityRow,
} from './password-login.repository.js'

const invalidCredentialHash = '$argon2id$v=19$m=65536,p=4,t=3$G9qOhVglY0swIZ189bl3Yw$8TL/zTSRD5NKxiYidorDfEulrk31VesRsGrQV5wAHKw'

export interface DesktopAuthMetadata {
  readonly ipAddress: string | undefined
  readonly userAgent: string | undefined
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
export class DesktopAuthService {
  constructor(
    @Inject(PasswordLoginRepository) private readonly passwords: PasswordLoginRepository,
    @Inject(DesktopAccessTokenRepository) private readonly accessTokens: DesktopAccessTokenRepository,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(MeService) private readonly me: MeService,
  ) {}

  async login(input: DesktopLoginRequest, metadata: DesktopAuthMetadata): Promise<DesktopSessionResponse> {
    const rows = await this.passwords.resolve(input.email)
    const identity = rows[0]
    let passwordMatches = false
    try {
      passwordMatches = await argon2.verify(
        identity?.credential_hash ?? invalidCredentialHash,
        input.password,
        { type: argon2.argon2id } as never,
      )
    } catch {
      passwordMatches = false
    }
    if (!identity || !passwordMatches || identity.user_status !== 'ACTIVE') throw invalidCredentials()

    const memberships = rows.filter(isActiveMembership)
    const membership = input.tenantSlug
      ? memberships.find((row) => row.tenant_slug === input.tenantSlug)
      : memberships.length === 1 ? memberships[0] : undefined
    if (!input.tenantSlug && memberships.length > 1) {
      throw new ConflictException({ code: 'AUTH_TENANT_REQUIRED' })
    }
    if (!membership) throw invalidCredentials()

    const refresh = await this.sessions.issue({
      userId: identity.user_id,
      tenantId: membership.tenant_id,
      membershipId: membership.membership_id,
      remember: input.remember,
      ...(metadata.ipAddress ? { ipAddress: metadata.ipAddress } : {}),
      ...(metadata.userAgent ? { userAgent: metadata.userAgent } : {}),
    })
    const principal = await this.sessions.authenticate(refresh.token)
    if (!principal) throw new Error('DESKTOP_REFRESH_SESSION_NOT_RESOLVABLE')
    return this.response(principal, refresh)
  }

  async refresh(refreshToken: string, metadata: DesktopAuthMetadata): Promise<DesktopSessionResponse> {
    const principal = await this.sessions.revoke(refreshToken, 'ROTATED')
    if (!principal) throw invalidCredentials()
    await this.accessTokens.revokeSession(principal.sessionId)
    const refresh = await this.sessions.issue({
      userId: principal.userId,
      tenantId: principal.tenantId,
      membershipId: principal.membershipId,
      remember: true,
      hardExpiresAt: principal.expiresAt,
      ...(metadata.ipAddress ? { ipAddress: metadata.ipAddress } : {}),
      ...(metadata.userAgent ? { userAgent: metadata.userAgent } : {}),
    })
    const refreshedPrincipal = await this.sessions.authenticate(refresh.token)
    if (!refreshedPrincipal) throw new Error('DESKTOP_REFRESH_SESSION_NOT_RESOLVABLE')
    return this.response(refreshedPrincipal, refresh)
  }

  async logout(refreshToken: string): Promise<void> {
    const principal = await this.sessions.revoke(refreshToken, 'LOGOUT')
    if (principal) await this.accessTokens.revokeSession(principal.sessionId)
  }

  private async response(
    principal: SessionPrincipal,
    refresh: { token: string; expiresAt: Date },
  ): Promise<DesktopSessionResponse> {
    const access = await this.accessTokens.issue(principal.sessionId, refresh.expiresAt)
    return {
      accessToken: access.token,
      accessExpiresAt: access.expiresAt.toISOString(),
      refreshToken: refresh.token,
      refreshExpiresAt: refresh.expiresAt.toISOString(),
      principal: await this.me.getCurrentUser(principal),
    }
  }
}
