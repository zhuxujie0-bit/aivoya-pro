import { describe, expect, it } from 'vitest'
import { requestContextStore } from '@aivoya/observability'
import { withWorkerContext } from './worker-context.js'

describe('withWorkerContext', () => {
  it('runs work with correlated worker context', () => {
    const context = withWorkerContext({
      requestId: 'req-1',
      tenantId: 'tenant-1',
      actorId: 'actor-1',
      jobId: 'job-1',
      jobType: 'generate',
      generation: 2,
      attempt: 3,
    }, () => requestContextStore.require())

    expect(context).toMatchObject({
      requestId: 'req-1',
      traceId: 'req-1',
      source: 'worker',
      tenantId: 'tenant-1',
      actorId: 'actor-1',
      jobId: 'job-1',
      attempt: 3,
    })
  })
})
