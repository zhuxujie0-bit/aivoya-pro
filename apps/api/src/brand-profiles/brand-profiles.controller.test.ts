import { describe, expect, it, vi } from 'vitest'

import type { AuthContext } from '../auth/auth-context.js'
import { BrandProfilesController } from './brand-profiles.controller.js'
import { BrandProfilesService } from './brand-profiles.service.js'

const profile = {
  id: '11111111-1111-4111-8111-111111111111',
  version: 1,
  companyName: 'Updated Company',
  nameEn: 'Updated Company Ltd.',
  site: 'https://example.test',
  business: 'Precision parts',
  address: 'Ningbo',
  signature: '{姓名} · {职位}',
}

const auth: AuthContext = {
  actorId: '22222222-2222-4222-8222-222222222222',
  tenantId: '33333333-3333-4333-8333-333333333333',
  membershipId: '44444444-4444-4444-8444-444444444444',
  sessionId: '55555555-5555-4555-8555-555555555555',
  permissions: ['content.read', 'content.manage'],
}

describe('brand profile HTTP contract', () => {
  const service = {
    get: vi.fn().mockResolvedValue(null),
    update: vi.fn().mockResolvedValue(profile),
  }

  it('reads an empty profile and writes a complete profile through the canonical endpoint', async () => {
    const update = {
      version: 0,
      companyName: profile.companyName,
      nameEn: profile.nameEn,
      site: profile.site,
      business: profile.business,
      address: profile.address,
      signature: profile.signature,
    }
    const controller = new BrandProfilesController(service as unknown as BrandProfilesService)
    const request = { auth, requestId: '66666666-6666-4666-8666-666666666666' } as never
    await expect(controller.get(request)).resolves.toBeNull()
    await expect(controller.update(request, update)).resolves.toEqual(profile)

    expect(service.update).toHaveBeenCalledWith(auth, expect.any(String), {
      version: 0,
      companyName: profile.companyName,
      nameEn: profile.nameEn,
      site: profile.site,
      business: profile.business,
      address: profile.address,
      signature: profile.signature,
    })
  })
})
