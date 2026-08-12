import { describe, expect, it, vi } from 'vitest'

import { AgentRunSignalReflectionCoordinator } from './agent-run-signal-reflection.js'

describe('AgentRunSignalReflectionCoordinator', () => {
  it('turns a post-terminal authorized signal into an independent Reflection', async () => {
    const item = { eventId: 'event-1', run: { id: 'run-1' } }
    const pipeline = { reflectAuthorizedSignal: vi.fn(async () => undefined) }
    const markSignalCompleted = vi.fn(async () => undefined)
    const coordinator = new AgentRunSignalReflectionCoordinator({
      source: { listAuthorizedSignals: vi.fn(async () => [item]), markSignalCompleted,
        markSignalFailed: vi.fn(async () => undefined) }, pipeline: pipeline as never,
      batchSize: 20, intervalMs: 10_000, onError: vi.fn(),
    })
    await expect(coordinator.tick()).resolves.toEqual({ completed: 1, failed: 0 })
    expect(pipeline.reflectAuthorizedSignal).toHaveBeenCalledWith(item.run, item.eventId)
    expect(markSignalCompleted).toHaveBeenCalledWith(item)
  })
})
