import type { LeadCandidatePayload } from '@aivoya/contracts'
import { describe, expect, it } from 'vitest'
import { dropRedundantCompanyProfiles, extractContacts, regionFromCountryName, regionFromUrl, sanitizePhone } from './contact-extractor.js'
import type { CountryCode } from 'libphonenumber-js'
import { decideDuplicate } from './deduplicator.js'
import { isExcludedHost, looksLikeListicle, rankOfficialSites } from './official-site-ranker.js'
import { prioritizedSameSiteLinks } from './site-crawl-policy.js'
import { registrableDomain, sameRegistrableDomain } from './registrable-domain.js'
import { dedupeForImport } from '../storage/import-batch.js'
import { betterDisplayName, cleanCompanyName, looksLikeGarbageName, looksLikeProductTitle, looksLikeTagline, nameFromDomain, officialDisplayName, brandFromTitle } from './company-name.js'
import { isMapsListingUrl } from './maps-listing.js'
import { frontageMentionsProduct, hasEvidenceToExclude } from './industry-relevance.js'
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

  // 真实事故：samstores.com 命中的是商品详情页，那一页页脚没有 contact/about 链接，
  // 于是一条联系方式都没抓到——而它首页上邮箱、电话、社媒全都有。
  // 首页是命中率最稳的一页，必须排在最前面，不能只靠当前页里恰好有没有那几个词。
  it('always visits the site root first when the hit was a deep page', () => {
    expect(prioritizedSameSiteLinks('https://www.samstores.com/product-palone-mws-035-electric-insect-killer', [
      { href: '/product-other', text: 'Other product' },
      { href: '/about-us', text: 'About Us' },
    ])).toEqual([
      'https://www.samstores.com/',
      'https://www.samstores.com/about-us',
    ])
  })

  it('does not queue the root twice when the hit already is the root', () => {
    expect(prioritizedSameSiteLinks('https://www.example.de/', [
      { href: 'https://example.de/kontakt', text: 'Kontakt' },
    ])).toEqual(['https://example.de/kontakt'])
  })

  it('also queues the apex when the hit is on a store subdomain', () => {
    // shop./us./store. 这类子域常常不放公司联系方式，主站才放。
    expect(prioritizedSameSiteLinks('https://shop.naturalwaterscapes.com/products/skeeter', []))
      .toEqual(['https://shop.naturalwaterscapes.com/', 'https://naturalwaterscapes.com/'])
  })

  it('does not add an apex for www or for a bare two-label host', () => {
    expect(prioritizedSameSiteLinks('https://www.example.de/a', [])).toEqual(['https://www.example.de/'])
    expect(prioritizedSameSiteLinks('https://example.de/a', [])).toEqual(['https://example.de/'])
  })

  it('keeps three labels for two-part suffixes like co.uk', () => {
    expect(prioritizedSameSiteLinks('https://shop.example.co.uk/a', []))
      .toEqual(['https://shop.example.co.uk/', 'https://example.co.uk/'])
  })

  it.each([
    ['/support', 'Support'],
    ['/customer-service', 'Customer Service'],
    ['/get-in-touch', 'Get in touch'],
    ['/contatti', 'Contatti'],
    ['/contacto', 'Contacto'],
    ['/nous-contacter', 'Nous contacter'],
    ['/imprint', 'Imprint'],
  ])('recognises %s as a contact-bearing page', (path, text) => {
    // 此前的关键词只有 contact|kontakt|about|company|legal|impressum 那一组，
    // 上面这些同样常见的写法全部漏掉，对应站点一条联系方式都抓不到。
    expect(prioritizedSameSiteLinks('https://example.com/product/1', [{ href: path, text }]))
      .toContain(`https://example.com${path}`)
  })

  it('ranks a real contact page above a privacy page', () => {
    // 隐私/条款页按法规通常也写公司邮箱，但常常只有 privacy@，只当兜底。
    const [first] = prioritizedSameSiteLinks('https://example.com/product/1', [
      { href: '/privacy', text: 'Privacy Policy' },
      { href: '/contact', text: 'Contact' },
    ]).filter((url) => url !== 'https://example.com/')
    expect(first).toBe('https://example.com/contact')
  })

  it('collapses query strings so one contact page does not eat the page budget', () => {
    expect(prioritizedSameSiteLinks('https://example.com/product/1', [
      { href: '/contact?lang=en', text: 'Contact' },
      { href: '/contact?utm_source=footer', text: 'Contact' },
    ])).toEqual(['https://example.com/', 'https://example.com/contact'])
  })

  it('uses the official domain when a crawled page has an empty title', async () => {
    const input = candidate({
      websiteUrl: 'https://example.de/',
      primaryDomain: 'example.de',
      sources: [{
        sourceId: crypto.randomUUID(), provider: 'google_search',
        sourceUrl: 'https://example.de/', pageTitle: 'Google result', collectedAt: now,
      }],
    })
    const browser = {
      allowDiscoveredUrl: () => undefined,
      allowDiscoveredOrigin: () => undefined,
      navigate: async () => undefined,
      publicPage: async () => ({
        url: 'https://example.de/contact', title: '', collectedAt: now,
        visibleText: 'Email sales@example.de', links: [], jsonLd: [],
      }),
    } as unknown as BrowserHost

    const result = await new SiteEnricher(browser, async () => undefined).enrich(input)

    expect(result.status).toBe('completed')
    expect(result.candidate.sources.at(-1)?.pageTitle).toBe('example.de')
    expect(result.candidate.evidence.every(({ pageTitle }) => pageTitle.length > 0)).toBe(true)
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
    // 国内写法必须给地区才解析得出来——这正是“适配不同地区”的含义。
    expect(sanitizePhone('0621 3905 1000', 'visible_text', 'DE')?.normalizedValue).toBe('+4962139051000')
    expect(sanitizePhone('+49 (0) 461 5808-2000', 'tel')?.normalizedValue).toBe('+4946158082000')
    expect(sanitizePhone('(909) 390-9992', 'tel')?.normalizedValue).toBe('+19093909992')
  })
})

