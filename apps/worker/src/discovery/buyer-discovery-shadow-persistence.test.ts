import { describe, expect, it, vi } from 'vitest'

import {
  createPostgresDiscoveryShadowPersistencePort,
  DiscoveryShadowPersistenceError,
} from './buyer-discovery-shadow-persistence.js'
import type { DiscoveryShadowPersistenceInput } from './buyer-discovery-shadow-orchestrator.js'

const CONTEXT = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  actorId: '22222222-2222-4222-8222-222222222222',
  requestId: '33333333-3333-4333-8333-333333333333',
}
const DISCOVERY_REQUEST_ID = '44444444-4444-4444-8444-444444444444'

describe('PostgreSQL discovery shadow persistence port', () => {
  it('persists the complete graph in one caller-scoped tenant transaction', async () => {
    const transaction = { marker: 'tenant transaction' }
    const transactionRunner = vi.fn(async (_context, callback) => callback(transaction as never))
    const store = {
      persist: vi.fn().mockResolvedValue({ replayed: false, runId: 'run-1', candidateIds: ['candidate-1'] }),
    }
    const port = createPostgresDiscoveryShadowPersistencePort(CONTEXT, {
      discoveryRequestId: DISCOVERY_REQUEST_ID,
      store,
      transactionRunner,
    })
    const input = persistenceInput(CONTEXT.tenantId)

    const result = await port.persist(input)

    expect(transactionRunner).toHaveBeenCalledOnce()
    expect(transactionRunner).toHaveBeenCalledWith(CONTEXT, expect.any(Function))
    expect(store.persist).toHaveBeenCalledOnce()
    expect(store.persist).toHaveBeenCalledWith(transaction, CONTEXT, {
      discoveryRequestId: DISCOVERY_REQUEST_ID,
      evidence: input.evidence,
      run: input.run,
      candidates: input.candidates,
    })
    expect(result).toEqual({ replayed: false, runId: 'run-1', candidateIds: ['candidate-1'] })
  })

  it('preserves request-less shadow persistence when no durable request is configured', async () => {
    const transaction = { marker: 'tenant transaction' }
    const transactionRunner = vi.fn(async (_context, callback) => callback(transaction as never))
    const store = { persist: vi.fn().mockResolvedValue({ replayed: false, runId: 'run-1', candidateIds: [] }) }
    const port = createPostgresDiscoveryShadowPersistencePort(CONTEXT, { store, transactionRunner })
    const input = persistenceInput(CONTEXT.tenantId)

    await port.persist(input)

    expect(store.persist).toHaveBeenCalledWith(transaction, CONTEXT, {
      evidence: input.evidence,
      run: input.run,
      candidates: input.candidates,
    })
  })

  it('rejects a cross-tenant graph before opening a transaction', async () => {
    const transactionRunner = vi.fn()
    const store = { persist: vi.fn() }
    const port = createPostgresDiscoveryShadowPersistencePort(CONTEXT, { store, transactionRunner })

    await expect(port.persist(persistenceInput('tenant-b'))).rejects.toBeInstanceOf(DiscoveryShadowPersistenceError)
    expect(transactionRunner).not.toHaveBeenCalled()
    expect(store.persist).not.toHaveBeenCalled()
  })
})

function persistenceInput(tenantId: string): DiscoveryShadowPersistenceInput {
  return {
    tenantId,
    evidence: [],
    run: { tenantId } as DiscoveryShadowPersistenceInput['run'],
    candidates: [],
  }
}
