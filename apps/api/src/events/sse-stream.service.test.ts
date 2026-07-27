import type { NodeConfig } from '@aivoya/config'
import type { Response } from 'express'
import { describe, expect, it, vi } from 'vitest'
import { SseConnectionRegistry } from './sse-connection-registry.js'
import { SseStreamService } from './sse-stream.service.js'

vi.mock('@aivoya/database', async (importOriginal) => ({
  ...await importOriginal<typeof import('@aivoya/database')>(),
  EventStore: class {},
  withTenantTransaction: async (_context: unknown, callback: (tx: unknown) => unknown) => callback({}),
}))

describe('SseStreamService shutdown races', () => {
  it('abandons a preflight immediately when registry shutdown begins', async () => {
    let beginBounds!: () => void
    const boundsStarted = new Promise<void>((resolve) => { beginBounds = resolve })
    let resolveBounds!: (value: { oldest: bigint | null }) => void
    const bounds = new Promise<{ oldest: bigint | null }>((resolve) => { resolveBounds = resolve })
    const close = vi.fn(async () => undefined)
    const listener = {
      open: vi.fn(async (signal: AbortSignal) => {
        signal.addEventListener('abort', () => { void close() }, { once: true })
        return { wait: async () => undefined, close }
      }),
    }
    const registry = new SseConnectionRegistry(reliability())
    const service = new SseStreamService(
      listener as never,
      { authenticate: vi.fn() } as never,
      registry,
      { reliability: reliability() } as NodeConfig,
    )
    Object.assign(service as object, {
      store: {
        bounds: async () => { beginBounds(); return bounds },
        countVisibleAfter: async () => 0,
        replay: async () => ({ events: [], hasMore: false }),
      },
    })
    const response = new FakeResponse()
    const request = new AbortController()
    const streaming = service.stream({
      auth: {
        actorId: 'actor-1',
        tenantId: 'tenant-1',
        membershipId: 'membership-1',
        sessionId: 'session-1',
        permissions: ['job.read'],
      },
      sessionToken: 'session-token',
      requestId: 'request-1',
      cursor: 0n,
      response: response.asResponse(),
      signal: request.signal,
    })
    await boundsStarted

    await registry.broadcastShutdown()
    await registry.closeAll()
    const settled = await Promise.race([
      streaming.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 25)),
    ])

    request.abort()
    resolveBounds({ oldest: null })
    await streaming
    expect(settled).toBe(true)
    expect(response.flushHeaders).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalled()
    expect(response.writableEnded).toBe(true)
    expect(response.end).toHaveBeenCalledOnce()
  })

  it('ends the response when acquire is rejected by a closing registry', async () => {
    const registry = new SseConnectionRegistry(reliability())
    await registry.broadcastShutdown()
    const listener = { open: vi.fn() }
    const service = new SseStreamService(
      listener as never,
      { authenticate: vi.fn() } as never,
      registry,
      { reliability: reliability() } as NodeConfig,
    )
    const response = new FakeResponse()

    await service.stream({
      auth: {
        actorId: 'actor-1',
        tenantId: 'tenant-1',
        membershipId: 'membership-1',
        sessionId: 'session-1',
        permissions: ['job.read'],
      },
      sessionToken: 'session-token',
      requestId: 'request-1',
      cursor: 0n,
      response: response.asResponse(),
      signal: new AbortController().signal,
    })

    expect(listener.open).not.toHaveBeenCalled()
    expect(response.flushHeaders).not.toHaveBeenCalled()
    expect(response.writableEnded).toBe(true)
    expect(response.end).toHaveBeenCalledOnce()
  })
})

class FakeResponse {
  headersSent = false
  writableEnded = false
  destroyed = false
  writableLength = 0
  readonly status = vi.fn(() => this)
  readonly set = vi.fn(() => this)
  readonly flushHeaders = vi.fn(() => { this.headersSent = true })
  readonly end = vi.fn(() => { this.writableEnded = true })
  readonly write = vi.fn(() => true)

  asResponse(): Response {
    return this as unknown as Response
  }
}

function reliability(): NodeConfig['reliability'] {
  return {
    sseUserLimit: 2,
    sseTenantLimit: 3,
    sseInstanceLimit: 4,
    eventMaxReplay: 100,
    eventBatchSize: 10,
    sseMaxLifetimeMs: 60_000,
    sseHeartbeatMs: 30_000,
    sseSessionRevalidateMs: 30_000,
    sseIdlePollMs: 1_000,
    sseMaxBufferedFrames: 10,
    sseMaxBufferedBytes: 65_536,
    sseSlowClientMs: 100,
  } as NodeConfig['reliability']
}
