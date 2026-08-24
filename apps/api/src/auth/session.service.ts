import { Inject, Injectable, Logger } from '@nestjs/common'
import { requestContextStore } from '@aivoya/observability'
import { SecurityEventService } from '@aivoya/database'
import {
  SessionRepository,
  type IssueSessionInput,
} from './session.repository.js'
import type { SessionPrincipal } from './session-principal.js'
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name)

  constructor(
    @Inject(SessionRepository) private readonly sessions: SessionRepository,
    @Inject(SecurityEventService) private readonly securityEvents: SecurityEventService,
  ) {}
  issue(input: IssueSessionInput): Promise<{ token: string; expiresAt: Date }> {
    return this.sessions.issue(input)
  }
  authenticate(token: string): Promise<SessionPrincipal | null> {
    return this.sessions.resolve(token)
  }
  revoke(
    token: string,
    reason: 'LOGOUT' | 'ROTATED' | 'ADMIN',
  ): Promise<SessionPrincipal | null> {
    return this.sessions.revoke(token, reason)
  }
  async logout(token: string): Promise<void> {
    const principal = await this.revoke(token, 'LOGOUT')
    if (!principal) return
    try {
      await this.securityEvents.record({
        type: 'SESSION_REVOKED',
        outcome: 'SUCCESS',
        actorUserId: principal.userId,
        tenantHint: principal.tenantId,
        requestId: requestContextStore.require().requestId,
        details: { reason: 'LOGOUT' },
      })
    } catch {
      this.logger.error('SECURITY_EVENT_RECORD_FAILED')
    }
  }
}
