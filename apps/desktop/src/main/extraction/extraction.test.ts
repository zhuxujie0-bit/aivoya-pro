import type { LeadCandidatePayload } from '@aivoya/contracts'
import { describe, expect, it } from 'vitest'
import { extractContacts, sanitizePhone } from './contact-extractor.js'
import { decideDuplicate } from './deduplicator.js'
import { rankOfficialSites } from './official-site-ranker.js'
import { prioritizedSameSiteLinks } from './site-crawl-policy.js'
import { SiteEnricher } from './site-enricher.js'
import type { BrowserHost } from '../automation/browser-host.js'

const now = '2026-08-12T08:00:00.000Z'

describe('official site and public contact extraction', () => {
  it('prefers a matching official domain over directories and social profiles', () => {
    const ranked = rankOfficialSites({
      name: 'Müller Stamping GmbH',
      listedWebsiteUrl: 'https://mueller-stamping.de/',
    }, [
      'https://www.linkedin.com/company/mueller-stamping',
      'https://industry-directory.test/mueller-stamping',
      'https://mueller-stamping.de/',
    ])
    expect(ranked[0]).toMatchObject({
      url: 'https://mueller-stamping.de/',
      classification: 'probable_official',
    })
  })

  it('extracts public contacts with field-level evidence', () => {
    const result = extractContacts({
      url: 'https://example.de/kontakt',
      title: 'Kontakt | Example GmbH',
      visibleText: 'Example GmbH Hauptstraße 1 Stuttgart Tel +49 711 123456',
      links: [
        { href: 'mailto:sales@example.de', text: 'sales@example.de' },
        { href: 'tel:+49711123456', text: '+49 711 123456' },
        { href: 'https://www.linkedin.com/company/example', text: 'LinkedIn' },
      ],
      jsonLd: [],
      collectedAt: now,
    })

    expect(result.contacts).toContainEqual(expect.objectContaining({ kind: 'email', value: 'sales@example.de' }))
    expect(result.evidence.find((item) => item.field === 'email')).toMatchObject({
      sourceUrl: 'https://example.de/kontakt', method: 'mailto',
    })
    expect(result.contacts).toContainEqual(expect.objectContaining({ kind: 'phone', normalizedValue: '+49711123456' }))
  })

  it('extracts cfemail-decoded, obfuscated and whatsapp contacts', () => {
    const result = extractContacts({
      url: 'https://example.com/',
      title: 'Example',
      visibleText: 'Reach us at info [at] acme-industries [dot] de or sales(at)acme-industries(dot)de anytime',
      links: [
        { href: 'https://api.whatsapp.com/send?phone=18473068762', text: 'WhatsApp' },
      ],
      jsonLd: [],
      cfEmails: ['hidden@acme-industries.de'],
      collectedAt: now,
    })
    expect(result.contacts).toContainEqual(expect.objectContaining({ kind: 'email', value: 'hidden@acme-industries.de' }))
    expect(result.contacts).toContainEqual(expect.objectContaining({ kind: 'email', value: 'info@acme-industries.de' }))
    expect(result.contacts).toContainEqual(expect.objectContaining({ kind: 'email', value: 'sales@acme-industries.de' }))
    expect(result.contacts).toContainEqual(expect.objectContaining({ kind: 'whatsapp' }))
  })

  it('rejects rating and review-count noise as phone numbers', () => {    const result = extractContacts({
      url: 'https://www.google.com/maps/place/example',
      title: 'Example GmbH - Google Maps',
      visibleText: 'Example GmbH 4.9 49 reviews 5 4 3 2 1 4.9 49 Tel +49 711 7826798',
      links: [],
      jsonLd: [],
      collectedAt: now,
    })
    const phones = result.contacts.filter(({ kind }) => kind === 'phone')
    expect(phones).toHaveLength(1)
    expect(phones[0]).toMatchObject({ normalizedValue: '+497117826798' })
  })

  it('resolves a maps place page to the official website before enrichment', async () => {
    const input = candidate({
      websiteUrl: 'https://www.google.com/maps/place/Example-GmbH/data=!4m7',
      sources: [{
        sourceId: crypto.randomUUID(), provider: 'google_maps',
        sourceUrl: 'https://www.google.com/maps/search/fastener+stuttgart',
        pageTitle: 'Maps', collectedAt: now,
      }],
    })
    const browser = {
      allowDiscoveredUrl: () => undefined,
      allowDiscoveredOrigin: () => undefined,
      navigate: async () => undefined,
      mapsPlaceDetails: async () => ({
        websiteUrl: 'https://example.de/', phone: '+49 711 123456', address: 'Hauptstraße 1, Stuttgart',
      }),
      publicPage: async () => ({
        url: 'https://example.de/', title: 'Example GmbH', collectedAt: now, jsonLd: [],
        visibleText: 'Example GmbH fastener distributor',
        links: [{ href: 'mailto:info@example.de', text: 'info@example.de' }],
      }),
    } as unknown as BrowserHost
    const enricher = new SiteEnricher(browser, async () => undefined)

    const result = await enricher.enrich(input)

    expect(result.status).toBe('completed')
    expect(result.candidate.websiteUrl).toBe('https://example.de/')
    expect(result.candidate.primaryDomain).toBe('example.de')
    expect(result.candidate.contacts).toContainEqual(expect.objectContaining({ kind: 'phone', normalizedValue: '+49711123456' }))
    expect(result.candidate.contacts).toContainEqual(expect.objectContaining({ kind: 'email', value: 'info@example.de' }))
  })

  it('crawls only prioritized HTTPS pages on the same site', () => {
    expect(prioritizedSameSiteLinks('https://www.example.de/', [
      { href: 'https://example.de/kontakt', text: 'Kontakt' },
      { href: 'https://evil.test/contact', text: 'Contact' },
      { href: 'http://example.de/impressum', text: 'Impressum' },
      { href: 'https://example.de/products', text: 'Products' },
    ])).toEqual(['https://example.de/kontakt'])
  })

  it('preserves the search candidate when official-site enrichment times out', async () => {
    const input = candidate({
      websiteUrl: 'https://example.de/',
      primaryDomain: 'example.de',
      sources: [{
        sourceId: crypto.randomUUID(), provider: 'google_search',
        sourceUrl: 'https://www.google.com/search?q=example',
        pageTitle: 'Results', collectedAt: now,
      }],
    })
    const browser = {
      allowDiscoveredUrl: () => undefined,
      allowDiscoveredOrigin: () => undefined,
      navigate: () => new Promise<void>(() => undefined),
      publicPage: () => { throw new Error('not reached') },
    } as unknown as BrowserHost
    const enricher = new SiteEnricher(browser, async () => undefined)

    const result = await enricher.enrich(input)

    expect(result.status).toBe('timed_out')
    expect(result.candidate).toEqual(input)
  })
})

