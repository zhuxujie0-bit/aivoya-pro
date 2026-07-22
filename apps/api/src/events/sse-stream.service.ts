import { HttpException, Inject, Injectable } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import type { SystemEventEnvelope } from '@aivoya/contracts'
import { EventStore, withTenantTransaction } from '@aivoya/database'
import type { Response } from 'express'
import type { AuthContext } from '../auth/auth-context.js'
import { SessionService } from '../auth/session.service.js'
import {
  PgEventListener,
  PgEventListenerClosedError,
  type PgEventSubscription,
} from './pg-event-listener.js'
import {
  SseConnectionLimitError,
  SseConnectionRegistry,
  SseRegistryClosingError,
  type SseConnectionLease,
} from './sse-connection-registry.js'
import { SseWriteError, SseWriter } from './sse-writer.js'

type StreamInput = Readonly<{
  auth: AuthContext
  sessionToken: string
  requestId: string
  cursor: bigint
  response: Response
  signal: AbortSignal
}>

export const EVENTS_NODE_CONFIG = Symbol('EVENTS_NODE_CONFIG')

@Injectable()
export class SseStreamService {
  private readonly store = new EventStore()

  constructor(
    @Inject(PgEventListener) private readonly listener: PgEventListener,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SseConnectionRegistry) private readonly registry: SseConnectionRegistry,
    @Inject(EVENTS_NODE_CONFIG) private readonly config: NodeConfig,
  ) {}

  async stream(input: StreamInput): Promise<void> {
    let release: SseConnectionLease | undefined
    let subscription: PgEventSubscription | undefined
    let writer: SseWriter | undefined
    let streamSignal = input.signal
    let propagateError = false
    try {
      try {
        release = this.registry.acquire(input.auth.actorId, input.auth.tenantId, {
          notifyShutdown: async () => { await writer?.shutdown() },
          close: async () => {
            await subscription?.close()
            if (input.response.headersSent && !input.response.writableEnded) input.response.end()
          },
        })
        streamSignal = AbortSignal.any([input.signal, release.signal])
      } catch (error: unknown) {
        if (error instanceof SseRegistryClosingError) return
        if (error instanceof SseConnectionLimitError) {
          throw new HttpException({ code: error.code }, 429)
        }
        throw error
      }

      if (streamSignal.aborted) return
      subscription = await this.listener.open(streamSignal)
      if (streamSignal.aborted) return
      const transactionContext = {
        tenantId: input.auth.tenantId,
        actorId: input.auth.actorId,
        requestId: input.requestId,
      }
      const preflight = await untilAborted(withTenantTransaction(transactionContext, async (tx) => ({
        bounds: await this.store.bounds(tx, input.auth.tenantId),
        count: await this.store.countVisibleAfter(tx, {
          tenantId: input.auth.tenantId,
          actorId: input.auth.actorId,
          after: input.cursor,
        }),
      })), streamSignal)
      if (preflight === ABORTED || streamSignal.aborted) return
      if (input.cursor > 0n
        && preflight.bounds.oldest !== null
        && input.cursor < preflight.bounds.oldest - 1n) {
        throw new HttpException({ code: 'EVENT_CURSOR_EXPIRED' }, 409)
      }
      if (preflight.count > this.config.reliability.eventMaxReplay) {
        throw new HttpException({ code: 'EVENT_BACKLOG_TOO_LARGE' }, 409)
      }

      if (streamSignal.aborted) return
      writer = new SseWriter(input.response, this.config.reliability)
      if (streamSignal.aborted) return
      input.response.status(200).set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      }).flushHeaders()
      if (streamSignal.aborted) return

      await this.runStream(
        { ...input, signal: streamSignal },
        transactionContext,
        subscription,
        writer,
      )
    } catch (error: unknown) {
      if (!(error instanceof SseWriteError && error.code === 'SSE_CLOSED')
        && !(error instanceof PgEventListenerClosedError)) {
        propagateError = true
        throw error
      }
    } finally {
      release?.()
      await subscription?.close()
      if (!input.response.writableEnded
        && (!propagateError || input.response.headersSent)) input.response.end()
    }
  }

  private async runStream(
    input: StreamInput,
    transactionContext: { tenantId: string; actorId: string; requestId: string },
    subscription: PgEventSubscription,
    writer: SseWriter,
  ): Promise<void> {
    const reliable = this.config.reliability
    const startedAt = Date.now()
    const lifetimeAt = startedAt + reliable.sseMaxLifetimeMs
    let heartbeatAt = startedAt + reliable.sseHeartbeatMs
    let sessionCheckAt = startedAt + reliable.sseSessionRevalidateMs
    let cursor = input.cursor

    while (!input.signal.aborted
      && !input.response.writableEnded
      && !input.response.destroyed) {
      const page = await withTenantTransaction(transactionContext, (tx) => this.store.replay(tx, {
        tenantId: input.auth.tenantId,
        actorId: input.auth.actorId,
        after: cursor,
        limit: reliable.eventBatchSize,
      }))
      for (const event of page.events) {
        const envelope: SystemEventEnvelope = {
          streamId: event.streamId.toString(),
          eventId: event.eventId,
          name: event.name,
          schemaVersion: event.schemaVersion,
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId,
          resourceVersion: event.resourceVersion,
          payload: event.publicPayload as Record<string, unknown>,
          occurredAt: event.occurredAt.toISOString(),
        }
        await writer.event(envelope)
        cursor = event.streamId
      }

      const now = Date.now()
      if (now >= lifetimeAt) break
      if (now >= sessionCheckAt) {
        if (!await this.sessionRemainsValid(input)) break
        sessionCheckAt = Date.now() + reliable.sseSessionRevalidateMs
      }
      if (Date.now() >= heartbeatAt) {
        await writer.heartbeat()
        heartbeatAt = Date.now() + reliable.sseHeartbeatMs
      }
      if (page.hasMore) continue

      const waitMs = Math.max(1, Math.min(
        reliable.sseIdlePollMs,
        lifetimeAt - Date.now(),
        heartbeatAt - Date.now(),
        sessionCheckAt - Date.now(),
      ))
      await subscription.wait(waitMs)
    }
  }

  private async sessionRemainsValid(input: StreamInput): Promise<boolean> {
    const principal = await this.sessions.authenticate(input.sessionToken)
    return Boolean(principal
      && principal.userId === input.auth.actorId
      && principal.tenantId === input.auth.tenantId
      && principal.membershipId === input.auth.membershipId
      && principal.sessionId === input.auth.sessionId
      && principal.permissions.includes('job.read'))
  }
}

const ABORTED = Symbol('SSE_STREAM_ABORTED')

async function untilAborted<T>(operation: Promise<T>, signal: AbortSignal): Promise<T | typeof ABORTED> {
  if (signal.aborted) return ABORTED
  let abort!: () => void
  const aborted = new Promise<typeof ABORTED>((resolve) => {
    abort = () => resolve(ABORTED)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([operation, aborted])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
