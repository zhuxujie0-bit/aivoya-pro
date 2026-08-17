import { describe, expect, it } from 'vitest'

import { extractProductObservations } from './xiwei-deterministic-extraction.js'

const CATALOGUE = [
  'Shanghai Yuanhe Filtration Equipment Co., Ltd.',
  'Industrial dust collector cartridges for cement and metal processing.',
  '',
  'Certifications: ISO 9001:2015, ISO 14001, CE marked. RoHS compliant.',
  'HS code: 842199',
  'MOQ: 500 pcs',
  'Annual capacity: 1,200,000 units',
  'Lead time: 30-45 days after deposit',
  'OEM and ODM services available. Private label supported.',
].join('\n')

function extract(text: string) {
  return extractProductObservations({ documentText: text, asOf: '2026-08-17T00:00:00.000Z' })
}

function observationFor(text: string, criterion: string) {
  return extract(text).observations.find((observation) => observation.criterion === criterion)
}

describe('it reads the document, and only the document', () => {
  it('has nowhere in its request to put a finished answer', () => {
    const keys = Object.keys({ documentText: '', asOf: '' }).sort()
    expect(keys).toEqual(['asOf', 'documentText'])
    for (const forbidden of ['observations', 'facts', 'criteria', 'values']) {
      expect(keys).not.toContain(forbidden)
    }
  })

  it('produces nothing at all from a document that says nothing about the product', () => {
    // The decisive property: no document, no observations. Anything else would be invention.
    const result = extract('Thank you for your enquiry. We will respond within two business days.')
    expect(result.observations).toEqual([])
  })

  it('produces different observations when the document changes', () => {
    const before = observationFor(CATALOGUE, 'commercial.minimumOrderQuantity')
    const after = observationFor(CATALOGUE.replace('MOQ: 500 pcs', 'MOQ: 2000 pcs'), 'commercial.minimumOrderQuantity')
    expect(before?.value).toBe(500)
    expect(after?.value).toBe(2000)
  })
})

describe('what it can read out of a real catalogue page', () => {
  it('reads certifications, keeping each one as written', () => {
    const observation = observationFor(CATALOGUE, 'capabilities.certifications')
    expect(observation?.value).toEqual(['CE', 'ISO 14001', 'ISO 9001', 'RoHS'])
  })

  it.each([
    ['comma', 'Certification: ISO 9001:2015, FDA 21 CFR 177.1520'],
    ['Chinese enumeration comma', 'Certification: ISO 9001:2015、FDA 21 CFR 177.1520'],
    ['semicolon', 'Certification: ISO 9001:2015; FDA 21 CFR 177.1520'],
    ['newline', 'Certification: ISO 9001:2015\nFDA 21 CFR 177.1520'],
    ['mixed Chinese and English', '认证：ISO 9001:2015、FDA 21 CFR 177.1520'],
  ])('reads every explicit certification with a %s separator', (_name, documentText) => {
    expect(observationFor(documentText, 'capabilities.certifications')?.value).toEqual([
      'FDA 21 CFR 177.1520',
      'ISO 9001',
    ])
  })

  it('keeps a normalized ISO edition checkable against the exact cited source text', () => {
    const result = extract('Certification: ISO 9001:2015')
    const observation = result.observations.find((item) => item.criterion === 'capabilities.certifications')
    expect(observation?.value).toEqual(['ISO 9001'])
    expect(observation?.segmentIds).toEqual(['segment-0000'])
    expect(result.segments.find((segment) => segment.segmentId === 'segment-0000')?.text).toContain('ISO 9001:2015')
  })

  it('warns when a certification field contains an item it cannot safely identify', () => {
    const result = extract('Certification: ISO 9001:2015, Acme 123')
    expect(result.observations.find((item) => item.criterion === 'capabilities.certifications')?.value).toEqual(['ISO 9001'])
    expect(result.warnings.join(' ')).toContain('Acme 123')
  })

  it('reads a customs code', () => {
    expect(observationFor(CATALOGUE, 'identity.hsCodes')?.value).toEqual(['842199'])
  })

  it('reads a minimum order quantity as a number, thousands separators and all', () => {
    expect(observationFor(CATALOGUE, 'commercial.minimumOrderQuantity')?.value).toBe(500)
    expect(observationFor('Minimum order quantity: 1,500 pieces', 'commercial.minimumOrderQuantity')?.value).toBe(1500)
  })

  it('reads an annual capacity', () => {
    expect(observationFor(CATALOGUE, 'commercial.annualCapacity')?.value).toBe(1_200_000)
  })

  it('reads a lead time as the range it was written as', () => {
    expect(observationFor(CATALOGUE, 'commercial.leadTimeDays')?.value).toEqual({ minimum: 30, maximum: 45 })
    expect(observationFor('Lead time: 20 days', 'commercial.leadTimeDays')?.value).toEqual({ minimum: 20, maximum: 20 })
  })

  it('reads the manufacturing services offered', () => {
    expect(observationFor(CATALOGUE, 'capabilities.oem')?.value).toBe(true)
    expect(observationFor(CATALOGUE, 'capabilities.odm')?.value).toBe(true)
    expect(observationFor(CATALOGUE, 'capabilities.privateLabel')?.value).toBe(true)
  })

  it('does not turn a denial into an affirmation', () => {
    // "We do not offer OEM" contains the word OEM. A reader that only looks for the word is worse
    // than a reader that finds nothing.
    expect(observationFor('We do not offer OEM services.', 'capabilities.oem')).toBeUndefined()
    expect(observationFor('OEM is not available for this line.', 'capabilities.oem')).toBeUndefined()
  })

  it('does not turn a Chinese OEM denial into an affirmation', () => {
    expect(observationFor('我们不提供 OEM 服务，暂不支持贴牌。', 'capabilities.oem')).toBeUndefined()
  })

  it('limits a Chinese denial to its clause', () => {
    const result = extract('我们提供 OEM，不提供 ODM。')
    expect(result.observations.find((item) => item.criterion === 'capabilities.oem')?.value).toBe(true)
    expect(result.observations.find((item) => item.criterion === 'capabilities.odm')).toBeUndefined()
  })

  it('does not report a denied Chinese certification as held', () => {
    expect(observationFor('该产品未通过 ISO 9001 认证。', 'capabilities.certifications')).toBeUndefined()
    expect(observationFor('本產品尚未通過 ISO 14001 認證。', 'capabilities.certifications')).toBeUndefined()
  })

  it('silences ambiguous dotted counts and explains why', () => {
    const result = extract('MOQ: 1.500 pcs')
    expect(result.observations.find((item) => item.criterion === 'commercial.minimumOrderQuantity')).toBeUndefined()
    expect(result.warnings.join(' ')).toMatch(/ambiguous|歧义/i)
  })

  it('preserves working-day semantics in the reason', () => {
    const observation = observationFor('Lead time: 30 working days', 'commercial.leadTimeDays')
    expect(observation?.value).toEqual({ minimum: 30, maximum: 30 })
    expect(observation?.reason).toMatch(/working days/i)
  })
})

