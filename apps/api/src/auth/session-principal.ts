import type { PermissionKey } from '@aivoya/contracts'
export type SessionPrincipal = Readonly<{
  userId: string
  sessionId: string
  tenantId: string
  membershipId: string
  email: string
  displayName: string
  locale: string
  tenantSlug: string
  tenantName: string
  tenantTimezone: string
  tenantLocale: string
  roles: readonly string[]
  permissions: readonly PermissionKey[]
  expiresAt: Date
}>
