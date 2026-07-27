import { describe, expect, it } from 'vitest'
import {
  DevLoginRequestSchema,
  PERMISSION_KEYS,
  SYSTEM_ROLE_KEYS,
} from '../index.js'

describe('identity contracts', () => {
  it('keeps permission and system role keys stable and duplicate-free', () => {
    expect(new Set(PERMISSION_KEYS).size).toBe(PERMISSION_KEYS.length)
    expect(PERMISSION_KEYS).toContain('tenant.read')
    expect(PERMISSION_KEYS).toContain('usage.read')
    expect(PERMISSION_KEYS).toContain('audit.read')
    expect(PERMISSION_KEYS).toContain('job.create')
    expect(PERMISSION_KEYS).toContain('job.read')
    expect(PERMISSION_KEYS).toContain('job.recover')
    expect(SYSTEM_ROLE_KEYS).toEqual(['tenant_admin', 'sales', 'reviewer'])
  })

  it('normalizes a development login request without accepting tenant or actor ids', () => {
    const result = DevLoginRequestSchema.parse({
      email: '  ADMIN@AIVOYA.LOCAL ',
      password: 'correct horse battery staple',
      tenantSlug: ' aivoya-demo ',
      remember: true,
    })

    expect(result).toEqual({
      email: 'admin@aivoya.local',
      password: 'correct horse battery staple',
      tenantSlug: 'aivoya-demo',
      remember: true,
    })
    expect('tenantId' in result).toBe(false)
    expect('actorId' in result).toBe(false)
  })

  it('rejects client-supplied tenant and actor identity fields', () => {
    expect(DevLoginRequestSchema.safeParse({
      email: 'admin@aivoya.local',
      password: 'correct horse battery staple',
      tenantId: '00000000-0000-4000-8000-000000000001',
      actorId: '00000000-0000-4000-8000-000000000101',
    }).success).toBe(false)
  })
})
