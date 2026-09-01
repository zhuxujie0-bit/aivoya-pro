import { describe, expect, it } from 'vitest'

import { knowledgeEvidenceLocatorSchema } from '../products.js'

describe('knowledge evidence archive locators', () => {
  it.each([
    { type: 'PAGE' as const, pageNumber: 7 },
    { type: 'PARAGRAPH' as const, paragraphNumber: 3 },
    { type: 'TABLE' as const, tableNumber: 2 },
    { type: 'SHEET_CELL' as const, sheetName: 'Specs', cellRange: 'B4:C9' },
    { type: 'WHOLE_FILE' as const },
  ])('preserves an archive member path around the inner $type locator', (locator) => {
    const archived = { type: 'ARCHIVE_ENTRY', path: 'technical/specs.pdf', locator }

    expect(knowledgeEvidenceLocatorSchema.parse(archived)).toEqual(archived)
  })

  it.each([
    '',
    '/absolute/file.pdf',
    '../escape.pdf',
    'nested/../escape.pdf',
    'nested/./file.pdf',
    'nested//file.pdf',
    'nested/file.pdf/',
    'C:/windows/file.pdf',
    'nested\\windows.pdf',
    'nested/\0file.pdf',
    'nested/\u001ffile.pdf',
    'x'.repeat(513),
  ])('rejects unsafe or unbounded archive member path %j', (path) => {
    expect(knowledgeEvidenceLocatorSchema.safeParse({
      type: 'ARCHIVE_ENTRY',
      path,
      locator: { type: 'PAGE', pageNumber: 1 },
    }).success).toBe(false)
  })
})
