import { describe, expect, it } from 'vitest'

import {
  MAX_EMAIL_MULTIPART_REQUEST_BYTES,
  RequestBodyTooLargeError,
  appendRequestChunk,
  assertRequestLength,
} from './request-body-limit'

describe('request body limit', () => {
  it('accepts request lengths and streamed chunks at the multipart allowance', () => {
    expect(() => assertRequestLength(String(MAX_EMAIL_MULTIPART_REQUEST_BYTES))).not.toThrow()
    expect(appendRequestChunk(MAX_EMAIL_MULTIPART_REQUEST_BYTES - 10, 10)).toBe(MAX_EMAIL_MULTIPART_REQUEST_BYTES)
  })

  it('rejects a declared content length above the multipart allowance', () => {
    expect(() => assertRequestLength(String(MAX_EMAIL_MULTIPART_REQUEST_BYTES + 1)))
      .toThrow(RequestBodyTooLargeError)
  })

  it('rejects streamed data once it crosses the multipart allowance', () => {
    expect(() => appendRequestChunk(MAX_EMAIL_MULTIPART_REQUEST_BYTES, 1))
      .toThrow(RequestBodyTooLargeError)
  })

  it('ignores absent or malformed content-length values and relies on streaming enforcement', () => {
    expect(() => assertRequestLength(undefined)).not.toThrow()
    expect(() => assertRequestLength('invalid')).not.toThrow()
  })
})
