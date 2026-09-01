import type { JobEnvelope } from '@aivoya/contracts'
import type { NodeConfig } from '@aivoya/config'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { JobBlockedError } from './job-errors.js'
import { JobRunner } from './job-runner.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const jobId = '22222222-2222-4222-8222-222222222222'
const actorId = '33333333-3333-4333-8333-333333333333'
const requestId = '44444444-4444-4444-8444-444444444444'

const state = vi.hoisted(() => ({
  tx: {} as Record<string, unknown>,
  append: vi.fn(),
}))

vi.mock('@aivoya/database', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aivoya/database')>(),
  withTenantTransaction: async (_context: unknown, callback: (tx: unknown) => unknown) => callback(state.tx),
  EventStore: class {
    append = state.append
  },
}))

function transaction() {
  const job = {
    id: jobId, tenantId, type: 'system.test.echo.v1', status: 'QUEUED', generation: 0,
    resourceVersion: 0, requestedById: actorId, requestId, correlationId: null,
    input: { text: 'hello' }, result: null, errorCode: null, errorMessage: null,
    attemptCount: 0, maxAttempts: 5, progress: 0, heartbeatAt: null,
    startedAt: null, finishedAt: null, createdAt: new Date(), updatedAt: new Date(),
  }
  const attempts: Array<Record<string, unknown>> = []
  const deadLetters: Array<Record<string, unknown>> = []
  const updateMany = vi.fn(async ({ where, data }: {
    where: { status?: string; attemptCount?: number }
    data: Record<string, unknown>
  }) => {
    if ((where.status !== undefined && where.status !== job.status)
      || (where.attemptCount !== undefined && where.attemptCount !== job.attemptCount)) return { count: 0 }
    for (const [key, value] of Object.entries(data)) {
      if (key === 'attemptCount' && typeof value === 'object') job.attemptCount += 1
      else if (key === 'resourceVersion' && typeof value === 'object') job.resourceVersion += 1
      else (job as unknown as Record<string, unknown>)[key] = value
    }
    return { count: 1 }
  })
  return {
    job,
    attempts,
    deadLetters,
    backgroundJob: {
      findUniqueOrThrow: vi.fn(async () => job),
      findUnique: vi.fn(async () => job),
      updateMany,
    },
    parseJob: { findUnique: vi.fn(async () => null) },
    jobAttempt: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { attempts.push(data) }) },
    deadLetterEntry: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { deadLetters.push(data) }) },
  }
}

describe('JobRunner manual-reconciliation settlement', () => {
  beforeEach(() => {
    state.append.mockReset()
  })

  it('blocks uncertain submission without an automatic retry or dead letter', async () => {
    const tx = transaction()
    state.tx = tx
    const release = vi.fn(async () => undefined)
    const runner = new JobRunner(
      new Map([['system.test.echo.v1', {
        execute: async () => {
          throw new JobBlockedError(
            'HEYGEN_SUBMISSION_UNKNOWN',
            `HEYGEN_SUBMISSION_UNKNOWN job_id=${jobId}`,
          )
        },
      }]]),
      { jobHeartbeatMs: 60_000, jobTimeoutMs: 30_000 } as NodeConfig['reliability'],
      { release } as never,
    )
    const envelope: JobEnvelope = {
      jobId, tenantId, generation: 0, type: 'system.test.echo.v1', schemaVersion: 1,
    }

    await expect(runner.run({ data: envelope } as never)).rejects.toThrow('HEYGEN_SUBMISSION_UNKNOWN')

    expect(tx.job).toMatchObject({
      status: 'BLOCKED', attemptCount: 1, errorCode: 'HEYGEN_SUBMISSION_UNKNOWN',
    })
    expect(tx.attempts).toEqual([expect.objectContaining({ outcome: 'BLOCKED' })])
    expect(tx.deadLetters).toEqual([])
    expect(release).toHaveBeenCalledOnce()
    expect(state.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      name: 'job.blocked', publicPayload: expect.objectContaining({ status: 'BLOCKED' }),
    }))
  })
})
