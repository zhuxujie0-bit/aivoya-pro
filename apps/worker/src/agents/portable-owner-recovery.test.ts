import { describe, expect, it, vi } from 'vitest'

import { PortableOwnerRecoveryCoordinator } from './portable-owner-recovery.js'

describe('PortableOwnerRecoveryCoordinator', () => {
  it('repairs only Owner Journal/terminal/Summary/Reflection after core commit', async () => {
    const item = { run: { id: 'run-1' }, terminal: { status: 'SUCCEEDED', outcome: 'UNKNOWN',
      outputRefs: [{ kind: 'controlled-artifact', id: 'artifact-1' }], signals: {} } }
    const source = { listRecoverable: vi.fn(async () => [item]), markRecoveryFailed: vi.fn() }
    const pipeline = { resume: vi.fn(async () => ({ repaired: true })) }
    const coordinator = new PortableOwnerRecoveryCoordinator({ source: source as never,
      pipeline: pipeline as never, batchSize: 10, onError: vi.fn() })

    await expect(coordinator.tick()).resolves.toEqual({ recovered: 1, failed: 0 })
    expect(pipeline.resume).toHaveBeenCalledWith(item.run, item.terminal)
  })

  it('leases failure handling without touching Portable business data', async () => {
    const item = { run: { id: 'run-1' }, terminal: { status: 'FAILED', outcome: 'UNKNOWN',
      outputRefs: [], signals: {} } }
    const source = { listRecoverable: vi.fn(async () => [item]), markRecoveryFailed: vi.fn(async () => undefined) }
    const pipeline = { resume: vi.fn(async () => { throw new Error('summary unavailable') }) }
    const onError = vi.fn()
    const coordinator = new PortableOwnerRecoveryCoordinator({ source: source as never,
      pipeline: pipeline as never, batchSize: 10, onError })

    await expect(coordinator.tick()).resolves.toEqual({ recovered: 0, failed: 1 })
    expect(source.markRecoveryFailed).toHaveBeenCalledWith(item)
    expect(onError).toHaveBeenCalledWith('run-1')
  })
})
