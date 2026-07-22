import { afterEach, describe, expect, it } from 'vitest'
import { createWorkerIntegrationFixture, type WorkerIntegrationFixture } from '../testing/worker-integration-fixture.js'

function processorThatWaitsForAbort() {
  return {
    execute: (_input: unknown, context: { signal: AbortSignal }) => new Promise<never>((_, reject) => {
      context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true })
    }),
  }
}

function processorThatFailsRetryably() {
  return { execute: async () => { throw Object.assign(new Error('provider unavailable'), { status: 503 }) } }
}

describe('JobRunner', () => {
  let fixture: WorkerIntegrationFixture | undefined

  afterEach(async () => {
    await fixture?.close()
    fixture = undefined
  })

  it('creates one echo result when the same BullMQ envelope is delivered twice', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedQueuedEchoJob()
    await fixture.runner.run(fixture.bullJob(job, 0) as never)
    await fixture.runner.run(fixture.bullJob(job, 0) as never)

    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'SUCCEEDED', result: { echoed: 'hello' } })
    expect(await fixture.countEchoResults(job)).toBe(1)
    await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 1n, reserved: 0n })
    await expect(fixture.readUsageLedger(job)).resolves.toEqual([
      { action: 'RESERVE', operationKey: `job:${job.id}:g0:reserve`, reserveOperationKey: null },
      { action: 'COMMIT', operationKey: `job:${job.id}:g0:commit`, reserveOperationKey: `job:${job.id}:g0:reserve` },
    ])
    await expect(fixture.readEventNames(job)).resolves.toEqual([
      'job.accepted', 'job.queued', 'job.running', 'job.progress', 'job.succeeded',
    ])
  })

  it('records QUEUED before RUNNING when Redis exposes an ACCEPTED job before dispatcher acknowledgement', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedAcceptedEchoJob()

    await fixture.runner.run(fixture.bullJob(job, 0) as never)
    await fixture.dispatcher.tick()

    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'SUCCEEDED' })
    await expect(fixture.readEventNames(job)).resolves.toEqual([
      'job.accepted', 'job.queued', 'job.running', 'job.progress', 'job.succeeded',
    ])
  })

  it('dead-letters a terminal timeout and releases the quota once', async () => {
    fixture = await createWorkerIntegrationFixture({
      reliability: { jobTimeoutMs: 25, jobHeartbeatMs: 5, jobAttempts: 1 },
      processor: processorThatWaitsForAbort(),
    })
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })
    await expect(fixture.runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow(/JOB_TIMEOUT after 25ms/)
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'DEAD', errorCode: 'JOB_TIMEOUT', attemptCount: 1 })
    expect(await fixture.countDeadLetters(job)).toBe(1)
    await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 0n, reserved: 0n })
  })

  it('keeps the reserve during a retryable nonterminal attempt', async () => {
    fixture = await createWorkerIntegrationFixture({ processor: processorThatFailsRetryably() })
    const job = await fixture.seedQueuedEchoJob()
    await expect(fixture.runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow(/PROVIDER_TRANSIENT/)
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'QUEUED', attemptCount: 1 })
    await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 0n, reserved: 1n })
  })

  it('marks validation failures DEAD without a retry', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedQueuedEchoJob({ input: { text: '' } })
    await expect(fixture.runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow(/JOB_INPUT_INVALID/)
    await expect(fixture.runner.run(fixture.bullJob(job, 0) as never)).resolves.toBeUndefined()
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'DEAD', attemptCount: 1 })
    expect(await fixture.countDeadLetters(job)).toBe(1)
  })
})
