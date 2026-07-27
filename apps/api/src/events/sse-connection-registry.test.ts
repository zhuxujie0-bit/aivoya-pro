import type { NodeConfig } from '@aivoya/config'
import { describe, expect, it, vi } from 'vitest'
import {
  SseConnectionRegistry,
  SseRegistryClosingError,
} from './sse-connection-registry.js'

describe('SseConnectionRegistry', () => {
  it('notifies and closes only active streams during shutdown', async () => {
    const registry = new SseConnectionRegistry({
      sseUserLimit: 2,
      sseTenantLimit: 3,
      sseInstanceLimit: 4,
    } as NodeConfig['reliability'])
    const released = { notifyShutdown: vi.fn(async () => undefined), close: vi.fn(async () => undefined) }
    const active = { notifyShutdown: vi.fn(async () => undefined), close: vi.fn(async () => undefined) }
    const release = registry.acquire('actor-1', 'tenant-1', released)
    registry.acquire('actor-2', 'tenant-1', active)
    release()

    await registry.broadcastShutdown()
    await registry.closeAll()

    expect(released.notifyShutdown).not.toHaveBeenCalled()
    expect(released.close).not.toHaveBeenCalled()
    expect(active.notifyShutdown).toHaveBeenCalledOnce()
    expect(active.close).toHaveBeenCalledOnce()
  })

  it('rejects a connection acquired after shutdown begins', async () => {
    const registry = new SseConnectionRegistry({
      sseUserLimit: 2,
      sseTenantLimit: 3,
      sseInstanceLimit: 4,
    } as NodeConfig['reliability'])

    let finishNotification!: () => void
    const notification = new Promise<void>((resolve) => { finishNotification = resolve })
    registry.acquire('active-actor', 'tenant-1', {
      notifyShutdown: () => notification,
      close: async () => undefined,
    })
    const shuttingDown = registry.broadcastShutdown()

    expect(() => registry.acquire('actor-1', 'tenant-1'))
      .toThrow(SseRegistryClosingError)
    finishNotification()
    await shuttingDown
  })
})
