import { afterEach, describe, expect, it } from 'vitest'
import { createWorkerIntegrationFixture, type WorkerIntegrationFixture } from '../testing/worker-integration-fixture.js'

describe('OutboxDispatcher', () => {
  let fixture: WorkerIntegrationFixture | undefined

  afterEach(async () => {
    await fixture?.close()
    fixture = undefined
  })

  it('publishes a deterministic BullMQ ID and commits QUEUED plus job.queued', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedAcceptedEchoJob()

    await expect(fixture.dispatcher.tick()).resolves.toEqual({ claimed: 1, dispatched: 1, failed: 0 })
    const queued = await fixture.queue.getJob(`${job.id}-0`)
    expect(queued?.data).toEqual({
      jobId: job.id,
      tenantId: job.tenantId,
      generation: 0,
      type: 'system.test.echo.v1',
      schemaVersion: 1,
    })
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'QUEUED' })
    await expect(fixture.readEventNames(job)).resolves.toEqual(['job.accepted', 'job.queued'])
  })

  it('retries after queue.add succeeds but database acknowledgement crashes without duplicating the queue job', async () => {
    fixture = await createWorkerIntegrationFixture({ throwAfterQueueAddOnce: true })
    const job = await fixture.seedAcceptedEchoJob()

    await expect(fixture.dispatcher.tick()).resolves.toMatchObject({ failed: 1 })
    expect(await fixture.queue.getJob(`${job.id}-0`)).not.toBeNull()
    await fixture.releaseOutboxLease(job)
    await expect(fixture.dispatcher.tick()).resolves.toMatchObject({ dispatched: 1 })
    expect(await fixture.queue.getJobs()).toHaveLength(1)
    await expect(fixture.readEventNames(job)).resolves.toEqual(['job.accepted', 'job.queued'])
  })

  it('uses configured queue attempts, dispatch batch, lease, and poll interval', async () => {
    const outboxLeaseMs = 5_000
    fixture = await createWorkerIntegrationFixture({
      reliability: {
        jobAttempts: 2,
        outboxBatchSize: 1,
        outboxLeaseMs,
        outboxPollMs: 5,
        outboxMaxAttempts: 3,
        outboxMaxAgeHours: 2,
        outboxMaxDelayMs: 80,
      },
    })
    await fixture.seedAcceptedEchoJobs(2)

    await expect(fixture.dispatcher.tick()).resolves.toMatchObject({ claimed: 1, dispatched: 1 })
    expect(fixture.observedLeaseDurations()).toContain(outboxLeaseMs)
    expect(fixture.queue.defaultJobOptions.attempts).toBe(2)
    const sleeper = fixture.observeDispatcherSleeps()
    await fixture.runDispatcherIterations(2)
    expect(sleeper.delays).toContain(5)
  })

  it('closes the BullMQ queue and its owned Redis connection', async () => {
    fixture = await createWorkerIntegrationFixture()
    const queue = fixture.queue

    await fixture.close()
    fixture = undefined

    expect(queue.redisConnection.status).toBe('end')
  })
})
