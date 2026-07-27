import type { PermissionKey } from '@aivoya/contracts'
import type { SessionPrincipal } from './session-principal.js'
export type AuthContext = Readonly<{
  actorId: string
  tenantId: string
  membershipId: string
  sessionId: string
  permissions: readonly PermissionKey[]
}>
export function authContextFromPrincipal(
  principal: SessionPrincipal,
): AuthContext {
  return {
    actorId: principal.userId,
    tenantId: principal.tenantId,
    membershipId: principal.membershipId,
    sessionId: principal.sessionId,
    permissions: principal.permissions,
  }
}
