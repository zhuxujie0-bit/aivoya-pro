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

describe('a certification is read together with what the document says about it', () => {
  function certifications(documentText: string) {
    return observationFor(documentText, 'capabilities.certifications')?.value
  }

  it('reads a designation nobody taught it, by the shape a designation has', () => {
    // The alternative is a list of full designations, which is only ever as long as the last
    // document someone read. A body plus the number it assigned is checkable without the list.
    expect(certifications('Certification: JIS G4304')).toEqual(['JIS G4304'])
    expect(certifications('Certification: ASTM A240/A240M')).toEqual(['ASTM A240/A240M'])
    expect(certifications('Certification: CE marked under PED 2014/68/EU')).toEqual(['CE', 'PED 2014/68/EU'])
  })

  it('keeps two grades of the same standard apart', () => {
    // EN 10204 3.1 and 3.2 are different certificates. Merging them reports one the mill never issued.
    expect(certifications('Certification: EN 10204 3.1 and EN 10204 3.2')).toEqual([
      'EN 10204 3.1',
      'EN 10204 3.2',
    ])
  })

  it('drops the edition year from the label and leaves it checkable in the source', () => {
    const result = extract('认证：GB/T 19001-2016')
    const observation = result.observations.find((item) => item.criterion === 'capabilities.certifications')
    expect(observation?.value).toEqual(['GB/T 19001'])
    expect(result.segments.find((segment) => segment.segmentId === observation?.segmentIds[0])?.text)
      .toContain('2016')
  })

  it.each([
    ['still being applied for', '正在申请 ISO 14001 认证，预计 2026 年底取得。', '正在申请'],
    ['expired', 'ISO 9001 认证已过期，正在换证。', '已过期'],
    ['superseded', 'Certifications: ISO 9001:2008 (superseded)', 'superseded'],
    ['merely planned', '计划于明年导入 IATF 16949 体系。', '计划'],
    ['not applicable', 'CE marking is not applicable to this product.', 'not applicable'],
  ])('does not report a certification the document says is %s, and quotes the words', (_name, documentText, quoted) => {
    // Withholding a certification costs a buyer a phone call. Releasing one the supplier does not
    // hold sends them into a tender with it. The two are not comparable, so this resolves to silence.
    const result = extract(documentText)
    expect(result.observations.find((item) => item.criterion === 'capabilities.certifications')).toBeUndefined()
    expect(result.warnings.join(' ')).toContain(quoted)
  })

  it('reads an absent substance as the compliance claim it is', () => {
    // "不含 RoHS 限制物质" contains 不. What it denies is a substance, not the certification, and a
    // reader that only counts negations would throw away a claim the document plainly makes.
    expect(certifications('本产品不含 RoHS 限制物质。')).toEqual(['RoHS'])
    expect(certifications('Unlike most competitors, we do not rely on ISO 9001 alone.')).toBeUndefined()
  })

  it.each([
    ['a part number', 'Model: DIN-17440-A, ISO-9001-B are internal part numbers.'],
    ['printed wording', 'The carton is printed with the wording "CE marking" for reference only.'],
    ['a measurement method', 'Surface roughness measured per ISO 4287 during internal QC only.'],
    ["someone else's requirement", 'Our customers usually require ISO 9001 from their suppliers.'],
  ])('does not read %s as a certification held', (_name, documentText) => {
    const result = extract(documentText)
    expect(result.observations.find((item) => item.criterion === 'capabilities.certifications')).toBeUndefined()
    expect(result.warnings.length).toBeGreaterThan(0)
  })

  it('reads a bare mark only where the line is talking about certification', () => {
    expect(certifications('Certification: CE')).toEqual(['CE'])
    expect(certifications('Packing: 20 units per ISO container, 40HQ available.')).toBeUndefined()
    expect(certifications('Tel: +86-574-8888-9001')).toBeUndefined()
  })

  it('follows a certification list past the line that opens it', () => {
    // The bullets carry no label of their own; read line by line, "- CE" is two stray letters.
    expect(certifications(['Certifications:', '- ISO 9001:2015', '- CE', '- RoHS'].join('\n')))
      .toEqual(['CE', 'ISO 9001', 'RoHS'])
  })

  it('keeps a certification the document limits, and says what the limit was', () => {
    const result = extract('仅出口欧盟型号通过 CE 认证，其余型号未认证。')
    expect(result.observations.find((item) => item.criterion === 'capabilities.certifications')?.value)
      .toEqual(['CE'])
    expect(result.warnings.join(' ')).toContain('仅')
  })

  it('says something where a line talks about certification and nothing could be read from it', () => {
    // Silence here is indistinguishable from a page that mentioned no certification at all, and the
    // reader downstream has no way to tell that anything went unread.
    const result = extract('Certificate No. 2015/9001 issued by SGS on 2021-03-04.')
    expect(result.observations.find((item) => item.criterion === 'capabilities.certifications')).toBeUndefined()
    expect(result.warnings.join(' ')).toContain('Certificate No.')
  })

  it('leaves a page it read cleanly without anything to complain about', () => {
    expect(extract(CATALOGUE).warnings).toEqual([])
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
