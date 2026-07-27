import type { SystemEventEnvelope } from '@aivoya/contracts'
import { Prisma } from '../generated/prisma/client.js'

const STREAM_ADVISORY_LOCK = 7_456_219_041n
const EVENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1_000

export type SystemEventName = SystemEventEnvelope['name']
export type SystemEventAggregateType = SystemEventEnvelope['aggregateType']

export type AppendSystemEventInput = {
  tenantId: string
  visibility: 'TENANT' | 'ACTOR'
  targetActorId?: string
  name: SystemEventName
  schemaVersion: 1
  aggregateType: SystemEventAggregateType
  aggregateId: string
  resourceVersion: number
  publicPayload: Prisma.InputJsonObject
  requestId: string
  correlationId?: string
  causationId?: string
  actorId?: string
  occurredAt: Date
}

export type SystemEventRecord = {
  streamId: bigint
  eventId: string
  tenantId: string
  name: SystemEventName
  schemaVersion: number
  aggregateType: SystemEventAggregateType
  aggregateId: string
  resourceVersion: number
  publicPayload: Prisma.JsonValue
  occurredAt: Date
}

export type SystemEventPage = {
  events: SystemEventRecord[]
  hasMore: boolean
}

export class EventStore {
  async append(
    tx: Prisma.TransactionClient,
    input: AppendSystemEventInput,
  ): Promise<SystemEventRecord> {
    if ((input.visibility === 'ACTOR') !== Boolean(input.targetActorId)) {
      throw new TypeError('ACTOR visibility requires targetActorId and TENANT visibility forbids it')
    }

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${STREAM_ADVISORY_LOCK})`
    const event = await tx.systemEvent.create({
      data: {
        tenantId: input.tenantId,
        visibility: input.visibility,
        ...(input.targetActorId === undefined ? {} : { targetActorId: input.targetActorId }),
        name: input.name,
        schemaVersion: input.schemaVersion,
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        resourceVersion: input.resourceVersion,
        publicPayload: input.publicPayload,
        requestId: input.requestId,
        ...(input.correlationId === undefined ? {} : { correlationId: input.correlationId }),
        ...(input.causationId === undefined ? {} : { causationId: input.causationId }),
        ...(input.actorId === undefined ? {} : { actorId: input.actorId }),
        occurredAt: input.occurredAt,
        expiresAt: new Date(Date.now() + EVENT_RETENTION_MS),
      },
    })
    await tx.$executeRaw`SELECT pg_notify('aivoya_system_events', ${event.streamId.toString()})`
    return event as SystemEventRecord
  }

  async replay(
    tx: Prisma.TransactionClient,
    query: { tenantId: string; actorId: string; after: bigint; limit: number },
  ): Promise<SystemEventPage> {
    if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 100) {
      throw new RangeError('Replay limit must be 1..100')
    }
    await this.assertTrustedActor(tx, query.actorId)
    const rows = await tx.systemEvent.findMany({
      where: {
        tenantId: query.tenantId,
        streamId: { gt: query.after },
        expiresAt: { gt: new Date() },
        OR: [
          { visibility: 'TENANT' },
          { visibility: 'ACTOR', targetActorId: query.actorId },
        ],
      },
      orderBy: { streamId: 'asc' },
      take: query.limit + 1,
    })
    return {
      events: rows.slice(0, query.limit) as SystemEventRecord[],
      hasMore: rows.length > query.limit,
    }
  }

  async countVisibleAfter(
    tx: Prisma.TransactionClient,
    query: { tenantId: string; actorId: string; after: bigint },
  ): Promise<number> {
    await this.assertTrustedActor(tx, query.actorId)
    return tx.systemEvent.count({
      where: {
        tenantId: query.tenantId,
        streamId: { gt: query.after },
        expiresAt: { gt: new Date() },
        OR: [
          { visibility: 'TENANT' },
          { visibility: 'ACTOR', targetActorId: query.actorId },
        ],
      },
    })
  }

  async bounds(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<{ oldest: bigint | null; latest: bigint | null }> {
    const aggregate = await tx.systemEvent.aggregate({
      where: { tenantId, expiresAt: { gt: new Date() } },
      _min: { streamId: true },
      _max: { streamId: true },
    })
    return { oldest: aggregate._min.streamId, latest: aggregate._max.streamId }
  }

  private async assertTrustedActor(
    tx: Prisma.TransactionClient,
    actorId: string,
  ): Promise<void> {
    const [trustedContext] = await tx.$queryRaw<Array<{ actorId: string | null }>>`
      SELECT app_private.current_actor_id()::text AS "actorId"
    `
    if (!trustedContext?.actorId || trustedContext.actorId !== actorId) {
      throw new Error('Event replay actor does not match transaction context')
    }
  }
}
