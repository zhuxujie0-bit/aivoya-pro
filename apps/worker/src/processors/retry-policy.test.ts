import { describe, expect, it } from 'vitest'
import { retryDelay } from './retry-policy.js'

describe('retryDelay', () => {
  it('uses exponential 1/2/4/8 second delays with bounded jitter', () => {
    expect([1, 2, 3, 4].map((attempt) => retryDelay(attempt, () => 0.5)))
      .toEqual([1_000, 2_000, 4_000, 8_000])
    expect(retryDelay(4, () => 0)).toBe(6_400)
    expect(retryDelay(4, () => 1)).toBe(9_600)
  })
})
