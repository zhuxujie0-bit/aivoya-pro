import { describe, expect, it } from 'vitest'
import {
  AuthHumanVerificationRequestSchema,
  AuthHumanVerificationResponseSchema,
  AuthLoginIntentRequestSchema,
  AuthLoginIntentResponseSchema,
  AuthLoginRequestSchema,
  DevLoginRequestSchema,
  FUNCTION_PERMISSIONS,
  PERMISSION_KEYS,
  permissionsForFunctions,
  SYSTEM_ROLE_KEYS,
} from '../index.js'

describe('identity contracts', () => {
  it('normalizes adaptive login intent and accepts a bounded one-time proof', () => {
    expect(AuthLoginIntentRequestSchema.parse({
      email: ' Person@Example.COM ',
      remember: true,
    })).toEqual({ email: 'person@example.com', remember: true })
    expect(AuthLoginIntentResponseSchema.parse({
      challengeRequired: true,
      challengeId: 'c'.repeat(43),
    })).toEqual({ challengeRequired: true, challengeId: 'c'.repeat(43) })
    expect(AuthHumanVerificationRequestSchema.parse({
      email: 'person@example.com',
      challengeId: 'c'.repeat(43),
    })).toEqual({ email: 'person@example.com', challengeId: 'c'.repeat(43) })
    expect(AuthHumanVerificationResponseSchema.parse({ proof: 'p'.repeat(43) }))
      .toEqual({ proof: 'p'.repeat(43) })
    expect(AuthLoginRequestSchema.parse({
      email: 'person@example.com',
      password: 'a-valid-password',
      humanVerificationProof: 'p'.repeat(43),
    }).humanVerificationProof).toBe('p'.repeat(43))
  })

  it('rejects inconsistent adaptive login intent responses', () => {
    expect(AuthLoginIntentResponseSchema.safeParse({ challengeRequired: true }).success).toBe(false)
    expect(AuthLoginIntentResponseSchema.safeParse({
      challengeRequired: false,
      challengeId: 'c'.repeat(43),
    }).success).toBe(false)
  })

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

  it('grants the product library function the write access its uploads require', () => {
    // 回归：此前十个功能的权限并集里没有 product.manage，管理员无从授予，成员上传必 403。
    expect(FUNCTION_PERMISSIONS.products).toEqual(['product.read', 'product.manage'])
    expect(permissionsForFunctions(['products'])).toEqual([
      'tenant.read',
      'product.read',
      'product.manage',
    ])
    expect(new Set(Object.values(FUNCTION_PERMISSIONS).flat())).toContain('product.manage')
  })

  it('grants content members the read access required by the generation workflow', () => {
    expect(FUNCTION_PERMISSIONS.content).toEqual(['product.read', 'content.read', 'content.manage'])
    expect(permissionsForFunctions(['content'])).toEqual([
      'tenant.read',
      'product.read',
      'content.read',
      'content.manage',
    ])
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
