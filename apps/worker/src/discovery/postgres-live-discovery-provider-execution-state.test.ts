import type { ProviderExecutionCheckpoint } from '@aivoya/database'
import { describe, expect, it, vi } from 'vitest'

import {
  createPostgresLiveDiscoveryProviderExecutionState,
  LiveDiscoveryProviderExecutionStateError,
} from './postgres-live-discovery-provider-execution-state.js'
import type { LiveDiscoveryProviderExecutionStatePort } from './live-discovery-provider-execution-state.js'

const CONTEXT = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  actorId: '22222222-2222-4222-8222-222222222222',
  requestId: '33333333-3333-4333-8333-333333333333',
}

const CHECKPOINT: ProviderExecutionCheckpoint = {
  id: '44444444-4444-4444-8444-444444444444',
  tenantId: CONTEXT.tenantId,
  discoveryRequestId: '55555555-5555-4555-8555-555555555555',
  providerId: 'outscraper',
  providerRequestId: 'provider-request-1',
  requestFingerprint: 'a'.repeat(64),
  state: 'POLLING',
  submittedAt: new Date('2026-08-11T00:00:00.000Z'),
  nextPollAt: new Date('2026-08-11T00:01:00.000Z'),
  deadlineAt: new Date('2026-08-11T00:05:00.000Z'),
  lastPolledAt: new Date('2026-08-11T00:00:30.000Z'),
  pollCount: 1,
  resourceVersion: 2,
}

describe('PostgreSQL live discovery provider execution state', () => {
  it.each(operationCases())('$name opens one bound tenant transaction and forwards its exact input', async ({
    invoke,
    input,
    storeMethod,
    expected,
  }) => {
    const transaction = { marker: 'tenant transaction' }
    const transactionRunner = vi.fn(async (_context, callback) => callback(transaction as never))
    const store = storeDouble(expected)
    const port = createPostgresLiveDiscoveryProviderExecutionState(CONTEXT, { store, transactionRunner })

    await expect(invoke(port, input)).resolves.toEqual(expected)

    expect(transactionRunner).toHaveBeenCalledOnce()
    expect(transactionRunner).toHaveBeenCalledWith(CONTEXT, expect.any(Function))
    expect(store[storeMethod]).toHaveBeenCalledOnce()
    expect(store[storeMethod]).toHaveBeenCalledWith(transaction, input)
  })

  it.each(operationCases())('$name rejects a tenant mismatch before opening a transaction', async ({
    invoke,
    input,
    storeMethod,
    expected,
  }) => {
    const transactionRunner = vi.fn()
    const store = storeDouble(expected)
    const port = createPostgresLiveDiscoveryProviderExecutionState(CONTEXT, { store, transactionRunner })

    await expect(invoke(port, { ...input, tenantId: 'tenant-b' })).rejects.toMatchObject({
      name: 'LiveDiscoveryProviderExecutionStateError',
      code: 'PROVIDER_EXECUTION_SCOPE_MISMATCH',
      message: 'PROVIDER_EXECUTION_SCOPE_MISMATCH',
    })

    expect(transactionRunner).not.toHaveBeenCalled()
    expect(store[storeMethod]).not.toHaveBeenCalled()
  })

  it('rethrows known database errors as fresh fixed-code errors without a cause or store prose', async () => {
    const transaction = { marker: 'tenant transaction' }
    const transactionRunner = vi.fn(async (_context, callback) => callback(transaction as never))
    const databaseError = {
      code: 'PROVIDER_EXECUTION_VERSION_CONFLICT',
      message: 'PROVIDER_EXECUTION_VERSION_CONFLICT https://upstream.example/?api_key=secret',
      cause: new Error('secret upstream response'),
    }
    const store = storeDouble(CHECKPOINT)
    store.recordPollPending.mockRejectedValue(databaseError)
    const port = createPostgresLiveDiscoveryProviderExecutionState(CONTEXT, { store, transactionRunner })

    const received = await port.recordPollPending(pollPendingInput(CONTEXT.tenantId)).catch((error: unknown) => error)

    expect(received).toBeInstanceOf(LiveDiscoveryProviderExecutionStateError)
    expect(received).toMatchObject({
      code: 'PROVIDER_EXECUTION_VERSION_CONFLICT',
      message: 'PROVIDER_EXECUTION_VERSION_CONFLICT',
    })
    expect(received).not.toHaveProperty('cause')
    expect(JSON.stringify(received)).not.toContain('upstream.example')
    expect(JSON.stringify(received)).not.toContain('secret')
  })

  it('converges unknown database failures to a fixed transition error without retaining prose', async () => {
    const transaction = { marker: 'tenant transaction' }
    const transactionRunner = vi.fn(async (_context, callback) => callback(transaction as never))
    const store = storeDouble(CHECKPOINT)
    store.load.mockRejectedValue(new Error('https://upstream.example/?token=secret'))
    const port = createPostgresLiveDiscoveryProviderExecutionState(CONTEXT, { store, transactionRunner })

    const received = await port.load(identity(CONTEXT.tenantId)).catch((error: unknown) => error)

    expect(received).toMatchObject({
      name: 'LiveDiscoveryProviderExecutionStateError',
      code: 'PROVIDER_EXECUTION_TRANSITION_INVALID',
      message: 'PROVIDER_EXECUTION_TRANSITION_INVALID',
    })
    expect(received).not.toHaveProperty('cause')
    expect(JSON.stringify(received)).not.toContain('upstream.example')
    expect(JSON.stringify(received)).not.toContain('secret')
  })
})

