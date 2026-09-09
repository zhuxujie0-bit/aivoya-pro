import { describe, expect, it } from 'vitest'
import { isEquivalentSearchRedirect } from './navigation-redirect.js'

describe('isEquivalentSearchRedirect', () => {
  it('accepts a Google Images country redirect with the same query', () => {
    expect(isEquivalentSearchRedirect(
      'https://www.google.com/search?q=mosquito+killer+distributor&udm=2&hl=en',
      'https://www.google.com.hk/search?q=mosquito+killer+distributor&udm=2&hl=en&sei=abc',
      new Set(),
    )).toBe(true)
  })

  it('rejects a stale page, changed query, or non-Google lookalike', () => {
    const requested = 'https://www.google.com/search?q=mosquito+killer+distributor&udm=2&hl=en'
    expect(isEquivalentSearchRedirect(requested, 'https://www.google.com/maps/search/old', new Set())).toBe(false)
    expect(isEquivalentSearchRedirect(requested, 'https://www.google.com.hk/search?q=other&udm=2', new Set())).toBe(false)
    expect(isEquivalentSearchRedirect(requested, 'https://www.google.evil.com/search?q=mosquito+killer+distributor&udm=2', new Set())).toBe(false)
  })

  it('accepts equivalent Maps and Bing redirect completions', () => {
    expect(isEquivalentSearchRedirect(
      'https://www.google.com/maps/search/bug+zapper/@22.3,114.2,11z?hl=en',
      'https://www.google.com.hk/maps/search/bug+zapper/@22.3,114.2,11z?hl=en',
      new Set(),
    )).toBe(true)
    expect(isEquivalentSearchRedirect(
      'https://www.bing.com/search?q=fastener+distributor',
      'https://www.bing.com/search?q=fastener+distributor&form=QBLH',
      new Set(),
    )).toBe(true)
  })
})
