import { QuotaService } from '@aivoya/database'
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

const completed = (echoed: string) => ({ echoed, completedAt: new Date().toISOString() })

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

  it('uses persisted attempts when rebuilt BullMQ deliveries reset attemptsMade to zero', async () => {
    fixture = await createWorkerIntegrationFixture({ processor: processorThatFailsRetryably() })
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 3 })

    for (let delivery = 0; delivery < 3; delivery += 1) {
      await expect(fixture.runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow(/PROVIDER_TRANSIENT/)
    }

    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'DEAD', attemptCount: 3 })
    await expect(fixture.readAttempts(job)).resolves.toEqual([
      expect.objectContaining({ attemptNumber: 1, outcome: 'RETRY' }),
      expect.objectContaining({ attemptNumber: 2, outcome: 'RETRY' }),
      expect.objectContaining({ attemptNumber: 3, outcome: 'DEAD' }),
    ])
  })

  it('fences progress and success from an execution superseded by a newer attempt', async () => {
    fixture = await createWorkerIntegrationFixture()
    let releaseFirst!: (value: ReturnType<typeof completed>) => void
    let firstContext!: { reportProgress(progress: number): Promise<void> }
    let markStarted!: () => void
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    const firstResult = new Promise<ReturnType<typeof completed>>((resolve) => { releaseFirst = resolve })
    const firstRunner = fixture.createRunner({
      async execute(_input, context) {
        firstContext = context
        markStarted()
        return firstResult
      },
    })
    const secondRunner = fixture.createRunner({ execute: async () => completed('new execution') })
    const job = await fixture.seedQueuedEchoJob()

    const staleRun = firstRunner.run(fixture.bullJob(job, 0) as never)
    await started
    await fixture.forceRequeue(job)
    await secondRunner.run(fixture.bullJob(job, 0) as never)
    await firstContext.reportProgress(75)
    releaseFirst(completed('stale execution'))
    await staleRun

    await expect(fixture.readJob(job)).resolves.toMatchObject({
      status: 'SUCCEEDED', progress: 100, result: { echoed: 'new execution' }, attemptCount: 2,
    })
    await expect(fixture.readUsageLedger(job)).resolves.toHaveLength(2)
  })

  it('propagates quota settlement failures without classifying the job as processor failure', async () => {
    fixture = await createWorkerIntegrationFixture()
    class FailingCommitQuota extends QuotaService {
      override async commit(): Promise<never> {
        throw new Error('SETTLEMENT_DB_DOWN')
      }
    }
    const runner = fixture.createRunner({ execute: async () => completed('hello') }, new FailingCommitQuota())
    const job = await fixture.seedQueuedEchoJob()

    await expect(runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow('SETTLEMENT_DB_DOWN')

    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'RUNNING', attemptCount: 1 })
    await expect(fixture.readTestJobQuota()).resolves.toEqual({ used: 0n, reserved: 1n })
    expect(await fixture.countDeadLetters(job)).toBe(0)
  })

  it('times out a processor that ignores AbortSignal at the configured deadline', async () => {
    fixture = await createWorkerIntegrationFixture({
      reliability: { jobTimeoutMs: 25, jobHeartbeatMs: 5, jobAttempts: 1 },
      processor: { execute: async () => {
        await new Promise((resolve) => setTimeout(resolve, 150))
        return completed('too late')
      } },
    })
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })
    const startedAt = Date.now()

    await expect(fixture.runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow(/JOB_TIMEOUT after 25ms/)
    expect(Date.now() - startedAt).toBeLessThan(100)
    await new Promise((resolve) => setTimeout(resolve, 160))
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'DEAD', errorCode: 'JOB_TIMEOUT' })
  })

  it('settles success when processor completion races an unawaited committed progress update', async () => {
    fixture = await createWorkerIntegrationFixture()
    let progressDone!: Promise<void>
    const runner = fixture.createRunner({
      async execute(_input, context) {
        progressDone = context.reportProgress(40)
        return completed('progress raced success')
      },
    })
    const job = await fixture.seedQueuedEchoJob()

    await runner.run(fixture.bullJob(job, 0) as never)
    await progressDone

    await expect(fixture.readJob(job)).resolves.toMatchObject({
      status: 'SUCCEEDED', progress: 100, result: { echoed: 'progress raced success' }, attemptCount: 1,
    })
  })

  it('settles timeout when it races an unawaited committed progress update', async () => {
    fixture = await createWorkerIntegrationFixture({
      reliability: { jobTimeoutMs: 25, jobHeartbeatMs: 5, jobAttempts: 1 },
    })
    let progressDone!: Promise<void>
    const runner = fixture.createRunner({
      async execute(_input, context) {
        progressDone = context.reportProgress(40)
        await new Promise((resolve) => setTimeout(resolve, 150))
        return completed('too late')
      },
    })
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 1 })

    await expect(runner.run(fixture.bullJob(job, 0) as never)).rejects.toThrow(/JOB_TIMEOUT after 25ms/)
    await progressDone

    await expect(fixture.readJob(job)).resolves.toMatchObject({
      status: 'DEAD', progress: 40, errorCode: 'JOB_TIMEOUT', attemptCount: 1,
    })
  })
})