describe('region-aware phone cleaning', () => {
  it('parses national formats for each region', () => {
    const cases: readonly [string, CountryCode, string][] = [
      ['(02) 9771 2411', 'AU', '+61297712411'],
      ['0711 5188660', 'DE', '+4971151886 60'.replace(' ', '')],
      ['400-820-8888', 'CN', '+864008208888'],
      ['020 7946 0958', 'GB', '+442079460958'],
      ['03-1234-5678', 'JP', '+81312345678'],
      ['022 3456 7890', 'IN', '+912234567890'],
    ]
    for (const [raw, region, expected] of cases) {
      expect(sanitizePhone(raw, 'visible_text', region)?.normalizedValue, raw).toBe(expected)
    }
  })

  it('rejects the malformed numbers seen in real collection', () => {
    // 取自 keatsmfg.com 的真实抓取结果：+1 后多一位、以及 12 位无国家码的碎片。
    expect(sanitizePhone('+180053287634', 'visible_text', 'US')).toBeNull()
    expect(sanitizePhone('524423481939', 'visible_text', 'US')).toBeNull()
  })

  it('collapses one number written several ways into a single E.164 key', () => {
    const forms = ['847-520-1133', '8475201133', '+1 847 520 1133', '(847) 520.1133']
    const keys = new Set(forms.map((raw) => sanitizePhone(raw, 'visible_text', 'US')?.normalizedValue))
    expect(keys).toEqual(new Set(['+18475201133']))
  })

  it('derives the region from the company website ccTLD', () => {
    expect(regionFromUrl('https://harringtonindustries.com.au/contact')).toBe('AU')
    expect(regionFromUrl('https://example.de/impressum')).toBe('DE')
    expect(regionFromUrl('https://keatsmfg.com/')).toBeUndefined()
  })

  it('maps the plan target country name to an ISO region', () => {
    expect(regionFromCountryName('Australia')).toBe('AU')
    expect(regionFromCountryName('Germany')).toBe('DE')
    expect(regionFromCountryName('德国')).toBe('DE')
    expect(regionFromCountryName(undefined)).toBeUndefined()
  })
})

