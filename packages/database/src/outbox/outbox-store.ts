import { Prisma } from '../generated/prisma/client.js'

export type EnqueueOutboxInput = Readonly<{
  tenantId: string
  backgroundJobId: string
  eventType: string
  schemaVersion: number
  aggregateType: string
  aggregateId: string
  dedupeKey: string
  internalPayload: Prisma.InputJsonObject
  publicPayload: Prisma.InputJsonObject
}>

export type ClaimedOutbox = Readonly<{
  id: string
  tenantId: string
  backgroundJobId: string | null
  eventType: string
  schemaVersion: number
  internalPayload: Prisma.JsonValue
  attempts: number
  createdAt: Date
}>

export type OutboxStoreConfig = Readonly<{
  batchSize: number
  leaseMs: number
  maxAttempts: number
  maxAgeMs: number
  maxDelayMs: number
}>

export type OutboxLease = Readonly<{
  owner: string
  now: Date
}>

export type OutboxFailure = Readonly<{
  id: string
  owner: string
  error: Error
  now: Date
}>

export type OutboxClaimIdentity = Readonly<{
  id: string
  owner: string
  now: Date
}>

export class OutboxStore {
  constructor(private readonly config: OutboxStoreConfig) {}

  enqueue(tx: Prisma.TransactionClient, input: EnqueueOutboxInput) {
    return tx.outboxEvent.create({
      data: {
        ...input,
        destination: 'QUEUE',
        status: 'PENDING',
      },
    })
  }

  async claimBatch(
    tx: Prisma.TransactionClient,
    lease: OutboxLease,
  ): Promise<ClaimedOutbox[]> {
    if (this.config.batchSize < 1 || this.config.batchSize > 100) {
      throw new RangeError('Outbox batchSize must be 1..100')
    }

    const leaseUntil = new Date(lease.now.getTime() + this.config.leaseMs)
    return tx.$queryRaw<ClaimedOutbox[]>(Prisma.sql`
      WITH candidates AS (
        SELECT id
        FROM outbox_events
        WHERE status IN ('PENDING', 'CLAIMED')
          AND available_at <= ${lease.now}
          AND (status = 'PENDING' OR lease_until <= ${lease.now})
        ORDER BY available_at, created_at, id
        FOR UPDATE SKIP LOCKED
        LIMIT ${this.config.batchSize}
      )
      UPDATE outbox_events AS event
      SET status = 'CLAIMED',
          lease_owner = ${lease.owner},
          lease_until = ${leaseUntil},
          attempts = event.attempts + 1
      FROM candidates
      WHERE event.id = candidates.id
      RETURNING event.id,
        event.tenant_id AS "tenantId",
        event.background_job_id AS "backgroundJobId",
        event.event_type AS "eventType",
        event.schema_version AS "schemaVersion",
        event.internal_payload AS "internalPayload",
        event.attempts,
        event.created_at AS "createdAt"
    `)
  }

  async markDispatched(
    tx: Prisma.TransactionClient,
    id: string,
    owner: string,
    now = new Date(),
  ): Promise<void> {
    const changed = await tx.outboxEvent.updateMany({
      where: {
        id,
        status: 'CLAIMED',
        leaseOwner: owner,
        leaseUntil: { gt: now },
      },
      data: {
        status: 'DISPATCHED',
        dispatchedAt: now,
        leaseOwner: null,
        leaseUntil: null,
        lastError: null,
      },
    })
    if (changed.count !== 1) {
      throw new Error('Outbox lease was lost before acknowledgement')
    }
  }

  async ownsActiveClaim(
    tx: Prisma.TransactionClient,
    input: OutboxClaimIdentity,
  ): Promise<boolean> {
    const row = await tx.outboxEvent.findFirst({
      where: {
        id: input.id,
        status: 'CLAIMED',
        leaseOwner: input.owner,
        leaseUntil: { gt: input.now },
      },
      select: { id: true },
    })
    return row !== null
  }

  async recordFailure(
    tx: Prisma.TransactionClient,
    input: OutboxFailure,
  ): Promise<'PENDING' | 'DEAD'> {
    const row = await tx.outboxEvent.findFirst({
      where: {
        id: input.id,
        status: 'CLAIMED',
        leaseOwner: input.owner,
        leaseUntil: { gt: input.now },
      },
    })
    if (!row?.leaseUntil) {
      throw new Error('Outbox lease was lost before failure recording')
    }
    const terminal = row.attempts >= this.config.maxAttempts
      || input.now.getTime() - row.createdAt.getTime() >= this.config.maxAgeMs
    const delayMs = Math.min(
      this.config.maxDelayMs,
      1_000 * 2 ** Math.min(row.attempts - 1, 8),
    )

    const changed = await tx.outboxEvent.updateMany({
      where: {
        id: row.id,
        status: 'CLAIMED',
        leaseOwner: input.owner,
        leaseUntil: { equals: row.leaseUntil, gt: input.now },
        attempts: row.attempts,
      },
      data: {
        status: terminal ? 'DEAD' : 'PENDING',
        availableAt: terminal ? row.availableAt : new Date(input.now.getTime() + delayMs),
        leaseOwner: null,
        leaseUntil: null,
        lastError: `${input.error.name}: ${input.error.message}`.slice(0, 1_000),
      },
    })
    if (changed.count !== 1) {
      throw new Error('Outbox lease was lost before failure recording')
    }
    if (terminal && row.backgroundJobId) {
      await tx.backgroundJob.updateMany({
        where: {
          id: row.backgroundJobId,
          status: { in: ['ACCEPTED', 'QUEUED'] },
        },
        data: {
          status: 'BLOCKED',
          errorCode: 'OUTBOX_DELIVERY_EXHAUSTED',
          finishedAt: input.now,
          resourceVersion: { increment: 1 },
        },
      })
    }

    return terminal ? 'DEAD' : 'PENDING'
  }
}
