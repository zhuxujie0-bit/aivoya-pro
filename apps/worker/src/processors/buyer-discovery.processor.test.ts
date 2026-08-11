import { describe, expect, it, vi } from 'vitest'

import { BuyerDiscoveryProcessor } from './buyer-discovery.processor.js'

const DISCOVERY_REQUEST_ID = '11111111-1111-4111-8111-111111111111'
const DISCOVERY_RUN_ID = `discovery-run:${'a'.repeat(64)}`
const TENANT_ID = '00000000-0000-4000-8000-000000000001'
const JOB_ID = '00000000-0000-4000-8000-000000000002'

describe('BuyerDiscoveryProcessor', () => {
  it('delegates a durable discovery request through an injected execution port', async () => {
    const run = vi.fn().mockResolvedValue({ state: 'COMPLETED', discoveryRunId: DISCOVERY_RUN_ID, candidateCount: 2 })
    const processor = new BuyerDiscoveryProcessor({ execution: { run } })
    const executionContext = context()

    const result = await processor.execute({ discoveryRequestId: DISCOVERY_REQUEST_ID }, executionContext)

    expect(run).toHaveBeenCalledOnce()
    expect(run).toHaveBeenCalledWith({
      discoveryRequestId: DISCOVERY_REQUEST_ID,
      tenantId: TENANT_ID,
      jobId: JOB_ID,
      signal: executionContext.signal,
    })
    expect(result).toEqual({
      type: 'buyer.discovery.v1',
      payload: { discoveryRunId: DISCOVERY_RUN_ID, candidateCount: 2 },
    })
  })

  it('rejects malformed input before invoking the execution port', async () => {
    const run = vi.fn()
    const processor = new BuyerDiscoveryProcessor({ execution: { run } })

    await expect(processor.execute({ discoveryRunId: DISCOVERY_RUN_ID }, context()))
      .rejects.toMatchObject({ code: 'JOB_INPUT_INVALID' })
    expect(run).not.toHaveBeenCalled()
  })

  it('returns a retryable pending state so the durable retry cadence can poll an async provider', async () => {
    const processor = new BuyerDiscoveryProcessor({
      execution: { run: async () => ({ state: 'PENDING' as const }) },
    })

    await expect(processor.execute({ discoveryRequestId: DISCOVERY_REQUEST_ID }, context()))
      .rejects.toMatchObject({ code: 'DISCOVERY_PROVIDER_PENDING', retryable: true })
  })

  it.each([
    { state: 'COMPLETED' as const, discoveryRunId: 'not-canonical', candidateCount: 0 },
    { state: 'COMPLETED' as const, discoveryRunId: DISCOVERY_RUN_ID, candidateCount: -1 },
    { state: 'COMPLETED' as const, discoveryRunId: DISCOVERY_RUN_ID, candidateCount: 1.5 },
  ])('rejects malformed completed execution result %#', async (executionResult) => {
    const processor = new BuyerDiscoveryProcessor({ execution: { run: async () => executionResult } })

    await expect(processor.execute({ discoveryRequestId: DISCOVERY_REQUEST_ID }, context()))
      .rejects.toMatchObject({ code: 'DISCOVERY_EXECUTION_RESULT_INVALID', retryable: false })
  })
})

function context() {
  return {
    tenantId: TENANT_ID,
    jobId: JOB_ID,
    generation: 0,
    attemptNumber: 1,
    maxAttempts: 3,
    signal: new AbortController().signal,
    reportProgress: async () => undefined,
  }
}