describe('search-path official site precision', () => {
  // 目录站/社媒/维基永远不是企业官网。此前它们只被扣 90 分，而“来源列出的官网”加 100 分，
  // 净得 10 分正好压在 possible_official 门槛上，等于黑名单从未生效。
  it('never classifies social, wiki or directory hosts as official, even when listed as the source website', () => {
    for (const url of [
      'https://en.wikipedia.org/wiki/Foo_Stamping',
      'https://www.linkedin.com/company/foo-stamping',
      'https://www.facebook.com/foostamping',
      'https://www.europages.co.uk/foo-stamping.html',
      'https://www.alibaba.com/company/foo-stamping.html',
    ]) {
      // 三种加分信号都给满，排除名单仍必须硬否决——candidate_own_link 是为了让搜索路径
      // 在公司名是占位词时仍能爬到自己的链接而加的，不能反过来把目录站放进来。
      const [top] = rankOfficialSites(
        { name: 'Foo Stamping Ltd', listedWebsiteUrl: url, ownWebsiteUrl: url },
        [url],
      )
      expect(top?.classification, url).toBe('directory_or_profile')
      expect(top?.reasons, url).toContain('excluded_host')
    }
  })

  it('still promotes a real official site that the map panel listed', () => {
    const [top] = rankOfficialSites(
      { name: 'Foo Stamping Ltd', listedWebsiteUrl: 'https://foostamping.com/' },
      ['https://foostamping.com/'],
    )
    expect(top).toMatchObject({ classification: 'probable_official' })
  })

  // 搜索路径下候选的 websiteUrl 只是“某条搜索结果的链接”，不带任何官网权威性。
  it('does not enrich a search candidate whose only link is a wiki page', async () => {
    const input = candidate({
      displayName: 'Foo Stamping Ltd - Wikipedia',
      websiteUrl: 'https://en.wikipedia.org/wiki/Foo_Stamping',
      sources: [{
        sourceId: crypto.randomUUID(), provider: 'google_search',
        sourceUrl: 'https://en.wikipedia.org/wiki/Foo_Stamping',
        pageTitle: 'Foo Stamping Ltd - Wikipedia', collectedAt: now,
      }],
    })
    const browser = {
      allowDiscoveredUrl: () => undefined,
      allowDiscoveredOrigin: () => undefined,
      navigate: async () => { throw new Error('wiki page must not be crawled as an official site') },
      publicPage: async () => { throw new Error('wiki page must not be crawled as an official site') },
    } as unknown as BrowserHost

    const result = await new SiteEnricher(browser, async () => undefined).enrich(input)

    expect(result.status).toBe('no_site')
  })

  // JSON-LD 的 name 字段遍布面包屑、导航、产品列表，取第一个会得到 "About"/"Wiki" 这类词。
  it('takes company names only from organization-typed JSON-LD nodes', () => {
    const result = extractContacts({
      url: 'https://foostamping.com/about',
      title: 'About us',
      visibleText: 'Foo Stamping Ltd precision metal stamping',
      links: [],
      jsonLd: [
        { '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', name: 'Home' }, { '@type': 'ListItem', name: 'About' },
        ] },
        { '@type': 'Organization', name: 'Foo Stamping Ltd', email: 'info@foostamping.com' },
      ],
      collectedAt: now,
    })

    expect(result.companyNames).toEqual(['Foo Stamping Ltd'])
    expect(result.contacts).toContainEqual(expect.objectContaining({ kind: 'email', value: 'info@foostamping.com' }))
  })

  // 名字在最不可靠的环节（搜索结果锚文本）被定下来后，此前任何更可靠的来源都无权修正它。
  it('upgrades a placeholder display name once the official site is crawled', async () => {
    const input = candidate({
      displayName: 'About us',
      websiteUrl: 'https://foostamping.com/',
      primaryDomain: 'foostamping.com',
      sources: [{
        sourceId: crypto.randomUUID(), provider: 'google_search',
        sourceUrl: 'https://foostamping.com/', pageTitle: 'About us', collectedAt: now,
      }],
    })
    const browser = {
      allowDiscoveredUrl: () => undefined,
      allowDiscoveredOrigin: () => undefined,
      navigate: async () => undefined,
      publicPage: async () => ({
        url: 'https://foostamping.com/', title: 'Foo Stamping Ltd', collectedAt: now,
        visibleText: 'Foo Stamping Ltd precision metal stamping',
        links: [{ href: 'mailto:info@foostamping.com', text: 'info@foostamping.com' }],
        jsonLd: [{ '@type': 'Organization', name: 'Foo Stamping Ltd' }],
      }),
    } as unknown as BrowserHost

    const result = await new SiteEnricher(browser, async () => undefined).enrich(input)

    expect(result.status).toBe('completed')
    expect(result.candidate.displayName).toBe('Foo Stamping Ltd')
  })
})

describe('social profile extraction coverage', () => {
  // 现场反馈：页面上明明有社媒图标，一条都抓不到。根因是 http:// 链接在社媒判定之前
  // 就被无条件丢弃，以及域名匹配写死了 .com。
  it('captures http-only and country-tld social links', () => {
    const result = extractContacts({
      url: 'https://foostamping.com/',
      title: 'Foo Stamping Ltd',
      visibleText: 'Follow us',
      links: [
        { href: 'http://www.facebook.com/foostamping', text: 'Facebook' },
        { href: 'http://linkedin.com/company/foo-stamping', text: 'LinkedIn' },
        { href: 'https://www.pinterest.de/foostamping', text: 'Pinterest' },
        { href: 'https://fb.me/foostamping', text: 'fb' },
        { href: 'https://wa.me/4915112345678', text: 'WhatsApp' },
      ],
      jsonLd: [],
      collectedAt: now,
    })

    const kinds = result.contacts.map(({ kind }) => kind)
    expect(kinds).toContain('facebook')
    expect(kinds).toContain('linkedin')
    expect(kinds).toContain('pinterest')
    expect(kinds).toContain('whatsapp')
    // http 链接必须升级成 https 后再入库，而不是原样保留
    expect(result.contacts.every(({ value }) => !value.startsWith('http://'))).toBe(true)
  })

  it('still rejects share-intent links that are not the company account', () => {
    const result = extractContacts({
      url: 'https://foostamping.com/',
      title: 'Foo Stamping Ltd',
      visibleText: '',
      links: [
        { href: 'http://www.facebook.com/sharer/sharer.php?u=https://foostamping.com', text: 'Share' },
        { href: 'https://twitter.com/intent/tweet?url=https://foostamping.com', text: 'Tweet' },
      ],
      jsonLd: [],
      collectedAt: now,
    })

    expect(result.contacts.filter(({ kind }) => kind === 'facebook' || kind === 'x')).toEqual([])
  })
})

