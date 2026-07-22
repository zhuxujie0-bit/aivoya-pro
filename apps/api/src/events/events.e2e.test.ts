import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { INestApplication } from '@nestjs/common'
import { loadNodeConfig, type NodeConfig } from '@aivoya/config'
import {
  createDatabaseClient,
  EventStore,
  type DatabaseClient,
  type SystemEventName,
  withTenantTransaction,
} from '@aivoya/database'
import { getPostgres16Fixture } from '@aivoya/database/testing'
import type { ErrorReporter } from '@aivoya/observability'
import { afterEach, describe, expect, it } from 'vitest'
import { bootstrapApi } from '../bootstrap.js'
import { SessionService } from '../auth/session.service.js'

type Identity = Readonly<{
  userId: string
  tenantId: string
  membershipId: string
  roleId: string
  cookie: string
}>

type SseEvent = Readonly<{
  id: string
  event: string
  data: Record<string, unknown>
}>

const openFixtures: ApiFixture[] = []

afterEach(async () => {
  await Promise.all(openFixtures.splice(0).map((fixture) => fixture.close()))
})

describe('GET /api/v1/events', () => {
  it('requires job.read before opening the event stream', async () => {
    const fixture = await ApiFixture.create()
    const actor = await fixture.createIdentity(undefined, false)

    await fixture.expectError(actor, {}, 403, 'PERMISSION_DENIED')
  })

  it('replays after Last-Event-ID then receives concurrently committed events once in commit order', async () => {
    const fixture = await ApiFixture.create()
    const actor = await fixture.createIdentity()
    const prior = await fixture.append(actor, 'job.accepted')

    const opening = fixture.open(actor, { lastEventId: prior.streamId - 1n })
    const committedAcrossOpen = fixture.append(actor, 'job.queued')
    const [stream, seamEvent] = await Promise.all([opening, committedAcrossOpen])
    await expect(stream.nextEvent()).resolves.toMatchObject({
      id: prior.streamId.toString(),
      event: 'job.accepted',
    })
    await expect(stream.nextEvent()).resolves.toMatchObject({
      id: seamEvent.streamId.toString(),
      event: 'job.queued',
    })

    const firstCommit = fixture.append(actor, 'job.progress')
    const secondCommit = fixture.append(actor, 'job.running')
    const [first, second] = await Promise.all([firstCommit, secondCommit])
    const received = [await stream.nextEvent(), await stream.nextEvent()]
    expect(received.map((event) => BigInt(event.id))).toEqual(
      [first.streamId, second.streamId].sort((left, right) => left < right ? -1 : 1),
    )
    expect(new Set(received.map((event) => event.id)).size).toBe(2)
    await stream.close()
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(fixture.reportedErrors).toEqual([])
  })

  it('rejects mismatched, invalid, expired, and oversized replay cursors with stable errors', async () => {
    const fixture = await ApiFixture.create({ EVENT_MAX_REPLAY: '3' })
    const actor = await fixture.createIdentity()

    await fixture.expectError(actor, { lastEventId: '2', query: '3' }, 400, 'EVENT_CURSOR_MISMATCH')
    await fixture.expectError(actor, { lastEventId: '-1' }, 400, 'EVENT_CURSOR_INVALID')

    const expiredCursor = await fixture.seedExpiredCursor(actor)
    await fixture.append(actor, 'job.accepted')
    await fixture.expectError(
      actor,
      { lastEventId: expiredCursor.toString() },
      409,
      'EVENT_CURSOR_EXPIRED',
    )

    const backlogActor = await fixture.createIdentity()
    await fixture.seedVisibleEvents(backlogActor, 4)
    await expect(fixture.visibleCount(backlogActor, 0n)).resolves.toBe(4)
    expect(fixture.reliability.eventMaxReplay).toBe(3)
    await fixture.expectError(backlogActor, { lastEventId: '0' }, 409, 'EVENT_BACKLOG_TOO_LARGE')
  })

  it('isolates tenant and actor events and closes after membership revocation', async () => {
    const fixture = await ApiFixture.create({
      SSE_SESSION_REVALIDATE_MS: '25',
      SSE_IDLE_POLL_MS: '10',
    })
    const actor = await fixture.createIdentity()
    const sameTenantActor = await fixture.createIdentity(actor.tenantId)
    const otherTenantActor = await fixture.createIdentity()
    const stream = await fixture.open(actor, {})

    await fixture.append(otherTenantActor, 'job.succeeded')
    await fixture.append(sameTenantActor, 'job.progress', {
      visibility: 'ACTOR',
      targetActorId: sameTenantActor.userId,
    })
    await expect(stream.nextEvent(100)).rejects.toThrow('SSE event timeout')

    await fixture.adminMembership(actor.membershipId, 'SUSPENDED')
    await expect(stream.waitForClose(500)).resolves.toBeUndefined()
  })

  it('closes an open stream when job.read is revoked', async () => {
    const fixture = await ApiFixture.create({
      SSE_SESSION_REVALIDATE_MS: '25',
      SSE_IDLE_POLL_MS: '10',
    })
    const actor = await fixture.createIdentity()
    const stream = await fixture.open(actor, {})

    await fixture.revokeJobRead(actor)
    await expect(stream.waitForClose(500)).resolves.toBeUndefined()
  })

  it('enforces actor, tenant, and instance connection limits', async () => {
    const fixture = await ApiFixture.create({
      SSE_USER_LIMIT: '1',
      SSE_TENANT_LIMIT: '2',
      SSE_INSTANCE_LIMIT: '2',
    })
    const firstActor = await fixture.createIdentity()
    const secondActor = await fixture.createIdentity(firstActor.tenantId)
    const tenantOverflow = await fixture.createIdentity(firstActor.tenantId)
    const secondTenantActor = await fixture.createIdentity()
    const instanceOverflow = await fixture.createIdentity(secondTenantActor.tenantId)

    const first = await fixture.open(firstActor, {})
    await fixture.expectError(firstActor, {}, 429, 'SSE_CONNECTION_LIMIT')
    const second = await fixture.open(secondActor, {})
    await fixture.expectError(tenantOverflow, {}, 429, 'SSE_CONNECTION_LIMIT')

    await second.close()
    const otherTenant = await fixture.open(secondTenantActor, {})
    await fixture.expectError(instanceOverflow, {}, 429, 'SSE_CONNECTION_LIMIT')
    await Promise.all([first.close(), otherTenant.close()])
  })

  it('honors replay batches, heartbeat, lifetime, and idle polling from reliability config', async () => {
    const fixture = await ApiFixture.create({
      EVENT_BATCH_SIZE: '2',
      EVENT_MAX_REPLAY: '3',
      SSE_HEARTBEAT_MS: '12',
      SSE_MAX_LIFETIME_MS: '180',
      SSE_SESSION_REVALIDATE_MS: '13',
      SSE_SLOW_CLIENT_MS: '14',
      SSE_MAX_BUFFERED_FRAMES: '16',
      SSE_MAX_BUFFERED_BYTES: '65536',
      SSE_IDLE_POLL_MS: '15',
      SSE_USER_LIMIT: '1',
      SSE_TENANT_LIMIT: '2',
      SSE_INSTANCE_LIMIT: '3',
    })
    const actor = await fixture.createIdentity()
    await fixture.seedVisibleEvents(actor, 3)
    const stream = await fixture.open(actor, { lastEventId: 0n })
    const replayed = [await stream.nextEvent(), await stream.nextEvent(), await stream.nextEvent()]
    expect(replayed.map((event) => event.event)).toEqual([
      'job.progress', 'job.progress', 'job.progress',
    ])

    const withoutNotification = await fixture.insertWithoutNotification(actor, 'job.succeeded')
    await expect(stream.nextEvent(100)).resolves.toMatchObject({
      id: withoutNotification.streamId.toString(),
      event: 'job.succeeded',
    })
    await expect(stream.nextHeartbeat(100)).resolves.toBeGreaterThan(0)
    await expect(stream.waitForClose(500)).resolves.toBeUndefined()
  })
})

