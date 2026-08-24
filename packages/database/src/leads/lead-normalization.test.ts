import { describe, expect, it } from 'vitest'
import {
  deterministicMatch,
  normalizeAddress,
  normalizeCompanyName,
  normalizeDomain,
  normalizeEmail,
  normalizePhone,
} from './lead-normalization.js'

describe('lead identity normalization', () => {
  it('canonicalizes public identity fields without inventing missing data', () => {
    expect(normalizeDomain('https://www.Example.de/kontakt?x=1')).toBe('example.de')
    expect(normalizeDomain('EXAMPLE.DE.')).toBe('example.de')
    expect(normalizeEmail(' SALES@Example.DE ')).toBe('sales@example.de')
    expect(normalizePhone('+49 (0) 711 123-456')).toBe('+49711123456')
    expect(normalizePhone('0711 / 123 456')).toBe('0711123456')
    expect(normalizeCompanyName('  Müller & Söhne GmbH  ')).toBe('muller and sohne gmbh')
    expect(normalizeAddress('Example-Straße 1, 70173 Stuttgart')).toBe('example straße 1 70173 stuttgart')
  })

  it('rejects domains and emails that cannot be canonical public identities', () => {
    expect(normalizeDomain('javascript:alert(1)')).toBeUndefined()
    expect(normalizeDomain('localhost')).toBeUndefined()
    expect(normalizeEmail('sales at example.de')).toBeUndefined()
    expect(normalizePhone('call us today')).toBeUndefined()
  })

  it('matches exact domains before weaker identity signals', () => {
    expect(deterministicMatch(
      {
        domain: 'example.de', placeIds: [], phones: ['+497111111'],
        normalizedName: 'example gmbh', normalizedAddress: 'old address',
      },
      {
        domain: 'example.de', placeIds: [], phones: ['+497112222'],
        normalizedName: 'renamed company', normalizedAddress: 'new address',
      },
    )).toBe('domain')
  })

  it('does not merge a shared phone when known addresses conflict', () => {
    expect(deterministicMatch(
      {
        placeIds: [], phones: ['+49711123456'], normalizedName: 'alpha gmbh',
        normalizedAddress: 'street 1 stuttgart',
      },
      {
        placeIds: [], phones: ['+49711123456'], normalizedName: 'beta gmbh',
        normalizedAddress: 'street 99 berlin',
      },
    )).toBeNull()
  })

  it('matches identical place ids, compatible phone geography, then exact name and address', () => {
    expect(deterministicMatch(
      { placeIds: ['google:one'], phones: [], normalizedName: 'a' },
      { placeIds: ['google:one'], phones: [], normalizedName: 'b' },
    )).toBe('place_id')

    expect(deterministicMatch(
      { placeIds: [], phones: ['+49711123456'], normalizedName: 'a', normalizedAddress: 'stuttgart' },
      { placeIds: [], phones: ['+49711123456'], normalizedName: 'b', normalizedAddress: 'stuttgart' },
    )).toBe('phone_geo')

    expect(deterministicMatch(
      { placeIds: [], phones: [], normalizedName: 'example gmbh', normalizedAddress: 'stuttgart 1' },
      { placeIds: [], phones: [], normalizedName: 'example gmbh', normalizedAddress: 'stuttgart 1' },
    )).toBe('name_address')
  })
})