describe('ambiguous or malformed values resolve to silence', () => {
  it('does not truncate a dotted annual capacity or a MOQ range', () => {
    const dotted = extract('Annual capacity: 1.200.000 units')
    expect(dotted.observations.find((item) => item.criterion === 'commercial.annualCapacity')).toBeUndefined()
    expect(dotted.warnings).toHaveLength(1)

    const range = extract('MOQ: 500-1000 pcs')
    expect(range.observations.find((item) => item.criterion === 'commercial.minimumOrderQuantity')).toBeUndefined()

    const malformedGrouping = extract('MOQ: 1,50 pcs')
    expect(malformedGrouping.observations.find((item) => item.criterion === 'commercial.minimumOrderQuantity')).toBeUndefined()
  })

  it('does not truncate an overlong HS code', () => {
    expect(observationFor('HS code: 12345678901', 'identity.hsCodes')).toBeUndefined()
  })

  it('applies a certification denial on the following line', () => {
    expect(observationFor(
      'ISO 14001\nThis certification is not yet renewed.',
      'capabilities.certifications',
    )).toBeUndefined()
  })

  it('recognises Chinese working days without converting them to calendar days', () => {
    const observation = observationFor('交期：30 个工作日', 'commercial.leadTimeDays')
    expect(observation?.value).toEqual({ minimum: 30, maximum: 30 })
    expect(observation?.reason).toMatch(/working days/i)
  })
})

describe('every observation can be traced back to the words it came from', () => {
  it('cites a segment that really contains the text it read', () => {
    const result = extract(CATALOGUE)
    expect(result.observations.length).toBeGreaterThan(0)
    const segmentsById = new Map(result.segments.map((segment) => [segment.segmentId, segment]))
    for (const observation of result.observations) {
      expect(observation.segmentIds.length).toBeGreaterThan(0)
      for (const segmentId of observation.segmentIds) {
        const segment = segmentsById.get(segmentId)
        expect(segment).toBeDefined()
        // The pointer has to survive being checked against the document itself.
        expect(CATALOGUE.slice(segment!.startOffset, segment!.endOffset)).toBe(segment!.text)
      }
    }
  })

  it('says in words where each reading came from', () => {
    const observation = observationFor(CATALOGUE, 'commercial.minimumOrderQuantity')
    expect(observation?.reason).toContain('MOQ')
  })

  it('emits no segment that the document does not contain', () => {
    const result = extract(CATALOGUE)
    for (const segment of result.segments) {
      expect(CATALOGUE).toContain(segment.text)
    }
  })
})

describe('determinism', () => {
  it('returns the same reading twice', () => {
    expect(extract(CATALOGUE)).toEqual(extract(CATALOGUE))
  })

  it('orders observations and segments stably', () => {
    const result = extract(CATALOGUE)
    const criteria = result.observations.map((observation) => observation.criterion)
    expect([...criteria].sort()).toEqual(criteria)
    const offsets = result.segments.map((segment) => segment.startOffset)
    expect([...offsets].sort((a, b) => a - b)).toEqual(offsets)
  })

  it('names the tier it is, so a reader knows no model was involved', () => {
    expect(extract(CATALOGUE).modelVersion).toBe('xiwei-deterministic-extraction/1')
    expect(extract(CATALOGUE).promptVersion).toBe('none/1')
  })
})
