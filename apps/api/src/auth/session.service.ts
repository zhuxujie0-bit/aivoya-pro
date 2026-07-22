import { Injectable } from '@nestjs/common'
import {
  SessionRepository,
  type IssueSessionInput,
} from './session.repository.js'
import type { SessionPrincipal } from './session-principal.js'
@Injectable()
export class SessionService {
  constructor(private readonly sessions: SessionRepository) {}
  issue(input: IssueSessionInput): Promise<{ token: string; expiresAt: Date }> {
    return this.sessions.issue(input)
  }
  authenticate(token: string): Promise<SessionPrincipal | null> {
    return this.sessions.resolve(token)
  }
  logout(token: string): Promise<void> {
    return this.sessions.revoke(token, 'LOGOUT')
  }
}
