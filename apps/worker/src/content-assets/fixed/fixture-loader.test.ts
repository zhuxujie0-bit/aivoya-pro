import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { verifyFixtureDigest } from './fixture-loader.js'

describe('verifyFixtureDigest', () => {
  it('passes when the bytes match the expected sha256', () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5])
    const digest = createHash('sha256').update(bytes).digest('hex')

    expect(() => verifyFixtureDigest(bytes, digest, 'SHOULD_NOT_THROW')).not.toThrow()
  })

  it('fails closed when the bytes do not match the expected sha256', () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5])
    const wrongDigest = createHash('sha256').update(new Uint8Array([9, 9, 9])).digest('hex')

    expect(() => verifyFixtureDigest(bytes, wrongDigest, 'FIXTURE_DIGEST_MISMATCH'))
      .toThrow('FIXTURE_DIGEST_MISMATCH')
  })

  it('fails closed on a single corrupted byte, not just wholesale substitution', () => {
    const original = new Uint8Array([10, 20, 30, 40])
    const expected = createHash('sha256').update(original).digest('hex')
    const corrupted = new Uint8Array([10, 20, 31, 40])

    expect(() => verifyFixtureDigest(corrupted, expected, 'FIXTURE_DIGEST_MISMATCH'))
      .toThrow('FIXTURE_DIGEST_MISMATCH')
  })
})