describe('deterministic duplicate decisions', () => {
  it('auto-merges exact domains but leaves weak name similarity for review', () => {
    expect(decideDuplicate(candidate({ primaryDomain: 'example.de' }), candidate({ primaryDomain: 'example.de' })).kind)
      .toBe('auto_merge')
    expect(decideDuplicate(candidate({ displayName: 'Muller Stamping GmbH' }), candidate({ displayName: 'Mueller Stamping AG' })).kind)
      .toBe('possible_duplicate')
  })
})

function candidate(patch: Partial<LeadCandidatePayload> = {}): LeadCandidatePayload {
  return {
    candidateId: crypto.randomUUID(), displayName: 'Example GmbH', companyRoles: ['buyer'],
    contacts: [], externalIdentities: [], sources: [], evidence: [], confidence: 0.6,
    ...patch,
  }
}

describe('sanitizePhone data cleaning', () => {
  it('rejects year ranges, dates, part numbers, address fragments, and coordinates', () => {
    const junk = ['2004-2005)', '2016-2020 2', '07/14/2026', '5000/4000', '99021/22784',
      '130 10-24', '110 91522', '18 32758', '54.27444840443618', '10.15139102646306']
    for (const value of junk) expect(sanitizePhone(value, 'visible_text'), value).toBeNull()
  })

  it('keeps and normalizes real phone numbers, collapsing whitespace', () => {
    expect(sanitizePhone('\n+49 711 5188660', 'map_field')?.normalizedValue).toBe('+497115188660')
    expect(sanitizePhone('0621 3905 1000', 'visible_text')?.value).toBe('0621 3905 1000')
    expect(sanitizePhone('+49 (0) 461 5808-2000', 'tel')?.normalizedValue).toBe('+4946158082000')
    expect(sanitizePhone('(909) 390-9992', 'tel')?.normalizedValue).toBe('9093909992')
  })
})
