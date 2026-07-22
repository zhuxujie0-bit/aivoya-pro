import { Injectable } from '@nestjs/common'
import { requestContextStore } from '@aivoya/observability'
import { SecurityEventService } from '@aivoya/database'
import {
  SessionRepository,
  type IssueSessionInput,
} from './session.repository.js'
import type { SessionPrincipal } from './session-principal.js'
@Injectable()
export class SessionService {
  private readonly securityEvents = new SecurityEventService()

  constructor(private readonly sessions: SessionRepository) {}
  issue(input: IssueSessionInput): Promise<{ token: string; expiresAt: Date }> {
    return this.sessions.issue(input)
  }
  authenticate(token: string): Promise<SessionPrincipal | null> {
    return this.sessions.resolve(token)
  }
  async logout(token: string): Promise<void> {
    await this.sessions.revoke(token, 'LOGOUT')
    const context = requestContextStore.get()
    if (!context) return
    await this.securityEvents.record({
      type: 'SESSION_REVOKED',
      outcome: 'SUCCESS',
      ...(context.actorId ? { actorUserId: context.actorId } : {}),
      ...(context.tenantId ? { tenantHint: context.tenantId } : {}),
      requestId: context.requestId,
      details: { reason: 'LOGOUT' },
    })
  }
}
