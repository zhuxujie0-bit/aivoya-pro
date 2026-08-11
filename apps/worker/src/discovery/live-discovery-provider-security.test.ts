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

  it.each([
    'review-secret%2fkey',
    'review-secret%2fkey&malformed=%',
    'review-secret%252fkey',
  ])('detects lowercase, malformed-neighbor, and double-encoded secrets: %s', (echo) => {
    expect(containsEncodedSecret({ nested: { echo } }, 'review-secret/key')).toBe(true)
  })

  it('detects an encoded Unicode secret without changing its text', () => {
    const secret = '审查-secret/密钥'
    const echo = encodeURIComponent(secret).replace(/%[0-9A-F]{2}/gu, (escape) => escape.toLowerCase())

    expect(containsEncodedSecret({ echo }, secret)).toBe(true)
    expect(containsEncodedSecret({ echo: '审查-secret/其他' }, secret)).toBe(false)
  })
})
