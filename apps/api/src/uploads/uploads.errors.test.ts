import { StorageProviderError } from '@aivoya/provider-sdk'
import { describe, expect, it } from 'vitest'

import {
  UploadHttpError,
  rethrowUploadCompleteError,
  rethrowUploadError,
} from './uploads.errors.js'

function capture(operation: () => never): UploadHttpError {
  try {
    operation()
  } catch (error) {
    expect(error).toBeInstanceOf(UploadHttpError)
    return error as UploadHttpError
  }
  throw new Error('Expected operation to throw')
}

describe('upload error mapping', () => {
  it('normalizes object-storage failures during complete without leaking provider details', () => {
    const error = capture(() => rethrowUploadCompleteError(
      new StorageProviderError('STORAGE_UNAVAILABLE', true, { cause: new Error('secret internal endpoint failed') }),
    ))

    expect(error.getStatus()).toBe(503)
    expect(error.getResponse()).toEqual({ code: 'UPLOAD_COMPLETE_FAILED' })
    expect(JSON.stringify(error.getResponse())).not.toContain('secret internal endpoint')
  })

  it('preserves an already-safe upload HTTP error during complete', () => {
    const source = new UploadHttpError('FILE_TYPE_MISMATCH', 422)
    expect(() => rethrowUploadCompleteError(source)).toThrow(source)
  })

  it('keeps the generic storage mapping outside complete', () => {
    const error = capture(() => rethrowUploadError(new StorageProviderError('STORAGE_NOT_FOUND', false)))
    expect(error.getStatus()).toBe(404)
    expect(error.getResponse()).toEqual({ code: 'STORAGE_NOT_FOUND' })
  })
})
