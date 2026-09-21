import { afterEach, describe, expect, it } from 'vitest'
import type { JobEnvelope } from '@aivoya/contracts'
import type { Queue } from 'bullmq'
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

  it('repairs a stale-heartbeat RUNNING job even while BullMQ still holds its record', async () => {
    // 回归：worker 被 kill / 重启时，BullMQ 留在 Redis 里的那条 job 记录不会消失。此前
    // reconciler 把「队列里还有它」当成任务还活着的证据、先于心跳判断直接跳过，于是僵死任务
    // 永远回收不掉——真机上一个 RUNNING 任务心跳停了 75 分钟仍在界面上转圈。心跳才是执行体
    // 活着的证据，队列里有没有记录都不改变这一点。
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedStaleRunningEchoJob({
      heartbeatAgeMs: fixture.reliability.jobStaleAfterMs + 1,
    })
    const queue = {
      getJob: async () => ({ id: `${job.id}-0` }),
    } as unknown as Queue<JobEnvelope>
    const reconciler = new JobReconciler(queue, fixture.tenants, fixture.reliability)

    await expect(reconciler.tick()).resolves.toMatchObject({ stale: 1 })
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'QUEUED' })
  })

  it('does not reset the outbox when a stale heartbeat is refreshed after the scan', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedStaleRunningEchoJob({
      heartbeatAgeMs: fixture.reliability.jobStaleAfterMs + 1,
    })
    const queue = {
      getJob: async () => {
        await fixture!.refreshHeartbeat(job)
        return undefined
      },
    } as unknown as Queue<JobEnvelope>
    const reconciler = new JobReconciler(queue, fixture.tenants, fixture.reliability)

    await expect(reconciler.tick()).resolves.toMatchObject({ stale: 0, rebuilt: 0 })
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'RUNNING' })
  })

  it('does not steal an unexpired outbox claim', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedAcceptedEchoJob()
    const leaseUntil = new Date(Date.now() + fixture.reliability.outboxLeaseMs)
    await fixture.claimOutbox(job, leaseUntil)
    const reconciler = new JobReconciler(fixture.queue, fixture.tenants, fixture.reliability)

    await expect(reconciler.tick()).resolves.toMatchObject({ rebuilt: 0 })
    await expect(fixture.readOutbox(job)).resolves.toMatchObject({
      status: 'CLAIMED',
      leaseOwner: 'active-dispatcher',
      leaseUntil,
    })
  })

  it('recovers an expired outbox claim', async () => {
    fixture = await createWorkerIntegrationFixture()
    const job = await fixture.seedAcceptedEchoJob()
    await fixture.claimOutbox(job, new Date(Date.now() - 1))
    const reconciler = new JobReconciler(fixture.queue, fixture.tenants, fixture.reliability)

    await expect(reconciler.tick()).resolves.toMatchObject({ rebuilt: 1 })
    await expect(fixture.readOutbox(job)).resolves.toMatchObject({
      status: 'PENDING',
      leaseOwner: null,
      leaseUntil: null,
    })
  })

  it('paginates beyond 500 non-repairable jobs without starving later jobs', async () => {
    fixture = await createWorkerIntegrationFixture()
    await fixture.seedFreshRunningEchoJobs(500)
    const repairable = await fixture.seedAcceptedEchoJob()
    const reconciler = new JobReconciler(fixture.queue, fixture.tenants, fixture.reliability)

    await expect(reconciler.tick()).resolves.toMatchObject({ inspected: 501, rebuilt: 1 })
    await expect(fixture.readOutbox(repairable)).resolves.toMatchObject({ status: 'PENDING' })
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