describe('company-like result filtering (2026-08-25 真实采集样本)', () => {
  // 下列样本取自 "汽车冲压件 / 澳大利亚 / 找采购商" 的真实一轮采集。
  const realCompanies = [
    ['Metal Stamping Parts | Prototype & Manufacturing', 'https://formero.com.au/'],
    ['Auto Parts by Australia Metal Stampings', 'https://australiametalstamping.com/'],
    ['Precision Components Beverley South Australia', 'https://precisioncomponents.com.au/'],
    ['Custom metal stamping and pressing', 'https://nationalindustries.com.au/'],
    ['Toolmaking & Metal Stamping - DD Smith', 'https://ddsmith.com.au/'],
    ['The Metal Pressing and Steel Stamping Professionals', 'https://harringtonindustries.com.au/'],
  ] as const
  const noise = [
    ['Precision Metal Stamping Australia Pty Ltd', 'https://au.linkedin.com/company/x'],
    ['Top 100 Metal Stamping Companies in Australia', 'https://ensun.io/search/x'],
    ['Top 14 Metal Stamping Manufacturers in the World', 'https://www.imarcgroup.com/x'],
    ['Pressed Components Importers', 'https://www.exporthub.com/x'],
  ] as const

  it('keeps every real company site', () => {
    for (const [, url] of realCompanies) expect(isExcludedHost(url), url).toBe(false)
    for (const [name] of realCompanies) expect(looksLikeListicle(name), name).toBe(false)
  })

  it('rejects social profiles and B2B directories by host', () => {
    for (const [, url] of noise.filter(([, u]) => !u.includes('imarcgroup') === false || true)) {
      if (url.includes('linkedin') || url.includes('ensun') || url.includes('exporthub') || url.includes('imarcgroup')) {
        expect(isExcludedHost(url), url).toBe(true)
      }
    }
  })

  it('rejects listicle pages that describe companies but are not one', () => {
    expect(looksLikeListicle('Top 100 Metal Stamping Companies in Australia')).toBe(true)
    expect(looksLikeListicle('Top Stamping Manufacturers and Suppliers in China')).toBe(true)
    expect(looksLikeListicle('Best 10 Sheet Metal Fabricators')).toBe(true)
    expect(looksLikeListicle('List of Metal Stamping Companies')).toBe(true)
    expect(looksLikeListicle('The 10 Best Fastener Manufacturers in Germany 2026')).toBe(true)
    expect(looksLikeListicle('Leading Fastener Factory List in Germany 2025')).toBe(true)
    // 真实公司名不能误伤
    expect(looksLikeListicle('Topcast Engineering Pty Ltd')).toBe(false)
    expect(looksLikeListicle('Best Bar Reinforcements')).toBe(false)
  })

  it('rejects the observed Fasten.it supplier directory without excluding normal company domains', () => {
    expect(isExcludedHost('https://fasten.it/en/search/suppliers/783')).toBe(true)
    expect(isExcludedHost('https://robustspecialmetals.example/fasteners')).toBe(false)
  })
})

describe('social profile canonicalisation (真实抓取样本)', () => {
  const social = (href: string) => extractContacts({
    url: 'https://keatsmfg.com/', title: 'Keats', visibleText: '',
    links: [{ href, text: 'social' }], jsonLd: [], collectedAt: now,
  }).contacts

  it('rejects LinkedIn shareArticle links that the old rule let through', () => {
    // 旧规则是 /share(?:[/?]|$)，要求 share 后紧跟分隔符，shareArticle 整个漏过去，
    // 真实采集里一家公司因此被塞进 5 条分享链接。
    expect(social('https://www.linkedin.com/shareArticle?mini=true&url=https%3a%2f%2fx.com&title=t')).toEqual([])
    expect(social('https://www.facebook.com/sharer/sharer.php?u=https://x.com')).toEqual([])
    expect(social('https://www.linkedin.com/share-offsite/?url=https://x.com')).toEqual([])
  })

  it('collapses tracking params so one account is one record', () => {
    const a = social('https://www.linkedin.com/company/keats-manufacturing-co-?trk=tyah?trk=tyah')[0]
    const b = social('https://www.linkedin.com/company/keats-manufacturing-co-/about/')[0]
    expect(a?.normalizedValue).toBe('https://linkedin.com/company/keats-manufacturing-co-')
    expect(b?.normalizedValue).toBe(a?.normalizedValue)
    // 原始链接保留，便于人工核对
    expect(a?.value).toContain('trk=tyah')
  })

  it('keeps YouTube channels but drops individual videos', () => {
    expect(social('https://www.youtube.com/@arandatooling4435')[0]?.kind).toBe('youtube')
    expect(social('https://www.youtube.com/channel/UCkV8FBaVp4BjSAT09Au6NgA/videos')[0]?.normalizedValue)
      .toBe('https://youtube.com/channel/UCkV8FBaVp4BjSAT09Au6NgA')
    expect(social('https://www.youtube.com/watch?v=GekxyPq_Co8')).toEqual([])
  })

  it('keeps the facebook numeric profile id that lives in the query string', () => {
    expect(social('https://www.facebook.com/profile.php?id=61550123456789')[0]?.normalizedValue)
      .toBe('https://facebook.com/profile.php?id=61550123456789')
  })

  it('keeps the whatsapp phone number that lives in the query string', () => {
    const wa = social('https://api.whatsapp.com/send?phone=18473068762')[0]
    expect(wa?.kind).toBe('whatsapp')
    expect(wa?.normalizedValue).toContain('phone=18473068762')
  })
})

