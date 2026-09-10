import { describe, expect, it } from 'vitest'

import { countryDisplayName, normalizeCountryIdentity } from './country-normalization'

describe('country normalization', () => {
  it.each(['DE', 'de', '德国', 'Germany', ' germany '])('maps %j to the same canonical country', (value) => {
    expect(normalizeCountryIdentity(value)).toEqual({ iso: 'DE', enName: 'Germany', zhName: '德国' })
  })

  it.each(['US', 'USA', 'U.S.A.', '美国', '美国合众国', 'United States', 'United States of America'])(
    'maps the US alias %j to one canonical key',
    (value) => expect(normalizeCountryIdentity(value)?.iso).toBe('US'),
  )

  it.each(['', '未知', 'ZZ', 'German supplier', 'Europe', 'Congo'])('does not guess an unknown country from %j', (value) => {
    expect(normalizeCountryIdentity(value)).toBeNull()
  })

  it('renders a canonical country in the active locale without changing its key', () => {
    expect(countryDisplayName('DE', 'zh')).toBe('德国')
    expect(countryDisplayName('DE', 'en')).toBe('Germany')
    expect(countryDisplayName('ZZ', 'zh')).toBe('ZZ')
  })
})
