import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabaseClient, type PrismaClient, withTenantTransaction } from '../index.js'
import { getPostgres16Fixture, type Postgres16Fixture } from '../testing/index.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'
import { IdempotentCommandService, type IdempotentCommandInput } from './idempotent-command.service.js'

describe('IdempotentCommandService', () => {
  let fixture: Postgres16Fixture
  let admin: PrismaClient

  beforeAll(() => {
    fixture = getPostgres16Fixture()
    admin = createDatabaseClient(fixture.urls.admin)
  })

  afterAll(async () => {
    await admin?.$disconnect()
  })

  it('executes twenty concurrent copies once and replays the original response', async () => {
    const seeded = await seedTenant()
    const service = new IdempotentCommandService()
    let executions = 0
    const run = (requestId: string) => service.execute({
      ...command(seeded.context, 'same-command', { text: 'hello' }),
      context: { ...seeded.context, requestId },
    }, async () => {
      executions += 1
      return {
        statusCode: 202,
        body: { jobId: seeded.context.requestId },
        headers: { location: '/jobs/one', etag: 'job-one' },
      }
    })

    const results = await Promise.all(Array.from({ length: 20 }, () => run(randomUUID())))

    expect(executions).toBe(1)
    expect(results.filter((value) => value.replayed)).toHaveLength(19)
    expect(new Set(results.map((value) => JSON.stringify(value.body))).size).toBe(1)
    expect(new Set(results.map((value) => value.originalRequestId)).size).toBe(1)
    expect(results.every((value) => value.headers?.location === '/jobs/one')).toBe(true)
  })

  it('rejects the same tenant, scope, and key when the actor or body changes', async () => {
    const seeded = await seedTenant()
    const otherActor = await admin.user.create({
      data: {
        emailNormalized: `idempotency-other-${randomUUID()}@aivoya.local`,
        displayName: 'Other idempotency actor',
      },
    })
    const service = new IdempotentCommandService()
    const base = command(seeded.context, 'reused-key', { text: 'one' })

    await service.execute(base, async () => ({ statusCode: 202, body: { ok: true } }))

    await expect(service.execute(
      { ...base, body: { text: 'two' } },
      async () => ({ statusCode: 202, body: {} }),
    )).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', statusCode: 409 })
    await expect(service.execute(
      { ...base, context: { ...seeded.context, actorId: otherActor.id } },
      async () => ({ statusCode: 202, body: {} }),
    )).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', statusCode: 409 })
  })

  it('rolls back the command and idempotency record when the handler fails', async () => {
    const seeded = await seedTenant()
    const service = new IdempotentCommandService()
    const input = command(seeded.context, 'failed-key', { text: 'retry me' })
    const businessKey = `rollback:${randomUUID()}`

    await expect(service.execute(input, async (tx) => {
      await tx.backgroundJob.create({
        data: {
          tenantId: seeded.context.tenantId,
          type: 'system.test.echo.v1',
          businessKey,
          requestedById: seeded.context.actorId,
          requestId: seeded.context.requestId,
          input: { text: 'first' },
        },
      })
      throw new Error('provider failed')
    })).rejects.toThrow('provider failed')

    await expect(service.execute(input, async (tx) => {
      const job = await tx.backgroundJob.create({
        data: {
          tenantId: seeded.context.tenantId,
          type: 'system.test.echo.v1',
          businessKey,
          requestedById: seeded.context.actorId,
          requestId: seeded.context.requestId,
          input: { text: 'retry' },
        },
      })
      return { statusCode: 202, body: { jobId: job.id } }
    })).resolves.toMatchObject({ replayed: false })

    expect(await admin.backgroundJob.count({ where: { businessKey } })).toBe(1)
    expect(await admin.idempotencyRequest.count({
      where: { tenantId: seeded.context.tenantId, scope: input.scope },
    })).toBe(1)
  })

  it('returns but does not save a 5xx handler response', async () => {
    const seeded = await seedTenant()
    const service = new IdempotentCommandService()
    const input = command(seeded.context, 'temporary-5xx', { text: 'retry me' })

    await expect(service.execute(input, async () => ({
      statusCode: 503,
      body: { code: 'PROVIDER_UNAVAILABLE' },
      headers: { etag: 'not-replayable' },
    }))).resolves.toMatchObject({
      statusCode: 503,
      body: { code: 'PROVIDER_UNAVAILABLE' },
      replayed: false,
    })
    await expect(service.execute(input, async () => ({ statusCode: 202, body: { retried: true } })))
      .resolves.toMatchObject({ body: { retried: true }, replayed: false })
  })

  it('returns the same JSON-normalized body and headers on first execution and replay', async () => {
    const seeded = await seedTenant()
    const service = new IdempotentCommandService()
    const input = command(seeded.context, 'normalized-round-trip', {})
    const responseBody = {
      kept: 'yes',
      omitted: undefined,
      numeric: Number.NaN,
      list: [1, undefined, Number.NaN],
    }
    const responseHeaders = {
      etag: 'normalized-etag',
      location: undefined,
    } as unknown as { etag?: string; location?: string }

    const first = await service.execute(input, async () => ({
      statusCode: 202,
      body: responseBody,
      headers: responseHeaders,
    }))
    const replay = await service.execute(input, async () => ({ statusCode: 500, body: {} }))

    expect(first.body).toEqual({ kept: 'yes', numeric: null, list: [1, null, null] })
    expect(Object.hasOwn(first.body as object, 'omitted')).toBe(false)
    expect(first.headers).toEqual({ etag: 'normalized-etag' })
    expect(replay).toEqual({ ...first, replayed: true })
  })

  it('fails closed on non-JSON responses and leaves every command retryable', async () => {
    const seeded = await seedTenant()
    const service = new IdempotentCommandService()
    const cyclic: { self?: unknown } = {}
    cyclic.self = cyclic
    const invalidResponses: unknown[] = [undefined, 1n, cyclic]

    for (const [index, invalid] of invalidResponses.entries()) {
      const input = command(seeded.context, `invalid-json-${index}`, {})
      await expect(service.execute(input, async () => ({ statusCode: 202, body: invalid })))
        .rejects.toThrow(TypeError)
      await expect(service.execute(input, async () => ({ statusCode: 202, body: { retried: true } })))
        .resolves.toMatchObject({ body: { retried: true }, replayed: false })
    }
  })

  it('rejects missing or invalid keys with the public typed error', async () => {
    const seeded = await seedTenant()
    const service = new IdempotentCommandService()

    for (const idempotencyKey of [undefined, '', 'line\nbreak', 'x'.repeat(129)]) {
      await expect(service.execute(
        { ...command(seeded.context, idempotencyKey, {}), idempotencyKey },
        async () => ({ statusCode: 202, body: {} }),
      )).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED', statusCode: 400 })
    }
  })

  it('rejects a response over 64 KiB and leaves the command retryable', async () => {
    const seeded = await seedTenant()
    const service = new IdempotentCommandService()
    const input = command(seeded.context, 'oversized-response', {})
    const oversized = 'x'.repeat(65_536)

    await expect(service.execute(input, async () => ({ statusCode: 202, body: oversized })))
      .rejects.toThrow('Idempotent response exceeds 64 KiB')
    await expect(service.execute(input, async () => ({ statusCode: 202, body: { retried: true } })))
      .resolves.toMatchObject({ body: { retried: true }, replayed: false })
  })

  it('uses PostgreSQL jsonb size for a 65536-byte random JSON response', async () => {
    const seeded = await seedTenant()
    const service = new IdempotentCommandService()
    const input = command(seeded.context, 'jsonb-boundary-response', {})
    const randomResponse = randomBytes(32_767).toString('hex')
    const encoded = JSON.stringify(randomResponse)
    expect(Buffer.byteLength(encoded, 'utf8')).toBe(65_536)
    const [measured] = await admin.$queryRaw<Array<{ size: number }>>`
      SELECT pg_column_size(${encoded}::jsonb)::integer AS size
    `
    expect(measured!.size).toBeGreaterThan(65_536)

    const oversized = service.execute(input, async () => ({ statusCode: 202, body: randomResponse }))
    await expect(oversized).rejects.toBeInstanceOf(RangeError)
    await expect(service.execute(input, async () => ({ statusCode: 202, body: { retried: true } })))
      .resolves.toMatchObject({ body: { retried: true }, replayed: false })
  })

  it('uses injected reliability limits for wait timeout, TTL, and response size', async () => {
    const seeded = await seedTenant()
    const service = new IdempotentCommandService(withTenantTransaction, {
      ttlHours: 2,
      responseMaxBytes: 128,
      waitMs: 1_234,
    })
    const accepted = command(seeded.context, 'configured-limits', {})
    const response = await service.execute(accepted, async (tx) => {
      const [setting] = await tx.$queryRawUnsafe<Array<{ lock_timeout: string }>>('SHOW lock_timeout')
      return { statusCode: 202, body: { lockTimeout: setting!.lock_timeout } }
    })
    expect(response.body).toEqual({ lockTimeout: '1234ms' })
    const stored = await admin.idempotencyRequest.findFirstOrThrow({
      where: { tenantId: seeded.context.tenantId, scope: accepted.scope },
    })
    expect(stored.expiresAt.getTime() - stored.createdAt.getTime()).toBe(2 * 60 * 60 * 1_000)

    const smallResponseService = new IdempotentCommandService(withTenantTransaction, {
      ttlHours: 2,
      responseMaxBytes: 32,
      waitMs: 1_234,
    })
    await expect(smallResponseService.execute(
      command({ ...seeded.context, requestId: randomUUID() }, 'configured-response-size', {}),
      async () => ({ statusCode: 202, body: 'x'.repeat(100) }),
    )).rejects.toThrow('Idempotent response exceeds 32 bytes')
  })

  it('commits detached preparation before external work and replays the finalized response', async () => {
    const seeded = await seedTenant()
    const service = new IdempotentCommandService()
    const input = command(seeded.context, 'detached-provider-command', { text: 'outside transaction' })
    const businessKey = `detached:${randomUUID()}`
    let externalExecutions = 0

    const execute = () => service.executeDetached(input, {
      prepare: (tx) => tx.backgroundJob.create({
        data: {
          tenantId: seeded.context.tenantId,
          type: 'system.test.echo.v1',
          businessKey,
          requestedById: seeded.context.actorId,
          requestId: seeded.context.requestId,
          input: { text: 'outside transaction' },
        },
      }),
      execute: async (prepared) => {
        externalExecutions += 1
        const visible = await admin.backgroundJob.findUnique({ where: { id: prepared.id } })
        expect(visible).not.toBeNull()
        return { echoed: 'provider-result' }
      },
      finalize: async (tx, prepared, external) => {
        await tx.backgroundJob.update({
          where: { id: prepared.id },
          data: { status: 'SUCCEEDED', result: external },
        })
        return { statusCode: 200, body: { jobId: prepared.id, ...external } }
      },
    })

    const first = await execute()
    const replay = await execute()

    expect(first).toMatchObject({ replayed: false, body: { echoed: 'provider-result' } })
    expect(replay).toEqual({ ...first, replayed: true })
    expect(externalExecutions).toBe(1)
  })

  function command(
    context: TenantTransactionContext,
    idempotencyKey: string | undefined,
    body: unknown,
  ): IdempotentCommandInput {
    return {
      context,
      scope: 'POST /api/v1/dev/test-jobs',
      idempotencyKey,
      method: 'POST',
      routeTemplate: '/api/v1/dev/test-jobs',
      contentType: 'application/json',
      body,
    }
  }

  async function seedTenant(): Promise<{ context: TenantTransactionContext }> {
    const suffix = randomUUID()
    const actor = await admin.user.create({
      data: { emailNormalized: `idempotency-${suffix}@aivoya.local`, displayName: 'Idempotency actor' },
    })
    const tenant = await admin.tenant.create({
      data: { slug: `idempotency-${suffix}`, name: 'Idempotency tenant', createdById: actor.id },
    })
    return { context: { tenantId: tenant.id, actorId: actor.id, requestId: randomUUID() } }
  }
})