describe('LinkedIn numeric-id vs slug (真实样本 keatsmfg.com)', () => {
  const linkedin = (value: string) => ({ kind: 'linkedin' as const, value, normalizedValue: value })

  it('keeps the readable slug and drops the numeric duplicate', () => {
    const kept = dropRedundantCompanyProfiles([
      linkedin('https://linkedin.com/company/2335483'),
      linkedin('https://linkedin.com/company/keats-manufacturing-co-'),
    ])
    expect(kept.map(({ normalizedValue }) => normalizedValue))
      .toEqual(['https://linkedin.com/company/keats-manufacturing-co-'])
  })

  it('keeps the numeric company page when only a personal profile exists', () => {
    // /in/<人名> 是个人主页，不是公司页的等价形式，不能拿它顶替。
    const kept = dropRedundantCompanyProfiles([
      linkedin('https://linkedin.com/company/2335483'),
      linkedin('https://linkedin.com/in/john-doe'),
    ])
    expect(kept).toHaveLength(2)
  })

  it('leaves other platforms untouched', () => {
    const contacts = [
      { kind: 'facebook' as const, value: 'https://facebook.com/123', normalizedValue: 'https://facebook.com/123' },
    ]
    expect(dropRedundantCompanyProfiles(contacts)).toEqual(contacts)
  })
})

describe('registrable domain dedup (真实样本)', () => {
  it('treats a subdomain and its parent as one company', () => {
    // 真实采集里 au.australiametalstamping.com 与 australiametalstamping.com 各占一条候选。
    expect(registrableDomain('au.australiametalstamping.com')).toBe('australiametalstamping.com')
    expect(sameRegistrableDomain('au.australiametalstamping.com', 'australiametalstamping.com')).toBe(true)
  })

  it('never collapses distinct companies that share a multi-part public suffix', () => {
    // 取末两段会把 harringtonindustries.com.au 退化成 com.au，
    // 让所有澳洲企业互相判成同一家——这是必须守住的底线。
    expect(registrableDomain('harringtonindustries.com.au')).toBe('harringtonindustries.com.au')
    expect(registrableDomain('www.ddsmith.com.au')).toBe('ddsmith.com.au')
    expect(sameRegistrableDomain('harringtonindustries.com.au', 'ddsmith.com.au')).toBe(false)
    expect(sameRegistrableDomain('foo.co.uk', 'bar.co.uk')).toBe(false)
    expect(sameRegistrableDomain('shop.foo.co.uk', 'foo.co.uk')).toBe(true)
  })
})

describe('placeholder company names (真实库中的脏数据)', () => {
  it('recognises search-engine tab labels and link-button text', () => {
    // 真实库里 Web / News / Maps / Books / Images / Videos / Forums / Shopping / AI Mode
    // 被整排采成了“企业”——它们是 Google 结果页顶部的类型标签栏。
    for (const name of ['Web', 'News', 'Maps', 'Books', 'Images', 'Videos',
      'Forums', 'Shopping', 'AI Mode', 'Website', '网站', '更多']) {
      expect(looksLikeGarbageName(name), name).toBe(true)
    }
  })

  it('never flags a real company name', () => {
    // 含通用词的真实公司名必须活下来。
    for (const name of ['Orkin', 'Dillons', 'Testbook', "Tim's AC", 'MAHLE GmbH',
      'Tires Plus', 'ASKAPARTS', 'BRracing', 'JRP Online',
      'Website Design Co', 'Central Steel', 'News Corp Australia']) {
      expect(looksLikeGarbageName(name), name).toBe(false)
    }
  })

  it('recovers the real name from the crawled page title', () => {
    // 真实案例：显示名 "Website"，官网 chicago-tire-mccook.com，
    // 来源页面标题里明明写着 Chicago Tire MCCook。
    expect(betterDisplayName('Website', ['Chicago Tire MCCook'])).toBe('Chicago Tire MCCook')
  })

  it('falls back to a readable name derived from the domain', () => {
    expect(nameFromDomain('chicago-tire-mccook.com')).toBe('Chicago Tire Mccook')
    expect(nameFromDomain('harringtonindustries.com.au')).toBe('Harringtonindustries')
    expect(nameFromDomain(undefined)).toBeUndefined()
  })
})

