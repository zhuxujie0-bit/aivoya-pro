import { describe, expect, it, vi } from 'vitest'

import { DiscoveryJobStore } from './discovery-job-store.js'

describe('DiscoveryJobStore', () => {
  it('creates the durable job before the request in one caller transaction', async () => {
    const job = { id: '22222222-2222-4222-8222-222222222222' }
    const durableJobs = {
      createBuyerDiscoveryJob: vi.fn().mockResolvedValue(job),
    }
    const requests = {
      create: vi.fn().mockResolvedValue({
        id: '33333333-3333-4333-8333-333333333333',
        backgroundJobId: job.id,
      }),
      findById: vi.fn().mockResolvedValue(null),
    }
    const transaction = {
      $executeRaw: vi.fn().mockResolvedValue(0),
      backgroundJob: { findUnique: vi.fn().mockResolvedValue(null) },
    }
    const store = new DiscoveryJobStore(durableJobs as never, requests as never)

    const result = await store.createDiscoveryJob(transaction as never, {
      tenantId: '11111111-1111-4111-8111-111111111111',
      actorId: '44444444-4444-4444-8444-444444444444',
      requestId: 'request-id',
      correlationId: '55555555-5555-4555-8555-555555555555',
      jobId: job.id,
      discoveryRequestId: '33333333-3333-4333-8333-333333333333',
      maxAttempts: 5,
      payload: {
        schemaVersion: 'buyer-discovery/request-v1',
        tenantId: '11111111-1111-4111-8111-111111111111',
        requestedAt: '2026-08-11T01:00:00.000Z',
        productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
        searchStrategy: { version: 'strategy/1', fingerprint: 'b'.repeat(64) },
        providerRequests: [{
          providerId: 'outscraper',
          providerRequestId: 'request-1',
          requestFingerprint: 'c'.repeat(64),
          requestedAt: '2026-08-11T01:00:00.000Z',
          sourceConfidence: 0.8,
          request: { query: 'bearing distributors' },
        }],
      },
    })

    expect(durableJobs.createBuyerDiscoveryJob).toHaveBeenCalledWith(transaction, expect.objectContaining({
      discoveryRequestId: '33333333-3333-4333-8333-333333333333',
      businessKey: 'buyer-discovery-request:33333333-3333-4333-8333-333333333333',
    }))
    expect(requests.create).toHaveBeenCalledWith(transaction, expect.objectContaining({
      id: '33333333-3333-4333-8333-333333333333',
      backgroundJobId: job.id,
    }))
    expect(result).toMatchObject({ created: true, job, request: { id: '33333333-3333-4333-8333-333333333333' } })
  })
})