class ApiFixture {
  private readonly admin: DatabaseClient
  private readonly store = new EventStore()
  private eventVersion = 0

  private constructor(
    readonly app: INestApplication,
    private readonly baseUrl: string,
    readonly reliability: NodeConfig['reliability'],
    private readonly reporter: CapturingErrorReporter,
  ) {
    this.admin = createDatabaseClient(getPostgres16Fixture().urls.admin)
  }

  static async create(overrides: Record<string, string> = {}): Promise<ApiFixture> {
    const databaseUrl = getPostgres16Fixture().urls.app
    const config: NodeConfig = loadNodeConfig({
      NODE_ENV: 'test',
      APP_ENV: 'test',
      DATABASE_URL: databaseUrl,
      REDIS_URL: 'redis://127.0.0.1:6379',
      WEB_ORIGIN: 'http://127.0.0.1:3344',
      DEV_LOGIN_ENABLED: 'false',
      LOG_LEVEL: 'error',
      SSE_HEARTBEAT_MS: '20',
      SSE_MAX_LIFETIME_MS: '2000',
      SSE_SESSION_REVALIDATE_MS: '50',
      SSE_IDLE_POLL_MS: '20',
      ...overrides,
    }, 'api')
    const reporter = new CapturingErrorReporter()
    const app = await bootstrapApi({
      config,
      listen: false,
      healthDependencies: [],
      errorReporter: reporter,
    })
    await app.listen(0, '127.0.0.1')
    const address = app.getHttpServer().address() as AddressInfo
    const fixture = new ApiFixture(
      app,
      `http://127.0.0.1:${address.port}`,
      config.reliability,
      reporter,
    )
    openFixtures.push(fixture)
    return fixture
  }

