import { describe, expect, it } from 'vitest'

import { BuyerDiscoveryProcessor } from './buyer-discovery.processor.js'

describe('BuyerDiscoveryProcessor', () => {
  it('delegates a persisted discovery run through an injected execution port without provider coupling', async () => {
    const processor = new BuyerDiscoveryProcessor({
      execution: { run: async ({ discoveryRunId }) => ({ state: 'COMPLETED', discoveryRunId, candidateCount: 2 }) },
    })
    const result = await processor.execute({ discoveryRunId: 'discovery-run:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, context())

    expect(result).toEqual({
      type: 'buyer.discovery.v1',
      payload: {
        discoveryRunId: 'discovery-run:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        candidateCount: 2,
      },
    })
  })

  it('rejects malformed input before invoking the execution port', async () => {
    let invoked = false
    const processor = new BuyerDiscoveryProcessor({
      execution: { run: async () => { invoked = true; return { discoveryRunId: 'discovery-run:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', candidateCount: 0 } } },
    })

    await expect(processor.execute({ discoveryRunId: 'not-canonical' }, context())).rejects.toMatchObject({ code: 'JOB_INPUT_INVALID' })
    expect(invoked).toBe(false)
  })

  it('returns a retryable pending state so the existing durable job retry cadence can poll an async provider', async () => {
    const processor = new BuyerDiscoveryProcessor({
      execution: { run: async () => ({ state: 'PENDING' as const }) },
    })

    await expect(processor.execute({ discoveryRunId: 'discovery-run:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, context()))
      .rejects.toMatchObject({ code: 'DISCOVERY_PROVIDER_PENDING', retryable: true })
  })
})

function context() {
  return {
    tenantId: '00000000-0000-4000-8000-000000000001', jobId: '00000000-0000-4000-8000-000000000002',
    generation: 0, attemptNumber: 1, maxAttempts: 3, signal: new AbortController().signal,
    reportProgress: async () => undefined,
  }
}
