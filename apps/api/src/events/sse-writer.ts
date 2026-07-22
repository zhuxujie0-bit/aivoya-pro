import type { NodeConfig } from '@aivoya/config'
import type { SystemEventEnvelope } from '@aivoya/contracts'
import type { Response } from 'express'

export class SseWriteError extends Error {
  constructor(readonly code: 'SSE_BACKPRESSURE_LIMIT' | 'SSE_SLOW_CLIENT' | 'SSE_CLOSED') {
    super(code)
  }
}

export class SseWriter {
  private tail: Promise<void> = Promise.resolve()
  private bufferedFrames = 0
  private bufferedBytes = 0

  constructor(
    private readonly response: Response,
    private readonly reliability: NodeConfig['reliability'],
  ) {}

  event(value: SystemEventEnvelope): Promise<void> {
    return this.enqueue(
      `id: ${value.streamId}\nevent: ${value.name}\ndata: ${JSON.stringify(value)}\n\n`,
    )
  }

  heartbeat(): Promise<void> {
    return this.enqueue(`: heartbeat ${Date.now()}\n\n`)
  }

  private enqueue(frame: string): Promise<void> {
    if (this.response.writableEnded || this.response.destroyed) {
      return Promise.reject(new SseWriteError('SSE_CLOSED'))
    }
    const bytes = Buffer.byteLength(frame)
    if (this.bufferedFrames + 1 > this.reliability.sseMaxBufferedFrames
      || this.bufferedBytes + bytes > this.reliability.sseMaxBufferedBytes) {
      return Promise.reject(new SseWriteError('SSE_BACKPRESSURE_LIMIT'))
    }

    this.bufferedFrames += 1
    this.bufferedBytes += bytes
    const operation = this.tail.then(() => this.write(frame))
    this.tail = operation.catch(() => undefined)
    return operation.finally(() => {
      this.bufferedFrames -= 1
      this.bufferedBytes -= bytes
    })
  }

  private async write(frame: string): Promise<void> {
    if (this.response.writableEnded || this.response.destroyed) {
      throw new SseWriteError('SSE_CLOSED')
    }
    if (!this.response.write(frame)) await this.waitForDrain()
  }

  private async waitForDrain(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: SseWriteError): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.response.off('drain', onDrain)
        this.response.off('close', onClose)
        this.response.off('error', onError)
        if (error) reject(error)
        else resolve()
      }
      const onDrain = (): void => finish()
      const onClose = (): void => finish(new SseWriteError('SSE_CLOSED'))
      const onError = (): void => finish(new SseWriteError('SSE_CLOSED'))
      const timer = setTimeout(
        () => finish(new SseWriteError('SSE_SLOW_CLIENT')),
        this.reliability.sseSlowClientMs,
      )
      this.response.once('drain', onDrain)
      this.response.once('close', onClose)
      this.response.once('error', onError)
    })
  }
}
