import { describe, expect, it, vi } from 'vitest'

import {
  createPostgresLiveBuyerDiscoveryFeatureGate,
  LiveBuyerDiscoveryFeatureGateError,
} from './postgres-live-buyer-discovery-feature-gate.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const CONTEXT = {
  tenantId: TENANT_ID,
  actorId: '22222222-2222-4222-8222-222222222222',
  requestId: '33333333-3333-4333-8333-333333333333',
}

describe('PostgreSQL live buyer discovery feature gate', () => {
  it.each([
    { enabled: true, expected: true },
    { enabled: false, expected: false },
  ])('returns $expected when the tenant rollout flag is $enabled', async ({ enabled, expected }) => {
    const transaction = { marker: 'tenant transaction' }
    const transactionRunner = vi.fn(async (_context, callback) => callback(transaction as never))
    const isEnabled = vi.fn().mockResolvedValue(enabled)
    const gate = createPostgresLiveBuyerDiscoveryFeatureGate(CONTEXT, {
      store: { isEnabled },
      transactionRunner,
    })

    await expect(gate.isEnabled(input())).resolves.toBe(expected)

    expect(transactionRunner).toHaveBeenCalledOnce()
    expect(transactionRunner).toHaveBeenCalledWith(CONTEXT, expect.any(Function))
    expect(isEnabled).toHaveBeenCalledOnce()
    expect(isEnabled).toHaveBeenCalledWith(transaction, {
      tenantId: TENANT_ID,
      key: 'lieying.live_buyer_discovery',
    })
  })

  it('preserves cancellation before the rollout lookup without opening a transaction', async () => {
    const controller = new AbortController()
    controller.abort()
    const transactionRunner = vi.fn()
    const isEnabled = vi.fn().mockResolvedValue(true)
    const gate = createPostgresLiveBuyerDiscoveryFeatureGate(CONTEXT, {
      store: { isEnabled },
      transactionRunner,
    })

    await expect(gate.isEnabled(input(controller.signal))).rejects.toMatchObject({ name: 'AbortError' })

    expect(transactionRunner).not.toHaveBeenCalled()
    expect(isEnabled).not.toHaveBeenCalled()
  })

  it('preserves cancellation triggered while the rollout lookup is in progress', async () => {
    const controller = new AbortController()
    const transaction = { marker: 'tenant transaction' }
    const transactionRunner = vi.fn(async (_context, callback) => callback(transaction as never))
    const isEnabled = vi.fn(async () => {
      controller.abort()
      return true
    })
    const gate = createPostgresLiveBuyerDiscoveryFeatureGate(CONTEXT, {
      store: { isEnabled },
      transactionRunner,
    })

    await expect(gate.isEnabled(input(controller.signal))).rejects.toMatchObject({ name: 'AbortError' })

    expect(transactionRunner).toHaveBeenCalledOnce()
    expect(isEnabled).toHaveBeenCalledOnce()
  })

  it('fails closed for a tenant/context mismatch without opening a transaction', async () => {
    const transactionRunner = vi.fn()
    const isEnabled = vi.fn().mockResolvedValue(true)
    const gate = createPostgresLiveBuyerDiscoveryFeatureGate(CONTEXT, {
      store: { isEnabled },
      transactionRunner,
    })

    await expect(gate.isEnabled(input(new AbortController().signal, '44444444-4444-4444-8444-444444444444')))
      .resolves.toBe(false)

    expect(transactionRunner).not.toHaveBeenCalled()
    expect(isEnabled).not.toHaveBeenCalled()
  })

  it('preserves an AbortError thrown by the lookup', async () => {
    const transaction = { marker: 'tenant transaction' }
    const transactionRunner = vi.fn(async (_context, callback) => callback(transaction as never))
    const abortError = new DOMException('lookup cancelled', 'AbortError')
    const isEnabled = vi.fn().mockRejectedValue(abortError)
    const gate = createPostgresLiveBuyerDiscoveryFeatureGate(CONTEXT, {
      store: { isEnabled },
      transactionRunner,
    })

    await expect(gate.isEnabled(input())).rejects.toBe(abortError)
  })

  it('converges hostile lookup failures to the stable availability error without retaining details', async () => {
    const transaction = { marker: 'tenant transaction' }
    const transactionRunner = vi.fn(async (_context, callback) => callback(transaction as never))
    const hostileError = hostileLookupError()
    const isEnabled = vi.fn().mockRejectedValue(hostileError.error)
    const gate = createPostgresLiveBuyerDiscoveryFeatureGate(CONTEXT, {
      store: { isEnabled },
      transactionRunner,
    })

    const received = await gate.isEnabled(input()).catch((error: unknown) => error)

    expect(received).toBeInstanceOf(LiveBuyerDiscoveryFeatureGateError)
    expect(received).toMatchObject({
      code: 'DISCOVERY_FEATURE_GATE_UNAVAILABLE',
      message: 'DISCOVERY_FEATURE_GATE_UNAVAILABLE',
    })
    expect(received).not.toBe(hostileError.error)
    expect(received).not.toHaveProperty('cause')
    expect(JSON.stringify(received)).not.toContain('secret')
    expect(hostileError.getterReads()).toEqual({ name: 0, message: 0, cause: 0 })
  })
})

function input(signal = new AbortController().signal, tenantId = TENANT_ID) {
  return {
    tenantId,
    discoveryRequestId: '55555555-5555-4555-8555-555555555555',
    jobId: '66666666-6666-4666-8666-666666666666',
    signal,
  }
}

function hostileLookupError(): {
  error: object
  getterReads: () => { name: number; message: number; cause: number }
} {
  let name = 0
  let message = 0
  let cause = 0
  const error = Object.defineProperties(Object.create(null), {
    name: {
      get() {
        name += 1
        return 'AbortError'
      },
    },
    message: {
      get() {
        message += 1
        throw new Error('secret message getter')
      },
    },
    cause: {
      get() {
        cause += 1
        throw new Error('secret cause getter')
      },
    },
  })
  return { error, getterReads: () => ({ name, message, cause }) }
}