  async close(): Promise<void> {
    await this.app.close()
    await this.admin.$disconnect()
  }

  get reportedErrors(): readonly unknown[] {
    return this.reporter.errors
  }

  async createIdentity(existingTenantId?: string, grantJobRead = true): Promise<Identity> {
    const suffix = randomUUID()
    const user = await this.admin.user.create({
      data: { emailNormalized: `events-${suffix}@aivoya.local`, displayName: 'Events User' },
    })
    const tenantId = existingTenantId ?? (await this.admin.tenant.create({
      data: { slug: `events-${suffix}`, name: 'Events Tenant', createdById: user.id },
    })).id
    const membership = await this.admin.membership.create({
      data: { tenantId, userId: user.id },
    })
    const role = await this.admin.role.create({
      data: { tenantId, key: `events-${suffix}`, name: 'Events Reader' },
    })
    await this.admin.membershipRole.create({
      data: { tenantId, membershipId: membership.id, roleId: role.id },
    })
    if (grantJobRead) {
      await this.admin.permission.upsert({
        where: { key: 'job.read' },
        update: {},
        create: { key: 'job.read', description: 'Read jobs' },
      })
      await this.admin.rolePermission.create({
        data: { tenantId, roleId: role.id, permissionKey: 'job.read' },
      })
    }
    const session = await this.app.get(SessionService).issue({
      userId: user.id,
      tenantId,
      membershipId: membership.id,
      remember: false,
    })
    return {
      userId: user.id,
      tenantId,
      membershipId: membership.id,
      roleId: role.id,
      cookie: `aivoya_session=${session.token}`,
    }
  }

  async revokeJobRead(actor: Identity): Promise<void> {
    await this.admin.rolePermission.delete({
      where: {
        tenantId_roleId_permissionKey: {
          tenantId: actor.tenantId,
          roleId: actor.roleId,
          permissionKey: 'job.read',
        },
      },
    })
  }

  append(
    actor: Identity,
    name: SystemEventName,
    visibility: Readonly<{ visibility: 'TENANT' } | { visibility: 'ACTOR'; targetActorId: string }> = {
      visibility: 'TENANT',
    },
  ) {
    this.eventVersion += 1
    return withTenantTransaction(
      { tenantId: actor.tenantId, actorId: actor.userId, requestId: randomUUID() },
      (tx) => this.store.append(tx, {
        tenantId: actor.tenantId,
        ...visibility,
        name,
        schemaVersion: 1,
        aggregateType: 'background_job',
        aggregateId: randomUUID(),
        resourceVersion: this.eventVersion,
        publicPayload: { source: 'events-e2e' },
        requestId: randomUUID(),
        actorId: actor.userId,
        occurredAt: new Date(),
      }),
    )
  }

  async seedVisibleEvents(actor: Identity, count: number): Promise<void> {
    for (let index = 0; index < count; index += 1) {
      await this.append(actor, 'job.progress')
    }
  }

  visibleCount(actor: Identity, after: bigint): Promise<number> {
    return withTenantTransaction(
      { tenantId: actor.tenantId, actorId: actor.userId, requestId: randomUUID() },
      (tx) => this.store.countVisibleAfter(tx, {
        tenantId: actor.tenantId,
        actorId: actor.userId,
        after,
      }),
    )
  }

  async seedExpiredCursor(actor: Identity): Promise<bigint> {
    const first = await this.insertWithoutNotification(actor, 'job.progress', new Date(0))
    await this.insertWithoutNotification(actor, 'job.progress', new Date(0))
    return first.streamId
  }

  insertWithoutNotification(
    actor: Identity,
    name: SystemEventName,
    expiresAt = new Date(Date.now() + 60_000),
  ) {
    this.eventVersion += 1
    return this.admin.systemEvent.create({
      data: {
        tenantId: actor.tenantId,
        visibility: 'TENANT',
        name,
        schemaVersion: 1,
        aggregateType: 'background_job',
        aggregateId: randomUUID(),
        resourceVersion: this.eventVersion,
        publicPayload: { source: 'events-e2e-direct' },
        requestId: randomUUID(),
        actorId: actor.userId,
        occurredAt: new Date(),
        expiresAt,
      },
    })
  }

  async adminMembership(membershipId: string, status: 'SUSPENDED'): Promise<void> {
    await this.admin.membership.update({ where: { id: membershipId }, data: { status } })
  }

