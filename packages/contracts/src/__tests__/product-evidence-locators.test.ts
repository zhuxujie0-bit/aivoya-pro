import { describe, expect, it } from 'vitest'

import { knowledgeEvidenceLocatorSchema } from '../products.js'

describe('product evidence locators', () => {
  it.each([
    { type: 'PARAGRAPH', paragraphNumber: 3 },
    { type: 'TABLE', tableNumber: 2 },
    { type: 'SHEET_CELL', sheetName: 'Products', cellRange: 'B7' },
  ])('retains structured Office evidence $type', (locator) => {
    expect(knowledgeEvidenceLocatorSchema.parse(locator)).toEqual(locator)
  })
})
