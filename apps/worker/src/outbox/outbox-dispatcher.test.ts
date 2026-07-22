import type { NodeConfig } from '@aivoya/config'
import type { ClaimedOutbox } from '@aivoya/database'
import type { Queue } from 'bullmq'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobEnvelope } from '@aivoya/contracts'

const database = vi.hoisted(() => ({
  rows: [] as ClaimedOutbox[],
  append: vi.fn(),
  markDispatched: vi.fn(),
  recordFailure: vi.fn(),
  ownsActiveClaim: vi.fn(),
}))

vi.mock('@aivoya/database', () => ({
  ActiveTenantCatalog: class {},
  EventStore: class {
    readonly append = database.append
  },
  OutboxStore: class {
    claimBatch(): Promise<ClaimedOutbox[]> {
      return Promise.resolve(database.rows)
    }

    markDispatched(...args: unknown[]): Promise<void> {
      return database.markDispatched(...args)
    }

    recordFailure(...args: unknown[]): Promise<'PENDING' | 'DEAD'> {
      return database.recordFailure(...args)
    }

    ownsActiveClaim(...args: unknown[]): Promise<boolean> {
      return database.ownsActiveClaim(...args)
    }
  },
  withTenantTransaction: async (
    _context: unknown,
    work: (tx: unknown) => Promise<unknown>,
  ): Promise<unknown> => work({}),
}))

import { OutboxDispatcher } from './outbox-dispatcher.js'

const TENANT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a11'
const OTHER_TENANT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a12'
const JOB_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a10'
const OTHER_JOB_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a13'

describe('OutboxDispatcher security bindings', () => {
  beforeEach(() => {
    database.rows = []
    database.append.mockReset()
    database.markDispatched.mockReset().mockResolvedValue(undefined)
    database.recordFailure.mockReset().mockResolvedValue('PENDING')
    database.ownsActiveClaim.mockReset().mockResolvedValue(false)
  })

  it.each([
    ['claimed row tenant', { tenantId: OTHER_TENANT_ID }],
    ['envelope tenant', { internalPayload: envelope({ tenantId: OTHER_TENANT_ID }) }],
    ['background job', { backgroundJobId: OTHER_JOB_ID }],
    ['event type', { eventType: 'system.test.other.v1' }],
    ['schema version', { schemaVersion: 2 }],
  ])('rejects a mismatched %s before publishing', async (_name, override) => {
    database.rows = [row(override)]
    const queue = queueRejectingUnexpectedPublish()
    const dispatcher = createDispatcher(queue)

    await expect(dispatcher.tick()).resolves.toEqual({ claimed: 1, dispatched: 0, failed: 1 })
    expect(queue.add).not.toHaveBeenCalled()
    expect(database.recordFailure).toHaveBeenCalledOnce()
  })

  it('continues when failure recording is ambiguous and the owner no longer has an active claim', async () => {
    database.rows = [row()]
    database.recordFailure.mockRejectedValueOnce(new Error('Outbox lease was lost before failure recording'))
    database.ownsActiveClaim.mockResolvedValueOnce(false)
    const queue = { add: vi.fn().mockRejectedValue(new Error('queue unavailable')) } as unknown as Queue<JobEnvelope>
    const dispatcher = createDispatcher(queue)

    await expect(dispatcher.tick()).resolves.toEqual({ claimed: 1, dispatched: 0, failed: 1 })
    expect(database.ownsActiveClaim).toHaveBeenCalledOnce()
  })

  it('surfaces failure-recording errors while the owner still has an active claim', async () => {
    database.rows = [row()]
    const recordingError = new Error('database write failed')
    database.recordFailure.mockRejectedValueOnce(recordingError)
    database.ownsActiveClaim.mockResolvedValueOnce(true)
    const queue = { add: vi.fn().mockRejectedValue(new Error('queue unavailable')) } as unknown as Queue<JobEnvelope>
    const dispatcher = createDispatcher(queue)

    await expect(dispatcher.tick()).rejects.toBe(recordingError)
  })
})

function createDispatcher(queue: Queue<JobEnvelope>): OutboxDispatcher {
  return new OutboxDispatcher(
    queue,
    { listActiveTenantIds: async () => [TENANT_ID] },
    'worker-test',
    reliability(),
  )
}

function row(override: Partial<ClaimedOutbox> = {}): ClaimedOutbox {
  return {
    id: '018f3df3-5bb0-7c24-a9e8-4d2435c66a14',
    tenantId: TENANT_ID,
    backgroundJobId: JOB_ID,
    eventType: 'system.test.echo.v1',
    schemaVersion: 1,
    internalPayload: envelope(),
    attempts: 1,
    createdAt: new Date('2026-07-22T00:00:00.000Z'),
    ...override,
  }
}

function envelope(override: Partial<JobEnvelope> = {}): JobEnvelope {
  return {
    jobId: JOB_ID,
    tenantId: TENANT_ID,
    generation: 0,
    type: 'system.test.echo.v1',
    schemaVersion: 1,
    ...override,
  }
}

function queueRejectingUnexpectedPublish(): Queue<JobEnvelope> {
  return { add: vi.fn().mockResolvedValue(undefined) } as unknown as Queue<JobEnvelope>
}

function reliability(): NodeConfig['reliability'] {
  return {
    jobAttempts: 3,
    outboxBatchSize: 10,
    outboxLeaseMs: 30_000,
    outboxPollMs: 1_000,
    outboxMaxAttempts: 5,
    outboxMaxAgeHours: 24,
    outboxMaxDelayMs: 60_000,
  } as NodeConfig['reliability']
}