function operationCases(): Array<{
  name: string
  storeMethod: keyof ReturnType<typeof storeDouble>
  input: Record<string, unknown>
  expected: unknown
  invoke: (port: LiveDiscoveryProviderExecutionStatePort, input: Record<string, unknown>) => Promise<unknown>
}> {
  const now = new Date('2026-08-11T00:00:00.000Z')
  return [
    {
      name: 'reserveSubmission',
      storeMethod: 'reserveSubmission',
      input: { ...identity(CONTEXT.tenantId), now, leaseDurationMs: 30_000 },
      expected: { disposition: 'ACQUIRED', checkpoint: CHECKPOINT, leaseToken: 'lease-token' },
      invoke: (port, input) => port.reserveSubmission(input as Parameters<typeof port.reserveSubmission>[0]),
    },
    {
      name: 'load',
      storeMethod: 'load',
      input: identity(CONTEXT.tenantId),
      expected: CHECKPOINT,
      invoke: (port, input) => port.load(input as Parameters<typeof port.load>[0]),
    },
    {
      name: 'recordSubmitted',
      storeMethod: 'recordSubmitted',
      input: submittedInput(CONTEXT.tenantId),
      expected: CHECKPOINT,
      invoke: (port, input) => port.recordSubmitted(input as Parameters<typeof port.recordSubmitted>[0]),
    },
    {
      name: 'recordPollPending',
      storeMethod: 'recordPollPending',
      input: pollPendingInput(CONTEXT.tenantId),
      expected: CHECKPOINT,
      invoke: (port, input) => port.recordPollPending(input as Parameters<typeof port.recordPollPending>[0]),
    },
    {
      name: 'recordReady',
      storeMethod: 'recordReady',
      input: readyInput(CONTEXT.tenantId),
      expected: CHECKPOINT,
      invoke: (port, input) => port.recordReady(input as Parameters<typeof port.recordReady>[0]),
    },
    {
      name: 'recordTerminal',
      storeMethod: 'recordTerminal',
      input: terminalInput(CONTEXT.tenantId),
      expected: CHECKPOINT,
      invoke: (port, input) => port.recordTerminal(input as Parameters<typeof port.recordTerminal>[0]),
    },
  ]
}

function storeDouble(result: unknown) {
  return {
    reserveSubmission: vi.fn().mockResolvedValue(result),
    load: vi.fn().mockResolvedValue(result),
    recordSubmitted: vi.fn().mockResolvedValue(result),
    recordPollPending: vi.fn().mockResolvedValue(result),
    recordReady: vi.fn().mockResolvedValue(result),
    recordTerminal: vi.fn().mockResolvedValue(result),
  }
}

function identity(tenantId: string) {
  return {
    tenantId,
    discoveryRequestId: '55555555-5555-4555-8555-555555555555',
    providerId: 'outscraper' as const,
    providerRequestId: 'provider-request-1',
    requestFingerprint: 'a'.repeat(64),
  }
}

function submittedInput(tenantId: string) {
  return {
    ...identity(tenantId),
    expectedResourceVersion: 1,
    leaseToken: '66666666-6666-4666-8666-666666666666',
    remoteRequestId: 'remote-request-1',
    now: new Date('2026-08-11T00:00:00.000Z'),
    submittedAt: new Date('2026-08-11T00:00:00.000Z'),
    nextPollAt: new Date('2026-08-11T00:01:00.000Z'),
    deadlineAt: new Date('2026-08-11T00:05:00.000Z'),
  }
}

function pollPendingInput(tenantId: string) {
  return {
    ...identity(tenantId),
    expectedResourceVersion: 1,
    polledAt: new Date('2026-08-11T00:00:30.000Z'),
    nextPollAt: new Date('2026-08-11T00:01:00.000Z'),
  }
}

function readyInput(tenantId: string) {
  return {
    ...identity(tenantId),
    expectedResourceVersion: 1,
    remoteRequestId: 'remote-request-1',
    now: new Date('2026-08-11T00:01:00.000Z'),
  }
}

function terminalInput(tenantId: string) {
  return {
    ...identity(tenantId),
    expectedResourceVersion: 1,
    state: 'TIMED_OUT' as const,
    failureCode: 'PROVIDER_POLL_DEADLINE_EXCEEDED',
    now: new Date('2026-08-11T00:05:00.000Z'),
    polledAt: new Date('2026-08-11T00:05:00.000Z'),
  }
}
