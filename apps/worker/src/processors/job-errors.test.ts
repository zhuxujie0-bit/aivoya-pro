import { LlmProviderError, StorageProviderError } from '@aivoya/provider-sdk'
import { describe, expect, it } from 'vitest'
import { classifyJobError } from './job-errors.js'

describe('classifyJobError', () => {
  it.each([
    ['LLM_TIMEOUT', true, 'LLM_TIMEOUT'],
    ['LLM_INVALID_RESPONSE', false, 'LLM_INVALID_RESPONSE'],
  ] as const)('classifies %s using the provider retryability contract', (code, retryable, expectedCode) => {
    expect(classifyJobError(new LlmProviderError(code, retryable))).toEqual({
      retryable,
      code: expectedCode,
      safeMessage: code,
    })
  })

  it.each([
    ['STORAGE_TIMEOUT', true, 'STORAGE_TIMEOUT'],
    ['STORAGE_NOT_FOUND', false, 'STORAGE_NOT_FOUND'],
  ] as const)('classifies %s using the storage retryability contract', (code, retryable, expectedCode) => {
    expect(classifyJobError(new StorageProviderError(code, retryable))).toEqual({
      retryable,
      code: expectedCode,
      safeMessage: code,
    })
  })

  it.each([
    [new Error('private product body: launch code violet'), false, 'UNEXPECTED_JOB_ERROR'],
    [Object.assign(new Error('private product body: launch code violet'), { status: 503 }), true, 'PROVIDER_TRANSIENT'],
    [null, false, 'UNEXPECTED_JOB_ERROR'],
    ['private product body: launch code violet', false, 'UNEXPECTED_JOB_ERROR'],
  ])('redacts unknown error messages before classification persistence', (error, retryable, code) => {
    expect(classifyJobError(error)).toEqual({
      retryable,
      code,
      safeMessage: 'Job execution failed',
    })
  })
})
