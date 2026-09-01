import { describe, expect, it } from 'vitest'

import { productFileKindForMimeType } from './product-store.js'

describe('productFileKindForMimeType', () => {
  it.each([
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/pdf',
  ])('classifies supported Office/PDF material %s as DOCUMENT', (mimeType) => {
    expect(productFileKindForMimeType(mimeType)).toBe('DOCUMENT')
  })
})
