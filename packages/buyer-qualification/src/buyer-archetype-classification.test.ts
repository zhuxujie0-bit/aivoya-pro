import { describe, expect, it } from 'vitest'
import { classifyBuyerArchetypes, BuyerArchetypeClassificationError } from './buyer-archetype-classification.js'

const base = { tenantId: 'tenant-a', companyId: 'company-a', evaluatedAt: '2026-08-07T08:00:00.000Z' }
const evidence = (id: string, overrides = {}) => ({ id, tenantId: 'tenant-a', structured: true, confidence: 0.9, observedAt: '2026-08-01T00:00:00.000Z', ...overrides })

describe('explicit buyer archetype classification', () => {
  it('supports multiple explicit labels while unmentioned labels remain UNKNOWN', () => {
    const result = classifyBuyerArchetypes({ ...base, evidence: [evidence('ev-i'), evidence('ev-d')], assertions: [
      { archetype: 'IMPORTER', value: true, evidenceRefs: ['ev-i'], reason: 'Registered importer.' },
      { archetype: 'DISTRIBUTOR', value: true, evidenceRefs: ['ev-d'], reason: 'Explicit channel type.' },
    ] })
    expect(result.presentArchetypes).toEqual(['IMPORTER', 'DISTRIBUTOR'])
    expect(result.assessments.find((item) => item.archetype === 'RETAILER')?.state).toBe('UNKNOWN')
  })
  it('preserves confirmed absence, conflicts, and stale evidence', () => {
    const result = classifyBuyerArchetypes({ ...base, evidence: [evidence('yes'), evidence('no'), evidence('old', { expiresAt: '2026-08-02T00:00:00.000Z' })], assertions: [
      { archetype: 'BROKER', value: true, evidenceRefs: ['yes'], reason: 'Registry says broker.' },
      { archetype: 'BROKER', value: false, evidenceRefs: ['no'], reason: 'Reviewed company filing disagrees.' },
      { archetype: 'OEM', value: true, evidenceRefs: ['old'], reason: 'Expired registration.' },
      { archetype: 'LOGISTICS_PROVIDER', value: false, evidenceRefs: ['no'], reason: 'Explicit company type.' },
    ] })
    expect(result.assessments.find((item) => item.archetype === 'BROKER')?.state).toBe('CONTRADICTED')
    expect(result.assessments.find((item) => item.archetype === 'OEM')?.state).toBe('STALE')
    expect(result.assessments.find((item) => item.archetype === 'LOGISTICS_PROVIDER')?.state).toBe('ABSENT')
  })
  it('rejects cross-tenant, unresolved, and unstructured evidence', () => {
    expect(() => classifyBuyerArchetypes({ ...base, evidence: [evidence('ev', { tenantId: 'tenant-b' })], assertions: [{ archetype: 'IMPORTER', value: true, evidenceRefs: ['ev'], reason: 'x' }] })).toThrow(BuyerArchetypeClassificationError)
    expect(() => classifyBuyerArchetypes({ ...base, evidence: [evidence('ev', { structured: false })], assertions: [{ archetype: 'IMPORTER', value: true, evidenceRefs: ['ev'], reason: 'x' }] })).toThrow(/structured/i)
    expect(() => classifyBuyerArchetypes({ ...base, evidence: [], assertions: [{ archetype: 'IMPORTER', value: true, evidenceRefs: ['missing'], reason: 'x' }] })).toThrow(/unresolved/i)
  })
  it('canonicalizes assertion and evidence ordering', () => {
    const input = { ...base, evidence: [evidence('a'), evidence('b')], assertions: [
      { archetype: 'IMPORTER' as const, value: true, evidenceRefs: ['b', 'a'], reason: 'Explicit.' },
    ] }
    expect(classifyBuyerArchetypes(input)).toEqual(classifyBuyerArchetypes({ ...input, evidence: [...input.evidence].reverse(), assertions: [{ ...input.assertions[0]!, evidenceRefs: ['a', 'b'] }] }))
  })
})
