import { describe, expect, it, vi } from 'vitest'

import { AgentRunRecoveryCoordinator } from './agent-run-recovery.js'
import { recoverableSignalsFrom, rotateTenantIds } from './prisma-agent-run-pipeline-persistence.js'

describe('AgentRunRecoveryCoordinator', () => {
  const eventRef = 'system-event:11111111-1111-4111-8111-111111111111'
  it('actually resumes terminal Runs whose FINAL pipeline is incomplete', async () => {
    const item = { run: { id: 'run-1' }, terminal: { status: 'FAILED' } }
    const pipeline = { resume: vi.fn(async () => undefined) }
    const coordinator = new AgentRunRecoveryCoordinator({
      source: {
        listRecoverable: vi.fn(async () => [item]),
        markRecoveryFailed: vi.fn(async () => undefined),
      },
      pipeline: pipeline as never, batchSize: 20, intervalMs: 10_000, onError: vi.fn(),
    })
    await expect(coordinator.tick()).resolves.toEqual({ recovered: 1, failed: 0 })
    expect(pipeline.resume).toHaveBeenCalledWith(item.run, item.terminal)
  })

  it('restores only deterministic eligibility signals from the terminal Journal entry', () => {
    expect(recoverableSignalsFrom({
      humanCorrection: true, majorEventRef: eventRef,
      ignoredSecret: 'must-not-be-recovered', importantSuccess: 'not-a-boolean',
    })).toEqual({
      humanCorrection: true, majorEventRef: eventRef,
    })
    expect(recoverableSignalsFrom(null)).toEqual({})
  })

  it('rotates the tenant scan order so a small batch cannot permanently starve later tenants', () => {
    expect(rotateTenantIds(['tenant-a', 'tenant-b', 'tenant-c'], 1))
      .toEqual(['tenant-b', 'tenant-c', 'tenant-a'])
    expect(rotateTenantIds(['tenant-a', 'tenant-b', 'tenant-c'], 4))
      .toEqual(['tenant-b', 'tenant-c', 'tenant-a'])
  })

  it('backs off a failed claimed Run and continues the rest of the batch', async () => {
    const first = { run: { id: 'run-1' }, terminal: { status: 'FAILED' } }
    const second = { run: { id: 'run-2' }, terminal: { status: 'FAILED' } }
    const markRecoveryFailed = vi.fn(async () => undefined)
    const onError = vi.fn()
    const pipeline = { resume: vi.fn(async (run: { id: string }) => {
      if (run.id === 'run-1') throw new Error('reflection provider unavailable')
    }) }
    const coordinator = new AgentRunRecoveryCoordinator({
      source: { listRecoverable: vi.fn(async () => [first, second]), markRecoveryFailed },
      pipeline: pipeline as never, batchSize: 20, intervalMs: 10_000, onError,
    })

    await expect(coordinator.tick()).resolves.toEqual({ recovered: 1, failed: 1 })
    expect(markRecoveryFailed).toHaveBeenCalledWith(first)
    expect(pipeline.resume).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledWith('run-1')
  })
})