describe('multi-line product-title names (真实入库样本)', () => {
  it('keeps only the site/company line', () => {
    // 全部取自桌面库，此前整串写进了 Postgres 的 display_name。
    const cases: readonly [string, string][] = [
      ['Simple Treasures for sale\nVictoria Secret Bombshell Wildflower Eau De Parfume 3.4 fl ...\nIn stock',
        'Simple Treasures for sale'],
      ['Asab Perú – Asesores y Abastecedores E.I.R.L.\nSOLVENTE DIELÉCTRICO ASAB-35 (NO CLORADO) – Asab Perú',
        'Asab Perú – Asesores y Abastecedores E.I.R.L.'],
      ['mond trade\nAuto Parts & Accessories – mondtrade.co', 'mond trade'],
      ['Protect My Iron\nPowertrain Extended Warranty Coverage | Protect My Iron', 'Protect My Iron'],
      ["Mary's Kitchen Towels\nCanvas Tote Bag Buyer's Guide — All 18 Styles\nMary's", "Mary's Kitchen Towels"],
      ['Everything Promo\nPromotional Natural Cotton Canvas Tote Bags Shopping bags ...\nIn stock',
        'Everything Promo'],
    ]
    for (const [raw, expected] of cases) expect(cleanCompanyName(raw), raw.split('\n')[0]).toBe(expected)
  })

  it('leaves single-line names untouched', () => {
    for (const name of ['Klara Seating GmbH ( Klara Seats)', 'Harrington Industries', 'MAHLE GmbH']) {
      expect(cleanCompanyName(name), name).toBe(name)
    }
  })
})

describe('import batch same-domain dedup (真实冲突样本)', () => {
  const make = (domain: string | undefined, contacts: number): LeadCandidatePayload => ({
    candidateId: crypto.randomUUID(),
    displayName: `Store ${domain ?? 'none'} ${contacts}`,
    companyRoles: ['buyer'],
    contacts: Array.from({ length: contacts }, (_, index) => ({
      kind: 'phone' as const, value: `+1847520${1000 + index}`, normalizedValue: `+1847520${1000 + index}`,
    })),
    externalIdentities: [], sources: [], evidence: [], confidence: 0.8,
    ...(domain ? { primaryDomain: domain } : {}),
  })

  it('collapses chain stores that resolve to one domain', () => {
    // 真实冲突：doitbest.com ×4、tractorsupply.com ×3 —— 同一连锁的多家门店，
    // 服务端 (tenant_id, primary_domain) 部分唯一索引只允许一条。
    const result = dedupeForImport([
      make('doitbest.com', 2), make('doitbest.com', 5), make('doitbest.com', 1),
      make('tractorsupply.com', 3), make('tractorsupply.com', 1),
      make('unique.com.au', 4),
    ])
    expect(result.candidates).toHaveLength(3)
    expect(result.merged).toBe(3)
    // 联系方式最全的那条作为主体，不能丢数据
    const doit = result.candidates.find(({ primaryDomain }) => primaryDomain === 'doitbest.com')
    expect(doit!.contacts.length).toBeGreaterThanOrEqual(5)
  })

  it('treats a subdomain as the same company', () => {
    const result = dedupeForImport([make('australiametalstamping.com', 2), make('au.australiametalstamping.com', 1)])
    expect(result.candidates).toHaveLength(1)
  })

  it('keeps every candidate that has no domain', () => {
    const result = dedupeForImport([make(undefined, 1), make(undefined, 2), make('x.com.au', 1)])
    expect(result.candidates).toHaveLength(3)
    expect(result.merged).toBe(0)
  })
})

describe('大型零售商排除', () => {
  // 2026-09-02 真实采集：tesco.com / dollargeneral.com 进了候选列表。
  // 它们确实在卖这些产品，所以既不是目录站（躲过域名黑名单），
  // 相关性判定也常认为「卖灭蚊灯的」就是相关的——但客服邮箱发过去毫无意义。
  it.each([
    'https://www.tesco.com/groceries/en-GB/products/123',
    'https://www.dollargeneral.com/p/insect-killer',
    'https://www.target.com/p/bug-zapper/-/A-123',
    'https://www.costco.com/mosquito-trap.product.100.html',
    'https://www.walmart.com/ip/Flying-Insect-Killer/123',
    'https://www.homedepot.com/p/Flowtron-Mosquito-Killer/100326059',
    'https://www.aliexpress.com/item/123.html',
    'https://shopee.sg/mosquito-killer-i.123',
  ])('把 %s 判为排除域名', (url) => {
    expect(isExcludedHost(url)).toBe(true)
  })

  it('不误伤真实的品牌官网', () => {
    // 这些是这一轮真实采到的目标企业，绝不能被上面的规则连坐。
    for (const url of [
      'https://flowtron.com/',
      'https://www.thermacell.com/',
      'https://cedarcide.com/',
      'https://www.megacatch.com/',
      'https://us.envu.com/',
      'https://www.mgk.com/',
    ]) {
      expect(isExcludedHost(url)).toBe(false)
    }
  })
})

