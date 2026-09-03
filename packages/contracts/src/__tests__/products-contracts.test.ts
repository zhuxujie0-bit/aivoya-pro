import { describe, expect, it } from 'vitest'

import { knowledgeEvidenceLocatorSchema, productParseJobListItemSchema } from '../products.js'

const JOB_ID = '11111111-1111-4111-8111-111111111111'
const FILE_ID = '33333333-3333-4333-8333-333333333333'
const NOW = '2026-09-02T00:00:00.000Z'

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

describe('product parse job list contract', () => {
  it('requires productFileId so an in-flight job can be mapped without its terminal result', () => {
    const base = {
      id: JOB_ID, type: 'product.parse.v1' as const, status: 'RUNNING' as const,
      generation: 0, attempts: 1, progress: 37, errorCode: null,
      createdAt: NOW, updatedAt: NOW, result: null,
    }
    expect(productParseJobListItemSchema.parse({ ...base, productFileId: FILE_ID }))
      .toMatchObject({ productFileId: FILE_ID, status: 'RUNNING', progress: 37 })
    expect(productParseJobListItemSchema.safeParse(base).success).toBe(false)
  })
})
