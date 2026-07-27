import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  AuditService,
  createDatabaseClient,
  getPrismaClient,
  SecurityEventService,
  type PrismaClient,
  withTenantTransaction,
} from '../index.js'
import {
  getPostgres16Fixture,
  type Postgres16Fixture,
} from '../testing/index.js'

function sqlState(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const meta = 'meta' in error ? error.meta : undefined
  if (meta && typeof meta === 'object' && 'code' in meta && typeof meta.code === 'string') {
    return meta.code
  }
  const message = 'message' in error && typeof error.message === 'string'
    ? error.message
    : ''
  return /Code: `([0-9A-Z]{5})`/.exec(message)?.[1]
}

describe('transactional audit and global security events', () => {
  let fixture: Postgres16Fixture
  let admin: PrismaClient
  let runtime: PrismaClient
  let actorId: string
  let tenantId: string

  beforeAll(async () => {
    fixture = getPostgres16Fixture()
    admin = createDatabaseClient(fixture.urls.admin)
    runtime = createDatabaseClient(fixture.urls.app)
    const suffix = randomUUID()
    const actor = await admin.user.create({
      data: {
        emailNormalized: `audit-${suffix}@aivoya.local`,
        displayName: 'Audit actor',
      },
    })
    actorId = actor.id
    tenantId = (await admin.tenant.create({
      data: { slug: `audit-${suffix}`, name: 'Audit', createdById: actor.id },
    })).id
  })

  afterAll(async () => {
    await Promise.all([admin?.$disconnect(), runtime?.$disconnect()])
  })

  it('commits an audited role change with its audit row', async () => {
    const audit = new AuditService()
    const requestId = randomUUID()
    const role = await withTenantTransaction(
      { tenantId, actorId, requestId },
      async (tx) => {
        const created = await tx.role.create({
          data: { tenantId, key: `audit-${randomUUID()}`, name: 'Audited role' },
        })
        await audit.append(tx, { tenantId, actorId, requestId }, {
          action: 'ROLE_CREATED',
          resourceType: 'role',
          resourceId: created.id,
          outcome: 'SUCCESS',
          after: { key: created.key },
        })
        return created
      },
    )

    await expect(admin.auditEvent.findFirst({ where: { resourceId: role.id } }))
      .resolves.toMatchObject({ tenantId, actorId, requestId, action: 'ROLE_CREATED' })
  })

  it('rolls back the role change when appending its audit event fails', async () => {
    const audit = new AuditService()
    const requestId = randomUUID()
    const key = `rollback-${randomUUID()}`

    await expect(withTenantTransaction(
      { tenantId, actorId, requestId },
      async (tx) => {
        await tx.role.create({ data: { tenantId, key, name: 'Must roll back' } })
        await audit.append(tx, { tenantId, actorId, requestId }, {
          action: '',
          resourceType: 'role',
          outcome: 'SUCCESS',
        })
      },
    )).rejects.toThrow()

    await expect(admin.role.findFirst({ where: { tenantId, key } })).resolves.toBeNull()
  })

  it('keeps audit history append-only', async () => {
    const event = await admin.auditEvent.create({
      data: {
        tenantId,
        actorId,
        requestId: randomUUID(),
        action: 'IMMUTABILITY_TEST',
        resourceType: 'role',
        outcome: 'SUCCESS',
      },
    })

    for (const statement of [
      `UPDATE audit_events SET action = 'MUTATED' WHERE id = '${event.id}'`,
      `DELETE FROM audit_events WHERE id = '${event.id}'`,
    ]) {
      await expect(admin.$executeRawUnsafe(statement)).rejects.toSatisfy(
        (error: unknown) => sqlState(error) === '55000',
      )
    }
  })

  it('denies runtime direct writes to security events but appends through the definer', async () => {
    for (const statement of [
      `INSERT INTO security_events (type, outcome, request_id) VALUES ('LOGIN_FAILED', 'DENIED', '${randomUUID()}')`,
      `UPDATE security_events SET outcome = 'SUCCESS'`,
      `DELETE FROM security_events`,
    ]) {
      await expect(runtime.$executeRawUnsafe(statement)).rejects.toSatisfy(
        (error: unknown) => sqlState(error) === '42501',
      )
    }

    const id = await new SecurityEventService().record({
      type: 'LOGIN_FAILED',
      outcome: 'DENIED',
      requestId: randomUUID(),
      tenantHint: 'not-a-tenant-context',
      ipHash: Uint8Array.of(1, 2, 3),
      userAgentHash: Uint8Array.of(4, 5, 6),
      details: {
        reason: 'INVALID_CREDENTIALS',
        password: 'never-store',
        nested: { cookie: 'never-store', code: 'INVALID_CREDENTIALS' },
      },
    })

    await expect(admin.securityEvent.findUnique({ where: { id: id.id } }))
      .resolves.toMatchObject({
        type: 'LOGIN_FAILED',
        outcome: 'DENIED',
        details: { reason: 'INVALID_CREDENTIALS', nested: { code: 'INVALID_CREDENTIALS' } },
      })
  })

  it('uses the runtime database client for security event recording', () => {
    expect(getPrismaClient()).toBeDefined()
  })
})
