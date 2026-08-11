import type { BuyerDiscoveryRequestPayload } from '@aivoya/contracts'
import { describe, expect, it, vi } from 'vitest'

import { BuyerDiscoveryRequestExecution } from './buyer-discovery-request-execution.js'
import { BuyerDiscoveryShadowError } from './buyer-discovery-shadow-orchestrator.js'

const DISCOVERY_REQUEST_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const JOB_ID = '33333333-3333-4333-8333-333333333333'
const DISCOVERY_RUN_ID = `discovery-run:${'d'.repeat(64)}`

describe('BuyerDiscoveryRequestExecution', () => {
  it('loads the request owned by the job and delegates its validated payload', async () => {
    const payload = requestPayload()
    const load = vi.fn().mockResolvedValue(record(payload))
    const delegateRun = vi.fn().mockResolvedValue({
      state: 'COMPLETED', discoveryRunId: DISCOVERY_RUN_ID, candidateCount: 4,
    })
    const execution = new BuyerDiscoveryRequestExecution({ source: { load }, delegate: { run: delegateRun } })
    const signal = new AbortController().signal

    await expect(execution.run(input(signal))).resolves.toEqual({
      state: 'COMPLETED', discoveryRunId: DISCOVERY_RUN_ID, candidateCount: 4,
    })
    expect(load).toHaveBeenCalledWith({
      discoveryRequestId: DISCOVERY_REQUEST_ID, tenantId: TENANT_ID, jobId: JOB_ID,
    })
    expect(delegateRun).toHaveBeenCalledWith({
      request: payload, discoveryRequestId: DISCOVERY_REQUEST_ID, tenantId: TENANT_ID, signal,
    })
  })

  it('rejects a missing request without invoking the delegate', async () => {
    const delegateRun = vi.fn()
    const execution = new BuyerDiscoveryRequestExecution({
      source: { load: vi.fn().mockResolvedValue(null) }, delegate: { run: delegateRun },
    })

    await expect(execution.run(input())).rejects.toMatchObject({
      code: 'DISCOVERY_REQUEST_NOT_FOUND', retryable: false,
    })
    expect(delegateRun).not.toHaveBeenCalled()
  })

  it.each([
    record(requestPayload(), { tenantId: '44444444-4444-4444-8444-444444444444' }),
    record(requestPayload(), { backgroundJobId: '55555555-5555-4555-8555-555555555555' }),
    record({ ...requestPayload(), tenantId: '66666666-6666-4666-8666-666666666666' }),
  ])('rejects a returned request outside the execution scope %#', async (loaded) => {
    const delegateRun = vi.fn()
    const execution = new BuyerDiscoveryRequestExecution({
      source: { load: vi.fn().mockResolvedValue(loaded) }, delegate: { run: delegateRun },
    })

    await expect(execution.run(input())).rejects.toMatchObject({
      code: 'DISCOVERY_REQUEST_SCOPE_INVALID', retryable: false,
    })
    expect(delegateRun).not.toHaveBeenCalled()
  })

  it('passes a pending delegate result through to the processor retry policy', async () => {
    const execution = new BuyerDiscoveryRequestExecution({
      source: { load: vi.fn().mockResolvedValue(record(requestPayload())) },
      delegate: { run: vi.fn().mockResolvedValue({ state: 'PENDING' }) },
    })

    await expect(execution.run(input())).resolves.toEqual({ state: 'PENDING' })
  })

  it('converts a retryable sanitized shadow provider error to a fixed job execution error', async () => {
    const execution = new BuyerDiscoveryRequestExecution({
      source: { load: vi.fn().mockResolvedValue(record(requestPayload())) },
      delegate: {
        run: vi.fn().mockRejectedValue(new BuyerDiscoveryShadowError(
          'PROVIDER_EXECUTION_FAILED',
          'outscraper',
          'maps-request-1',
          { providerErrorCode: 'PROVIDER_REQUEST_TIMEOUT', retryable: true },
        )),
      },
    })

    await expect(execution.run(input())).rejects.toMatchObject({
      name: 'Error',
      code: 'PROVIDER_REQUEST_TIMEOUT',
      message: 'PROVIDER_REQUEST_TIMEOUT',
      retryable: true,
    })
  })

  it('converts non-provider shadow failures without making them retryable', async () => {
    const execution = new BuyerDiscoveryRequestExecution({
      source: { load: vi.fn().mockResolvedValue(record(requestPayload())) },
      delegate: {
        run: vi.fn().mockRejectedValue(new BuyerDiscoveryShadowError('PROVIDER_EXECUTION_FAILED')),
      },
    })

    await expect(execution.run(input())).rejects.toMatchObject({
      name: 'Error',
      code: 'PROVIDER_EXECUTION_FAILED',
      message: 'PROVIDER_EXECUTION_FAILED',
      retryable: false,
    })
  })

  it('does not load or delegate after cancellation', async () => {
    const controller = new AbortController()
    controller.abort()
    const load = vi.fn()
    const delegateRun = vi.fn()
    const execution = new BuyerDiscoveryRequestExecution({ source: { load }, delegate: { run: delegateRun } })

    await expect(execution.run(input(controller.signal))).rejects.toMatchObject({ name: 'AbortError' })
    expect(load).not.toHaveBeenCalled()
    expect(delegateRun).not.toHaveBeenCalled()
  })

  it('does not return a completed result when cancellation arrives during delegation', async () => {
    const controller = new AbortController()
    const execution = new BuyerDiscoveryRequestExecution({
      source: { load: vi.fn().mockResolvedValue(record(requestPayload())) },
      delegate: { run: vi.fn(async () => {
        controller.abort()
        return { state: 'COMPLETED', discoveryRunId: DISCOVERY_RUN_ID, candidateCount: 0 }
      }) },
    })

    await expect(execution.run(input(controller.signal))).rejects.toMatchObject({ name: 'AbortError' })
  })
})

function input(signal = new AbortController().signal) {
  return { discoveryRequestId: DISCOVERY_REQUEST_ID, tenantId: TENANT_ID, jobId: JOB_ID, signal }
}

function record(
  payload: BuyerDiscoveryRequestPayload,
  overrides: Partial<{ id: string; tenantId: string; backgroundJobId: string }> = {},
) {
  return {
    id: DISCOVERY_REQUEST_ID,
    tenantId: TENANT_ID,
    backgroundJobId: JOB_ID,
    payload,
    ...overrides,
  }
}

function requestPayload(): BuyerDiscoveryRequestPayload {
  return {
    schemaVersion: 'buyer-discovery/request-v1',
    tenantId: TENANT_ID,
    requestedAt: '2026-08-11T01:00:00.000Z',
    productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
    searchStrategy: { version: 'buyer-search/1', fingerprint: 'b'.repeat(64) },
    providerRequests: [{
      providerId: 'outscraper',
      providerRequestId: 'maps-request-1',
      requestFingerprint: 'c'.repeat(64),
      requestedAt: '2026-08-11T01:00:00.000Z',
      sourceConfidence: 0.8,
      request: { query: 'industrial bearing distributors in United States' },
    }],
  }
}
