import type { LeadCandidatePayload } from '@aivoya/contracts'
import { describe, expect, it } from 'vitest'
import { dropRedundantCompanyProfiles, extractContacts, regionFromCountryName, regionFromUrl, sanitizePhone } from './contact-extractor.js'
import type { CountryCode } from 'libphonenumber-js'
import { decideDuplicate } from './deduplicator.js'
import { isExcludedHost, looksLikeListicle, rankOfficialSites } from './official-site-ranker.js'
import { prioritizedSameSiteLinks } from './site-crawl-policy.js'
import { registrableDomain, sameRegistrableDomain } from './registrable-domain.js'
import { dedupeForImport } from '../storage/import-batch.js'
import { betterDisplayName, cleanCompanyName, looksLikeGarbageName, nameFromDomain } from './company-name.js'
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
    // 真实公司名不能误伤
    expect(looksLikeListicle('Topcast Engineering Pty Ltd')).toBe(false)
    expect(looksLikeListicle('Best Bar Reinforcements')).toBe(false)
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
