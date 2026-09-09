import { describe, expect, it } from 'vitest'
import { translate } from '@/i18n/translate'
import { task3DisplayResultsToDossiers, task3DisplayResultsToProfiles, task3SearchResultToDisplayResult } from './task3-real-data-workflow'
import { task3DossierEvidencePresentation, task3ProfilePresentation } from './task3-profile-presentation'

const t = (locale: 'zh' | 'en') => (key: string, vars?: Record<string, string | number>) => translate(locale, key, vars)

function resultRow() {
  return {
    ...task3SearchResultToDisplayResult({
      id: 'company-1',
      company: { name: '中英 Acme', country: 'United States', city: 'Boston' },
      contact: { fullName: '陈 Morgan', title: '采购负责人' },
    }),
    fitSummary: '客户原文：匹配理由',
    outreachAngle: '客户原文：下一步',
    companyOverview: '客户原文：公司介绍',
    buyingLikelihood: '待确认',
    evidenceSummary: ['等待生成触达文案'],
    drafts: { email: '', linkedin: '', whatsapp: '' },
    email: '',
    industry: 'manufacturing',
    employees: 8,
    revenue: '$1M',
    foundedYear: 1999,
    tradeStats: { shipments: 12, products: ['产品原文'] },
  }
}

describe('Task3 profile-owned presentation', () => {
  it('distinguishes an omitted contact title from identical source text at the original producer', () => {
    const input = { id: 'contact-title', company: { name: 'Acme' }, contact: { fullName: 'Morgan' } }
    const missing = task3SearchResultToDisplayResult(input)
    const explicit = task3SearchResultToDisplayResult({ ...input, contact: { ...input.contact, title: '采购 / 负责人' } })
    const missingProfile = task3DisplayResultsToProfiles([missing])[missing.id]
    const sourceProfile = task3DisplayResultsToProfiles([explicit])[explicit.id]
    expect(task3ProfilePresentation(missingProfile, t('en'))?.reasons?.[1]).toBe('Contact: Morgan · Procurement / Decision maker')
    expect(task3ProfilePresentation(sourceProfile, t('en'))?.reasons?.[1]).toBe('Contact: Morgan · 采购 / 负责人')
    expect(task3ProfilePresentation(missingProfile, t('zh'))?.reasons?.[1]).toBe(missingProfile.reasons[1])
    expect(JSON.stringify(missingProfile)).toBe(JSON.stringify(sourceProfile))
  })

  it('translates only local framing and empty states, preserving source fragments and serialized results', () => {
    const row = resultRow()
    const profile = task3DisplayResultsToProfiles([row])[row.id]
    const serialized = JSON.stringify(profile)
    const english = task3ProfilePresentation(profile, t('en'))
    expect(english?.reasons).toEqual([
      'Company match: 客户原文：匹配理由',
      'Contact: 陈 Morgan · 采购负责人',
      'Next step: 客户原文：下一步',
    ])
    expect(english?.tags.at(-1)).toBe('Purchase likelihood: 待确认')
    expect(english?.signalTexts).toEqual([undefined, undefined, 'WhatsApp draft pending'])
    expect(english?.channelAdvice).toBe('Complete the contact details before outreach')
    expect(english?.intro).toBe('客户原文：公司介绍 客户原文：匹配理由')
    const chinese = task3ProfilePresentation(profile, t('zh'))
    expect(chinese?.reasons).toEqual(profile.reasons)
    expect(chinese?.intro).toBe(profile.intro)
    expect(chinese?.tags.at(-1)).toBe(profile.tags.at(-1))
    expect(chinese?.channelAdvice).toBe(profile.channelAdvice)
    expect(chinese?.signalTexts?.[2]).toBe(profile.signals[2].text)
    expect(JSON.stringify(profile)).toBe(serialized)
    expect(task3ProfilePresentation({ ...profile }, t('en'))).toBeUndefined()
  })

  it('localizes locally built profile facts and fallback recommendations with exact Chinese parity', () => {
    const row = { ...resultRow(), companyOverview: '', fitSummary: '', outreachAngle: '', contact: '', title: '', evidenceSummary: [] }
    const profile = task3DisplayResultsToProfiles([row])[row.id]
    const english = task3ProfilePresentation(profile, t('en'))
    expect(english?.reasons).toEqual([
      'Company match: 中英 Acme matches the current search target',
      'Contact pending: no usable procurement contact was returned',
      'Next step: Identify the procurement lead using the website, phone, or LinkedIn before outreach',
    ])
    expect(english?.entryPoint).toBe(english?.reasons[0])
    expect(english?.valuePoint).toBe(english?.reasons[0])
    expect(english?.signalTexts).toEqual(['Outreach draft pending', 'WhatsApp draft pending'])
    expect(english?.intro).toContain('Manufacturing')
    expect(english?.intro).toContain('$1M')
    expect(english?.intro).toContain('1999')
    expect(english?.intro).toContain('产品原文')
    expect(english?.intro).not.toMatch(/主营|员工|美国海关记录|等待进一步人工核对/)
    const chinese = task3ProfilePresentation(profile, t('zh'))
    expect(chinese?.intro).toBe(profile.intro)
    expect(chinese?.reasons).toEqual(profile.reasons)
    expect(chinese?.entryPoint).toBe(profile.entryPoint)
    expect(chinese?.valuePoint).toBe(profile.valuePoint)
    expect(chinese?.signalTexts).toEqual(profile.signals.map(({ text }) => text))
  })
})

it('translates only locally assembled dossier evidence without changing source claims or exports', () => {
  const row = { ...resultRow(), whyMatches: [], reasons: [], evidenceSummary: ['客户证据原文'] }
  const dossier = task3DisplayResultsToDossiers([row])[row.id]
  const serialized = JSON.stringify(dossier)
  const english = task3DossierEvidencePresentation(dossier, t('en'))
  expect(english?.[0]).toBe('U.S. customs import shipments: 12; Main imported products: 产品原文.')
  expect(english?.[1]).toBeUndefined()
  expect(dossier.evidence[1]).toBe('客户证据原文')
  expect(task3DossierEvidencePresentation(dossier, t('zh'))?.[0]).toBe(dossier.evidence[0])
  expect(JSON.stringify(dossier)).toBe(serialized)
  expect(task3DossierEvidencePresentation({ ...dossier }, t('en'))).toBeUndefined()

  const empty = { ...row, tradeStats: {}, evidenceSummary: [] }
  const emptyDossier = task3DisplayResultsToDossiers([empty])[row.id]
  expect(task3DossierEvidencePresentation(emptyDossier, t('en'))).toEqual(['中英 Acme was discovered through the search workflow.'])
  expect(task3DossierEvidencePresentation(emptyDossier, t('zh'))).toEqual(emptyDossier.evidence)
})