describe('公司名以官网为准', () => {
  // 图片搜索命中的是商品卡片，卡片标题是商品名不是公司名：
  // samstores.com 的候选一度叫 "PALONE MWS-035 Electric Insect Killer, Mosquito Trap"。
  // 这类串不是导航残留，逃得过 looksLikeGarbageName，于是官网上真实的名字没资格顶替它。
  it.each([
    'PALONE MWS-035 Electric Insect Killer, Mosquito Trap',
    'MosKiller VI LED Smart Mosquito Insect Killer LM06B for sale',
    'Electric Fly Bug Zapper Mosquito Insect Killer Led Light',
    '20W Outdoor Bug Zapper Waterproof Fly Trap For Patio',
  ])('把商品标题识别出来：%s', (name) => {
    expect(looksLikeProductTitle(name)).toBe(true)
  })

  it.each([
    'Sam Electronics',
    'Thermacell',
    'Mosquito Magnet',
    'Guangdong DP Electric Appliance Co., Ltd.',
    'Biogents AG',
    'MGK',
  ])('不误伤真实公司名：%s', (name) => {
    expect(looksLikeProductTitle(name)).toBe(false)
  })

  it('官网自称的名字可以顶替商品标题', () => {
    expect(betterDisplayName('PALONE MWS-035 Electric Insect Killer, Mosquito Trap', [
      'Sam Electronics',
    ])).toBe('Sam Electronics')
  })

  it('没有更好的候选时保留原名，不至于把候选变成空白', () => {
    const productTitle = 'PALONE MWS-035 Electric Insect Killer, Mosquito Trap'
    expect(betterDisplayName(productTitle, [])).toBe(productTitle)
  })

  it('真实公司名不会被后面的候选无谓替换', () => {
    // 避免抖动：现有名字像样就保留，不能每抓一页换一个名字。
    expect(betterDisplayName('Thermacell', ['Thermacell Repellents, Inc.'])).toBe('Thermacell')
  })
})

describe('官网名字有权覆盖搜索阶段的名字', () => {
  it('官网自报的名字直接顶替看起来正常但其实不对的搜索标题', () => {
    // 真实场景：图片搜索命中经销商的商品页，卡片标题是「Mosquito Magnet Patio Trap」，
    // 不算占位词也不一定被判成商品标题，于是官网上的真名一直没资格顶上。
    expect(officialDisplayName('Bug Zapper Store', ['Sam Electronics'], [])).toBe('Sam Electronics')
    expect(officialDisplayName('Patio Shield Repeller', ['Thermacell'], [])).toBe('Thermacell')
  })

  it('官网名字不可用时才退回保守规则', () => {
    // og:site_name 常常是 "Home" 这类占位，此时不能覆盖。
    expect(officialDisplayName('Cedarcide', ['Home'], ['Cedarcide | Natural Pest Control'])).toBe('Cedarcide')
    // 官网什么都没给：现有名字不是垃圾就保留。
    expect(officialDisplayName('MGK', [], ['MGK Insect Control Solutions'])).toBe('MGK')
  })

  it('官网名字本身像商品标题时不采用', () => {
    expect(officialDisplayName('Flowtron', ['PowerTrap PT-3000 Electric Insect Killer Lamp'], [])).toBe('Flowtron')
  })
})

describe('官网标题里的标语', () => {
  it('切掉分隔符另一侧的标语，留下品牌', () => {
    expect(brandFromTitle('Advancing Healthy Environments | Envu U.S.')).toBe('Envu U.S.')
    expect(brandFromTitle('Compostwerks | Products & Services for Ecological Landscapes')).toBe('Compostwerks')
  })

  it('短名字与本来就带分隔符的公司名不动', () => {
    expect(brandFromTitle('Smith | Jones Ltd')).toBe('Smith | Jones Ltd')
    expect(brandFromTitle('Thermacell')).toBe('Thermacell')
  })

  it('整句营销文案判为标语，不当公司名', () => {
    expect(looksLikeTagline('Best Outdoor Mosquito Traps In The US & Canada')).toBe(true)
    // 有法人后缀的长名字是真名，不能误杀。
    expect(looksLikeTagline('Guangdong DP Electric Appliance Industry Co., Ltd.')).toBe(false)
    // 没有推销词的长名字同样保留。
    expect(looksLikeTagline('Shanghai Tianyu Industry And Trade Development')).toBe(false)
  })

  it('标语被拒后退回域名反推', () => {
    expect(officialDisplayName('Some Product Title Lamp Killer Trap Set',
      ['Best Outdoor Mosquito Traps In The US & Canada'], ['Megacatch'])).toBe('Megacatch')
  })
})

