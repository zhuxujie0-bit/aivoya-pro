import { describe, expect, it } from 'vitest'

import {
  containsEncodedSecret,
  isCredentialLikeParameter,
} from './live-discovery-provider-security.js'

describe('live discovery provider security guards', () => {
  it.each(['api_token', 'session_token', 'api_secret', 'authorization', 'private-key'])(
    'recognizes credential-like query parameter %s',
    (key) => expect(isCredentialLikeParameter(key)).toBe(true),
  )

  it.each(['monkey', 'donkey', 'hockey'])(
    'does not mistake safe parameter %s for a credential',
    (key) => expect(isCredentialLikeParameter(key)).toBe(false),
  )

  it.each([
    ['key/with reserved+chars', 'key%2Fwith%20reserved%2Bchars'],
    ['key with spaces', 'key+with+spaces'],
  ])('detects a reversibly encoded nested secret: %s', (secret, echo) => {
    expect(containsEncodedSecret({ status: 'pending', nested: [{ echo }] }, secret)).toBe(true)
  })
})
