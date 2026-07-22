import { afterAll, describe, expect, it } from 'vitest'
import { PERMISSION_KEYS } from '@aivoya/contracts'
import { getPostgres16Fixture } from '../src/testing/index.js'
import { seedDevelopmentDatabase } from './seed.js'

const password = 'phase-zero-development-password'
const tenantId = '00000000-0000-4000-8000-000000000001'

const salesPermissions = [
  'tenant.read',
  'product.read',
  'product.manage',
  'content.read',
  'content.manage',
  'lead.read',
  'lead.manage',
  'campaign.read',
  'campaign.manage',
  'inbox.read',
  'inbox.manage',
  'job.create',
  'job.read',
].sort()

const reviewerPermissions = [
  'product.read',
  'content.read',
  'campaign.read',
  'audit.read',
  'job.read',
].sort()

const admin = getPostgres16Fixture().createAdminClient()

afterAll(async () => {
  await admin.$disconnect()
})

describe('development seed', () => {
  it('fails closed before connecting in production or with an invalid password', async () => {
    await expect(seedDevelopmentDatabase({ APP_ENV: 'production' })).rejects.toThrow(
      'DEV_SEED_FORBIDDEN_IN_PRODUCTION',
    )
    await expect(seedDevelopmentDatabase({ APP_ENV: 'development' })).rejects.toThrow(
      'DEV_SEED_PASSWORD_INVALID',
    )
    await expect(
      seedDevelopmentDatabase({ APP_ENV: 'development', DEV_SEED_PASSWORD: 'too-short' }),
    ).rejects.toThrow('DEV_SEED_PASSWORD_INVALID')
  })

  it('is repeatable and creates only the deterministic development identity baseline', async () => {
    const env = {
      APP_ENV: 'development',
      DEV_SEED_PASSWORD: password,
      DATABASE_DIRECT_URL: getPostgres16Fixture().urls.migrator,
    }

    await seedDevelopmentDatabase(env)
    await seedDevelopmentDatabase(env)

    const tenant = await admin.tenant.findUniqueOrThrow({ where: { id: tenantId } })
    expect(tenant).toMatchObject({ slug: 'aivoya-demo', name: 'Aivoya Demo' })

    const users = await admin.user.findMany({
      where: { emailNormalized: { endsWith: '@aivoya.local' } },
      orderBy: { emailNormalized: 'asc' },
    })
    expect(users.map((user) => user.emailNormalized)).toEqual([
      'admin@aivoya.local',
      'reviewer@aivoya.local',
      'sales@aivoya.local',
    ])
    for (const user of users) {
      expect(user.devCredentialHash).toMatch(/^\$argon2id\$/)
      expect(user.devCredentialHash).not.toBe(password)
    }

    expect(await admin.permission.count()).toBe(PERMISSION_KEYS.length)
    expect(await admin.membership.count({ where: { tenantId } })).toBe(3)

    const roles = await admin.role.findMany({
      where: { tenantId },
      orderBy: { key: 'asc' },
      include: {
        rolePermissions: { orderBy: { permissionKey: 'asc' } },
        membershipRoles: true,
      },
    })
    expect(roles.map((role) => role.key)).toEqual(['reviewer', 'sales', 'tenant_admin'])
    expect(roles.every((role) => role.systemManaged && role.membershipRoles.length === 1)).toBe(true)
    const permissionsByRole = Object.fromEntries(
      roles.map((role) => [role.key, role.rolePermissions.map((link) => link.permissionKey).sort()]),
    )
    expect(permissionsByRole.tenant_admin).toEqual([...PERMISSION_KEYS].sort())
    expect(permissionsByRole.sales).toEqual(salesPermissions)
    expect(permissionsByRole.reviewer).toEqual(reviewerPermissions)

    expect(await admin.plan.count({ where: { key: 'phase0-dev', version: 1 } })).toBe(1)
    expect(await admin.tenantSubscription.count({ where: { tenantId } })).toBe(1)
    const bucket = await admin.quotaBucket.findFirstOrThrow({
      where: { tenantId, entitlementKey: 'phase0.test.jobs', periodKey: 'development' },
    })
    expect(bucket).toMatchObject({ limitValue: 1000n, usedValue: 0n, reservedValue: 0n })

    expect(await admin.session.count()).toBe(0)
    expect(await admin.usageLedger.count()).toBe(0)
    expect(await admin.auditEvent.count()).toBe(0)
    expect(await admin.securityEvent.count()).toBe(0)
  })
})