  async expectError(
    actor: Identity,
    cursor: { lastEventId?: string; query?: string },
    status: number,
    code: string,
  ): Promise<void> {
    const parameters = cursor.query === undefined ? '' : `?cursor=${encodeURIComponent(cursor.query)}`
    const response = await fetch(`${this.baseUrl}/api/v1/events${parameters}`, {
      headers: {
        Cookie: actor.cookie,
        ...(cursor.lastEventId === undefined ? {} : { 'Last-Event-ID': cursor.lastEventId }),
      },
    })
    expect(response.status, `${code} for ${JSON.stringify(cursor)}`).toBe(status)
    await expect(response.json()).resolves.toMatchObject({ code })
  }

  async open(actor: Identity, cursor: { lastEventId?: bigint; query?: bigint }): Promise<SseClient> {
    const parameters = cursor.query === undefined ? '' : `?cursor=${cursor.query}`
    const abort = new AbortController()
    const response = await fetch(`${this.baseUrl}/api/v1/events${parameters}`, {
      headers: {
        Cookie: actor.cookie,
        ...(cursor.lastEventId === undefined ? {} : { 'Last-Event-ID': cursor.lastEventId.toString() }),
      },
      signal: abort.signal,
    })
    expect(response.status).toBe(200)
    return new SseClient(response, abort)
  }
}

class CapturingErrorReporter implements ErrorReporter {
  readonly errors: unknown[] = []

  capture(error: unknown): void {
    this.errors.push(error)
  }
}

class SseClient {
  private readonly events: SseEvent[] = []
  private readonly eventWaiters: Array<(event: SseEvent) => void> = []
  private readonly closePromise: Promise<void>
  private heartbeatCount = 0
  private readonly heartbeatWaiters: Array<(count: number) => void> = []
  private resolveClosed!: () => void

  constructor(
    private readonly response: Response,
    private readonly abort: AbortController,
  ) {
    this.closePromise = new Promise((resolve) => { this.resolveClosed = resolve })
    void this.pump()
  }

  nextEvent(timeoutMs = 1000): Promise<SseEvent> {
    const event = this.events.shift()
    if (event) return Promise.resolve(event)
    return new Promise((resolve, reject) => {
      const receive = (value: SseEvent) => {
        clearTimeout(timer)
        resolve(value)
      }
      const timer = setTimeout(() => {
        const index = this.eventWaiters.indexOf(receive)
        if (index >= 0) this.eventWaiters.splice(index, 1)
        reject(new Error('SSE event timeout'))
      }, timeoutMs)
      this.eventWaiters.push(receive)
    })
  }

  async close(): Promise<void> {
    this.abort.abort()
    await this.response.body?.cancel().catch(() => undefined)
    await this.closePromise
  }

  nextHeartbeat(timeoutMs: number): Promise<number> {
    if (this.heartbeatCount > 0) return Promise.resolve(this.heartbeatCount)
    return new Promise((resolve, reject) => {
      const receive = (count: number) => {
        clearTimeout(timer)
        resolve(count)
      }
      const timer = setTimeout(() => {
        const index = this.heartbeatWaiters.indexOf(receive)
        if (index >= 0) this.heartbeatWaiters.splice(index, 1)
        reject(new Error('SSE heartbeat timeout'))
      }, timeoutMs)
      this.heartbeatWaiters.push(receive)
    })
  }

  async waitForClose(timeoutMs: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        this.closePromise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('SSE close timeout')), timeoutMs)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private async pump(): Promise<void> {
    const reader = this.response.body?.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      while (reader) {
        const result = await reader.read()
        if (result.done) break
        buffer += decoder.decode(result.value, { stream: true })
        let boundary = buffer.indexOf('\n\n')
        while (boundary >= 0) {
          const frame = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          this.acceptFrame(frame)
          boundary = buffer.indexOf('\n\n')
        }
      }
    } catch (error: unknown) {
      if (!this.abort.signal.aborted) throw error
    } finally {
      this.resolveClosed()
    }
  }

  private acceptFrame(frame: string): void {
    if (!frame) return
    if (frame.startsWith(':')) {
      this.heartbeatCount += 1
      this.heartbeatWaiters.shift()?.(this.heartbeatCount)
      return
    }
    const fields = new Map(frame.split('\n').map((line) => {
      const separator = line.indexOf(':')
      return [line.slice(0, separator), line.slice(separator + 1).trimStart()]
    }))
    const event: SseEvent = {
      id: fields.get('id') ?? '',
      event: fields.get('event') ?? '',
      data: JSON.parse(fields.get('data') ?? '{}') as Record<string, unknown>,
    }
    const waiter = this.eventWaiters.shift()
    if (waiter) waiter(event)
    else this.events.push(event)
  }
}
