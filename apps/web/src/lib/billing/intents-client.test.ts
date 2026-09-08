import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBillingIntent, isBillingIntentSubmissionError } from './intents-client'

afterEach(() => vi.unstubAllGlobals())

describe('billing intent error provenance', () => {
  it('marks only the locally produced non-success response error without changing its message', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }))
    const error = await createBillingIntent({ kind: 'topup', packId: 'pack.search.100', quantity: 2 }).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('提交失败，请稍后重试或联系客户经理')
    expect(isBillingIntentSubmissionError(error)).toBe(true)
  })

  it('preserves a network error even when its message is identical to local copy', async () => {
    const sourceError = new Error('提交失败，请稍后重试或联系客户经理')
    vi.stubGlobal('fetch', async () => { throw sourceError })
    const error = await createBillingIntent({ kind: 'topup', packId: 'pack.search.100', quantity: 2 }).catch((reason: unknown) => reason)
    expect(error).toBe(sourceError)
    expect(isBillingIntentSubmissionError(error)).toBe(false)
  })
})
