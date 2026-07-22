import { afterEach, describe, expect, it } from 'vitest'
import { JobReconciler } from './job-reconciler.js'
import { createWorkerIntegrationFixture, type WorkerIntegrationFixture } from '../testing/worker-integration-fixture.js'

describe('JobReconciler', () => {
  let fixture: WorkerIntegrationFixture | undefined

  afterEach(async () => {
    await fixture?.close()
    fixture = undefined
  })

  it('requeues PostgreSQL nonterminal jobs after Redis is flushed', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedQueuedEchoJob()
    await fixture.queue.obliterate({ force: true })
    const reconciler = new JobReconciler(fixture.queue, fixture.tenants, fixture.reliability)

    await expect(reconciler.tick()).resolves.toMatchObject({ rebuilt: 1 })
    await fixture.dispatcher.tick()
    expect(await fixture.queue.getJob(`${job.id}-0`)).not.toBeNull()
  })

  it('repairs a RUNNING job with a stale heartbeat and no BullMQ job', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedStaleRunningEchoJob({
      heartbeatAgeMs: fixture.reliability.jobStaleAfterMs + 1,
    })
    const reconciler = new JobReconciler(fixture.queue, fixture.tenants, fixture.reliability)

    await expect(reconciler.tick()).resolves.toMatchObject({ stale: 1, rebuilt: 1 })
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'QUEUED' })
  })

  it('uses configured stale and reconciliation intervals', async () => {
    fixture = await createWorkerIntegrationFixture({
      reliability: { jobStaleAfterMs: 25, reconcileIntervalMs: 7 },
    })
    const job = await fixture.seedStaleRunningEchoJob({ heartbeatAgeMs: 26 })
    const reconciler = new JobReconciler(fixture.queue, fixture.tenants, fixture.reliability)

    await expect(reconciler.tick()).resolves.toMatchObject({ stale: 1, rebuilt: 1 })
    const delays: number[] = []
    const controller = new AbortController()
    let ticks = 0
    const originalTick = reconciler.tick.bind(reconciler)
    reconciler.tick = async () => {
      const summary = await originalTick()
      ticks += 1
      if (ticks === 2) controller.abort()
      return summary
    }
    const originalTimeout = globalThis.setTimeout
    globalThis.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
      delays.push(Number(delay))
      return originalTimeout(callback, delay, ...args)
    }) as typeof setTimeout
    try {
      await reconciler.run(controller.signal)
    } finally {
      globalThis.setTimeout = originalTimeout
    }
    expect(delays).toContain(7)
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'QUEUED' })
  })
})
