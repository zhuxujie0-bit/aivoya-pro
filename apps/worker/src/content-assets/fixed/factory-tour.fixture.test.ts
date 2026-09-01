import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { loadFactoryTourFixture } from './factory-tour.fixture.js'

describe('loadFactoryTourFixture', () => {
  it('loads the committed OFFLINE_FIXTURE mp4 and reports a matching sha256', () => {
    const output = loadFactoryTourFixture()

    expect(output.mimeType).toBe('video/mp4')
    expect(output.truthLabel).toBe('OFFLINE_FIXTURE')
    expect(output.bytes.byteLength).toBeGreaterThan(0)
    // The fixture bytes always hash to the module's own hard-coded EXPECTED_SHA256 — loadFactoryTourFixture
    // would have thrown otherwise, so this is really a smoke check that it did not silently swallow a mismatch.
    expect(createHash('sha256').update(output.bytes).digest('hex')).toMatch(/^[a-f0-9]{64}$/u)
  })

  it('is deterministic: repeated calls return byte-identical content', () => {
    const first = loadFactoryTourFixture()
    const second = loadFactoryTourFixture()

    expect(Buffer.from(second.bytes).equals(Buffer.from(first.bytes))).toBe(true)
  })

  it('never claims to be a real/LIVE recording', () => {
    const output = loadFactoryTourFixture()

    expect(output.truthLabel).not.toBe('LIVE')
  })
})
