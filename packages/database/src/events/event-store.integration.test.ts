import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseClient, type PrismaClient } from '../index.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { EventStore } from './event-store.js'

describe('EventStore', () => {
  let admin: PrismaClient

  beforeAll(() => {
    admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
  })

  afterAll(async () => {
    await admin?.$disconnect()
  })

  it('orders stream cursors in transaction publication order', async () => {
    const { context } = await seedContext()
    const store = new EventStore()
    let releaseFirst!: () => void
    let releaseSecond!: () => void
    let firstAppended!: () => void
    let secondStarted!: () => void
    let secondAppended!: () => void
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve })
    const firstReady = new Promise<void>((resolve) => { firstAppended = resolve })
    const secondReady = new Promise<void>((resolve) => { secondStarted = resolve })
    const secondHasAppended = new Promise<void>((resolve) => { secondAppended = resolve })

    const append = (resourceVersion: number, gate: Promise<void>, onAppended: () => void) =>
      withTenantTransaction(context, async (tx) => {
        const record = await store.append(tx, eventInput(context, resourceVersion))
        onAppended()
        await gate
        return record
      })

    const first = append(1, firstGate, firstAppended)
    await firstReady
    const second = withTenantTransaction(context, async (tx) => {
      secondStarted()
      const record = await store.append(tx, eventInput(context, 2))
      secondAppended()
      await secondGate
      return record
    })
    await secondReady
    releaseFirst()
    await secondHasAppended
    releaseSecond()

    const [firstRecord, secondRecord] = await Promise.all([first, second])
    expect(firstRecord.streamId < secondRecord.streamId).toBe(true)
  })

  it('replays tenant events and only events targeted to the active actor', async () => {
    const { context, otherActorId } = await seedContext()
    const store = new EventStore()

    await withTenantTransaction(context, async (tx) => {
      await store.append(tx, { ...eventInput(context, 1), publicPayload: { scope: 'tenant' } })
      await store.append(tx, {
        ...eventInput(context, 2),
        visibility: 'ACTOR',
        targetActorId: context.actorId,
        publicPayload: { scope: 'active-actor' },
      })
      await store.append(tx, {
        ...eventInput(context, 3),
        visibility: 'ACTOR',
        targetActorId: otherActorId,
        publicPayload: { scope: 'other-actor' },
      })
    })

    const page = await withTenantTransaction(context, (tx) => store.replay(tx, {
      tenantId: context.tenantId,
      actorId: context.actorId,
      after: 0n,
      limit: 100,
    }))

    expect(page.events.map((event) => event.publicPayload)).toEqual([
      { scope: 'tenant' },
      { scope: 'active-actor' },
    ])
    expect(page.hasMore).toBe(false)
    await expect(withTenantTransaction(context, (tx) => store.bounds(tx, context.tenantId)))
      .resolves.toMatchObject({ oldest: page.events[0]!.streamId, latest: expect.any(BigInt) })

    await expect(withTenantTransaction(context, (tx) => store.replay(tx, {
      tenantId: context.tenantId,
      actorId: otherActorId,
      after: 0n,
      limit: 100,
    }))).rejects.toThrow('Event replay actor does not match transaction context')
  })

  async function seedContext(): Promise<{ context: TenantTransactionContext; otherActorId: string }> {
    const suffix = randomUUID()
    const [actor, otherActor] = await Promise.all([
      admin.user.create({ data: { emailNormalized: `events-${suffix}@aivoya.local`, displayName: 'Events actor' } }),
      admin.user.create({ data: { emailNormalized: `events-other-${suffix}@aivoya.local`, displayName: 'Other actor' } }),
    ])
    const tenant = await admin.tenant.create({
      data: { slug: `events-${suffix}`, name: 'Events tenant', createdById: actor.id },
    })
    return {
      context: { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() },
      otherActorId: otherActor.id,
    }
  }
})

function eventInput(context: TenantTransactionContext, resourceVersion: number) {
  return {
    tenantId: context.tenantId,
    visibility: 'TENANT' as const,
    name: 'job.progress' as const,
    schemaVersion: 1 as const,
    aggregateType: 'background_job' as const,
    aggregateId: randomUUID(),
    resourceVersion,
    publicPayload: { progress: resourceVersion },
    requestId: context.requestId,
    actorId: context.actorId,
    occurredAt: new Date(),
  }
}
