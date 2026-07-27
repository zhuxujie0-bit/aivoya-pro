import { EventEmitter } from 'node:events'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import type { Response } from 'express'
import { describe, expect, it, vi } from 'vitest'
import { SseWriter } from './sse-writer.js'

describe('SseWriter', () => {
  it('writes the server shutdown control event', async () => {
    const response = new FakeResponse(true)
    const writer = new SseWriter(response.asResponse(), reliability({}))

    await writer.shutdown()

    expect(response.write).toHaveBeenCalledWith(
      'event: shutdown\ndata: {"reason":"server_shutdown"}\n\n',
    )
  })

  it('rejects a frame that exceeds the configured byte budget', async () => {
    const response = new FakeResponse(true)
    const writer = new SseWriter(response.asResponse(), reliability({
      SSE_MAX_BUFFERED_BYTES: '8',
    }))

    await expect(writer.heartbeat()).rejects.toMatchObject({ code: 'SSE_BACKPRESSURE_LIMIT' })
    expect(response.write).not.toHaveBeenCalled()
  })

  it('counts an in-flight blocked frame against the configured frame budget', async () => {
    const response = new FakeResponse(false)
    const writer = new SseWriter(response.asResponse(), reliability({
      SSE_MAX_BUFFERED_FRAMES: '1',
      SSE_SLOW_CLIENT_MS: '100',
    }))

    const first = writer.heartbeat()
    await expect(writer.heartbeat()).rejects.toMatchObject({ code: 'SSE_BACKPRESSURE_LIMIT' })
    response.emit('drain')
    await expect(first).resolves.toBeUndefined()
  })

  it('counts bytes retained by the response when writes keep returning true', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(0)
    const response = new FakeResponse(true, true)
    const frameBytes = Buffer.byteLength(': heartbeat 0\n\n')
    const writer = new SseWriter(response.asResponse(), reliability({
      SSE_MAX_BUFFERED_BYTES: String((frameBytes * 3) - 1),
    }))

    await expect(writer.heartbeat()).resolves.toBeUndefined()
    await expect(writer.heartbeat()).resolves.toBeUndefined()
    await expect(writer.heartbeat()).rejects.toMatchObject({
      code: 'SSE_BACKPRESSURE_LIMIT',
    })
    expect(response.write).toHaveBeenCalledTimes(2)
    now.mockRestore()
  })

  it('counts frames retained by the response when writes keep returning true', async () => {
    const response = new FakeResponse(true, true)
    const writer = new SseWriter(response.asResponse(), reliability({
      SSE_MAX_BUFFERED_FRAMES: '2',
    }))

    await expect(writer.heartbeat()).resolves.toBeUndefined()
    await expect(writer.heartbeat()).resolves.toBeUndefined()
    await expect(writer.heartbeat()).rejects.toMatchObject({
      code: 'SSE_BACKPRESSURE_LIMIT',
    })
    expect(response.write).toHaveBeenCalledTimes(2)
  })

  it('stops waiting for a slow client at the configured deadline', async () => {
    const response = new FakeResponse(false)
    const writer = new SseWriter(response.asResponse(), reliability({
      SSE_SLOW_CLIENT_MS: '10',
    }))

    await expect(writer.heartbeat()).rejects.toMatchObject({ code: 'SSE_SLOW_CLIENT' })
    expect(response.listenerCount('drain')).toBe(0)
    expect(response.listenerCount('close')).toBe(0)
    expect(response.listenerCount('error')).toBe(0)
  })
})

class FakeResponse extends EventEmitter {
  writableEnded = false
  destroyed = false
  writableLength = 0
  readonly write: ReturnType<typeof vi.fn>

  constructor(writable: boolean, retainWrittenBytes = false) {
    super()
    this.write = vi.fn((frame: string) => {
      if (retainWrittenBytes) this.writableLength += Buffer.byteLength(frame)
      return writable
    })
  }

  asResponse(): Response {
    return this as unknown as Response
  }
}

function reliability(overrides: Record<string, string>): NodeConfig['reliability'] {
  return loadNodeConfig({
    NODE_ENV: 'test',
    APP_ENV: 'test',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379',
    WEB_ORIGIN: 'http://127.0.0.1:3344',
    DEV_LOGIN_ENABLED: 'false',
    ...overrides,
  }, 'api').reliability
}
