export const PERMISSION_KEYS = [
  'tenant.read',
  'member.read',
  'member.manage',
  'role.read',
  'role.manage',
  'product.read',
  'product.manage',
  'content.read',
  'content.manage',
  'lead.read',
  'lead.manage',
  'campaign.read',
  'campaign.manage',
  'inbox.read',
  'inbox.manage',
  'integration.read',
  'integration.manage',
  'usage.read',
  'audit.read',
  'job.create',
  'job.read',
  'job.recover',
  // Internal staff only — cross-tenant billing/account administration (operator console).
  'system.admin',
] as const

export type PermissionKey = (typeof PERMISSION_KEYS)[number]

export const SYSTEM_ROLE_KEYS = [
  'tenant_admin',
  'sales',
  'reviewer',
] as const

export type SystemRoleKey = (typeof SYSTEM_ROLE_KEYS)[number]
