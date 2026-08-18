import { describe, expect, it } from 'vitest'

import { verifyModelProposals } from './model-proposed-observations.js'

const DOCUMENT = [
  'PP melt-blown filter cartridge',
  'MOQ: 2,000 pcs',
  'Lead time: 15 working days after deposit',
  'Certification: ISO 9001:2015, FDA 21 CFR 177.1520',
].join('\n')

describe('verifyModelProposals', () => {
  it('accepts a reading whose quote is in the document and whose value is in the quote', () => {
    const result = verifyModelProposals({
      documentText: DOCUMENT,
      proposals: [{ criterion: 'certifications', value: 'FDA 21 CFR 177.1520', quote: 'Certification: ISO 9001:2015, FDA 21 CFR 177.1520' }],
    })

    expect(result.accepted).toHaveLength(1)
    expect(result.rejected).toEqual([])
  })

  it('drops a reading whose quote is not in the document', () => {
    // The failure this whole module exists for: a plausible sentence that was never written.
    const result = verifyModelProposals({
      documentText: DOCUMENT,
      proposals: [{ criterion: 'capacity', value: '50,000 pcs/month', quote: 'Monthly capacity: 50,000 pcs' }],
    })

    expect(result.accepted).toEqual([])
    expect(result.rejected[0]?.reasonCode).toBe('QUOTE_NOT_IN_DOCUMENT')
  })

  it('drops a reading that cites a real sentence which does not contain the value', () => {
    const result = verifyModelProposals({
      documentText: DOCUMENT,
      proposals: [{ criterion: 'minimumOrderQuantity', value: 5000, quote: 'MOQ: 2,000 pcs' }],
    })

    expect(result.accepted).toEqual([])
    expect(result.rejected[0]?.reasonCode).toBe('VALUE_NOT_IN_QUOTE')
  })

  it('tolerates a quote whose line break came back as a space', () => {
    const result = verifyModelProposals({
      documentText: DOCUMENT,
      proposals: [{ criterion: 'leadTimeDays', value: 15, quote: 'MOQ: 2,000 pcs Lead time: 15 working days after deposit' }],
    })

    expect(result.accepted).toHaveLength(1)
  })

  it('reads 2000 and 2,000 as the same number without reading 2000 as 3000', () => {
    const same = verifyModelProposals({
      documentText: DOCUMENT,
      proposals: [{ criterion: 'minimumOrderQuantity', value: 2000, quote: 'MOQ: 2,000 pcs' }],
    })
    expect(same.accepted).toHaveLength(1)

    const different = verifyModelProposals({
      documentText: 'MOQ: 3,000 pcs',
      proposals: [{ criterion: 'minimumOrderQuantity', value: 2000, quote: 'MOQ: 3,000 pcs' }],
    })
    expect(different.rejected[0]?.reasonCode).toBe('VALUE_NOT_IN_QUOTE')
  })

  it('drops both readings when the same thing is read two different ways', () => {
    // Neither is preferred. Choosing one would be deciding on grounds the document does not supply.
    const result = verifyModelProposals({
      documentText: DOCUMENT,
      proposals: [
        { criterion: 'minimumOrderQuantity', value: 2000, quote: 'MOQ: 2,000 pcs' },
        { criterion: 'minimumOrderQuantity', value: 2, quote: 'MOQ: 2,000 pcs' },
      ],
    })

    expect(result.accepted).toEqual([])
    expect(result.rejected.map((item) => item.reasonCode)).toEqual(['CONFLICTING_PROPOSALS', 'CONFLICTING_PROPOSALS'])
  })

  it('drops a reading offered with no quote at all', () => {
    const result = verifyModelProposals({
      documentText: DOCUMENT,
      proposals: [{ criterion: 'minimumOrderQuantity', value: 2000, quote: '   ' }],
    })

    expect(result.rejected[0]?.reasonCode).toBe('EMPTY_QUOTE')
  })

  it('keeps one copy when the same reading is offered twice identically', () => {
    const result = verifyModelProposals({
      documentText: DOCUMENT,
      proposals: [
        { criterion: 'leadTimeDays', value: 15, quote: 'Lead time: 15 working days after deposit' },
        { criterion: 'leadTimeDays', value: 15, quote: 'Lead time: 15 working days after deposit' },
      ],
    })

    expect(result.accepted).toHaveLength(1)
    expect(result.rejected).toEqual([])
  })
})
