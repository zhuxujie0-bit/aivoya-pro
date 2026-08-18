import { describe, expect, it } from 'vitest'

import { EvidenceAuthorityRegistrationError, StaticEvidenceAuthorityRegistry } from './evidence-authority-registry.js'

describe('StaticEvidenceAuthorityRegistry', () => {
  const authority = (authorityId: string) => ({
    authorityId,
    verify: async () => ({ status: 'VERIFIED' as const }),
  })

  it('returns a registered Authority and exposes immutable IDs for Profile validation', () => {
    const registry = new StaticEvidenceAuthorityRegistry([authority('knowledge-evidence')])

    expect(registry.get('knowledge-evidence').authorityId).toBe('knowledge-evidence')
    expect(registry.authorityIds()).toEqual(['knowledge-evidence'])
    expect(Object.isFrozen(registry.authorityIds())).toBe(true)
  })

  it('fails startup on duplicate or unknown Authority IDs', () => {
    expect(() => new StaticEvidenceAuthorityRegistry([
      authority('knowledge-evidence'), authority('knowledge-evidence'),
    ])).toThrow(EvidenceAuthorityRegistrationError)
    const registry = new StaticEvidenceAuthorityRegistry([authority('knowledge-evidence')])
    expect(() => registry.get('unknown')).toThrow(EvidenceAuthorityRegistrationError)
  })
})
