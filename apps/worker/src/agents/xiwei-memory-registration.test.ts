import { describe, expect, it } from 'vitest'

import { AgentMemoryRegistry, profileDigestFor } from './memory-profile-registry.js'
import {
  createXiweiMemoryRegistration,
  XIWEI_MEMORY_PROFILE_DIGEST,
  XIWEI_MEMORY_PROFILE_VERSION,
} from './xiwei-memory-registration.js'

describe('Xiwei memory registration', () => {
  it('declares an explicit digest-bearing Profile version checked at startup', () => {
    const registration = createXiweiMemoryRegistration({ loadCorrection: async () => null })

    expect(registration.profile.profileVersion).toBe(XIWEI_MEMORY_PROFILE_VERSION)
    expect(profileDigestFor(registration.profile)).toBe(XIWEI_MEMORY_PROFILE_DIGEST)
    expect(() => new AgentMemoryRegistry([
      registration,
    ], ['knowledge-evidence', 'run-journal-evidence'])).not.toThrow()
  })
})
