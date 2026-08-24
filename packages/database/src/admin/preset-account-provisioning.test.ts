import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  PresetAccountProvisionInputSchema,
  PresetAccountError,
  parsePresetAccountProvisionInput,
} from './preset-account-provisioning.js'

describe('preset account provisioning input', () => {
  it('requires exactly one shared admin and ten experience presets with unique credentials', () => {
    const tenantId = randomUUID()
    const accounts = [
      {
        kind: 'SHARED_ADMIN' as const,
        userId: randomUUID(),
        membershipId: randomUUID(),
        email: 'synthetic-admin@example.invalid',
        displayName: 'Synthetic admin',
        password: 'synthetic-admin-password-with-more-than-20-chars',
      },
      ...Array.from({ length: 10 }, (_, index) => ({
        kind: 'EXPERIENCE_PRESET' as const,
        userId: randomUUID(),
        membershipId: randomUUID(),
        email: `synthetic-experience-${index}@example.invalid`,
        displayName: `Synthetic experience ${index}`,
        password: `synthetic-experience-password-${index}-with-more-than-20-chars`,
      })),
    ]

    expect(PresetAccountProvisionInputSchema.parse({
      tenantId,
      tenantSlug: 'synthetic-tenant',
      actorUserId: randomUUID(),
      requestId: randomUUID(),
      accounts,
    }).accounts).toHaveLength(11)
  })

  it('rejects a cohort with the wrong shape without exposing input values', () => {
    try {
      parsePresetAccountProvisionInput({
        tenantId: randomUUID(),
        tenantSlug: 'synthetic-tenant',
        actorUserId: randomUUID(),
        requestId: randomUUID(),
        accounts: [],
      })
      throw new Error('expected schema failure')
    } catch (error) {
      expect(error).toBeInstanceOf(PresetAccountError)
      expect((error as PresetAccountError).code).toBe('INPUT_INVALID')
      expect(String(error)).not.toContain('synthetic')
    }
  })
})