describe('排除必须有证据支撑', () => {
  const base = {
    candidateId: '00000000-0000-4000-8000-000000000001',
    displayName: 'Tristar IV-3701 Insect killer',
    companyRoles: ['distributor' as const],
    websiteUrl: 'https://www.tristar.eu/en-gb/tristar-products/climate-control/insect-killers/tristar-iv-3701',
    contacts: [], externalIdentities: [], evidence: [], sources: [], confidence: 0.8,
  }

  it('只有一个商品标题和域名时不许排除', () => {
    // 真实误杀：tristar.eu 的页面路径就是 /insect-killers/，照样被判 unrelated_industry。
    // 库里 730 条候选有 669 条没有简介——这种输入下模型只能猜，不能让它做排除决定。
    expect(hasEvidenceToExclude(base as never)).toBe(false)
  })

  it('有像样的简介时可以排除', () => {
    expect(hasEvidenceToExclude({
      ...base,
      description: '本所是一家提供公司法、并购与争议解决服务的国际律师事务所，业务遍及全球。',
    } as never)).toBe(true)
  })

  it('证据够多时可以排除', () => {
    expect(hasEvidenceToExclude({
      ...base,
      evidence: [
        { field: 'description', value: '律师事务所', sourceUrl: 'https://x.example/' },
        { field: 'description', value: '法律服务', sourceUrl: 'https://x.example/a' },
      ],
    } as never)).toBe(true)
  })

  it('官网真的被打开并抓到内容，也算拿到了第一手材料', () => {
    expect(hasEvidenceToExclude({
      ...base,
      sources: [{
        sourceId: '00000000-0000-4000-8000-0000000000aa',
        provider: 'official_website', sourceUrl: 'https://www.tristar.eu/',
        pageTitle: 'Tristar — 小家电制造商', collectedAt: '2026-09-03T00:00:00.000Z',
      }],
    } as never)).toBe(true)
  })
})

describe('门面写着目标产品时不采信「非目标行业」', () => {
  const make = (over: Record<string, unknown>) => ({
    candidateId: '00000000-0000-4000-8000-000000000002',
    displayName: 'X', companyRoles: ['distributor' as const],
    contacts: [], externalIdentities: [], evidence: [], sources: [], confidence: 0.8,
    ...over,
  })

  it('官网标题里写着产品词就算门面命中', () => {
    // 真实误杀：mosquitosquad.com 的官网标题就是这一行，照样被判 unrelated_industry。
    expect(frontageMentionsProduct(make({
      sources: [{
        sourceId: '00000000-0000-4000-8000-0000000000ab', provider: 'official_website',
        sourceUrl: 'https://www.mosquitosquad.com/', pageTitle: 'Mosquito and Tick Outdoor Pest Control Services',
        collectedAt: '2026-09-03T00:00:00.000Z',
      }],
    }) as never, 'mosquito killer')).toBe(true)
  })

  it('域名里写着也算', () => {
    expect(frontageMentionsProduct(make({ primaryDomain: 'mosquitosquad.com' }) as never, 'mosquito killer')).toBe(true)
  })

  it('律所写了一篇灭蚊报告，门面上没有产品词——照常排除', () => {
    expect(frontageMentionsProduct(make({
      displayName: 'Dentons', primaryDomain: 'dentons.com',
      description: '全球性律师事务所，提供公司法、并购与争议解决服务。',
      sources: [{
        sourceId: '00000000-0000-4000-8000-0000000000ac', provider: 'official_website',
        sourceUrl: 'https://www.dentons.com/', pageTitle: 'Dentons — Global law firm',
        collectedAt: '2026-09-03T00:00:00.000Z',
      }],
    }) as never, 'mosquito killer')).toBe(false)
  })

  it('泛词不算命中', () => {
    // 「suppliers / products」这类词满大街都是，命中它们等于永不排除。
    expect(frontageMentionsProduct(make({
      displayName: 'Global Products Suppliers Ltd',
    }) as never, 'industrial products suppliers')).toBe(false)
  })
})

describe('地图链接不能压过真官网', () => {
  it('地图详情页链接被识别出来', () => {
    expect(isMapsListingUrl('https://www.google.com/maps/place/Big+Apple+Hardware/data=!4m7')).toBe(true)
    expect(isMapsListingUrl('https://bigapplehardware.com/')).toBe(false)
  })
})
