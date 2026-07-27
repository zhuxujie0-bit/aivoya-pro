import { Client } from 'pg'

export interface PgEventSubscription {
  wait(timeoutMs: number): Promise<void>
  close(): Promise<void>
}

export class PgEventListenerClosedError extends Error {
  readonly code = 'SSE_CLOSED'
}

export class PgEventListener {
  constructor(private readonly databaseUrl: string) {}

  async open(signal: AbortSignal): Promise<PgEventSubscription> {
    if (signal.aborted) throw new PgEventListenerClosedError('SSE_CLOSED')
    const client = new Client({
      connectionString: this.databaseUrl,
      application_name: 'aivoya-api-sse-listener',
    })
    await client.connect()
    try {
      await client.query('LISTEN aivoya_system_events')
    } catch (error: unknown) {
      await client.end().catch(() => undefined)
      throw error
    }

    let pendingNotification = false
    let closed = false
    let failure: Error | undefined
    let waiter: { resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | undefined
    let closePromise: Promise<void> | undefined

    const settleWaiter = (error?: Error): void => {
      const current = waiter
      waiter = undefined
      if (!current) return
      clearTimeout(current.timer)
      if (error) current.reject(error)
      else current.resolve()
    }
    const onNotification = (): void => {
      if (waiter) settleWaiter()
      else pendingNotification = true
    }
    const onError = (error: Error): void => {
      failure = error
      settleWaiter(error)
    }
    const close = (): Promise<void> => {
      if (closePromise) return closePromise
      closed = true
      signal.removeEventListener('abort', onAbort)
      client.off('notification', onNotification)
      client.off('error', onError)
      settleWaiter()
      closePromise = client.end().catch(() => undefined)
      return closePromise
    }
    const onAbort = (): void => { void close() }

    client.on('notification', onNotification)
    client.on('error', onError)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) {
      await close()
      throw new PgEventListenerClosedError('SSE_CLOSED')
    }

    return {
      wait: async (timeoutMs: number): Promise<void> => {
        if (failure) throw failure
        if (closed || signal.aborted) return
        if (pendingNotification) {
          pendingNotification = false
          return
        }
        if (waiter) throw new Error('Only one PostgreSQL event wait may be active')
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            waiter = undefined
            resolve()
          }, timeoutMs)
          waiter = { resolve, reject, timer }
        })
      },
      close,
    }
  }
}
