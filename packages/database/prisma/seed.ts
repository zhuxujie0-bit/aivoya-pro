import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import argon2 from 'argon2'
import { PERMISSION_KEYS, SYSTEM_ROLE_KEYS, type PermissionKey } from '@aivoya/contracts'
import { createDatabaseClient } from '../src/client.js'
import { loadLocalEnvironment } from '../src/admin/load-local-environment.js'

const ids = {
  tenant: '00000000-0000-4000-8000-000000000001',
  users: {
    tenant_admin: '00000000-0000-4000-8000-000000000101',
    sales: '00000000-0000-4000-8000-000000000102',
    reviewer: '00000000-0000-4000-8000-000000000103',
  },
  memberships: {
    tenant_admin: '00000000-0000-4000-8000-000000000201',
    sales: '00000000-0000-4000-8000-000000000202',
    reviewer: '00000000-0000-4000-8000-000000000203',
  },
  roles: {
    tenant_admin: '00000000-0000-4000-8000-000000000301',
    sales: '00000000-0000-4000-8000-000000000302',
    reviewer: '00000000-0000-4000-8000-000000000303',
  },
  plan: '00000000-0000-4000-8000-000000000401',
  subscription: '00000000-0000-4000-8000-000000000501',
  bucket: '00000000-0000-4000-8000-000000000601',
} as const

const users = {
  tenant_admin: { email: 'admin@aivoya.local', displayName: 'Aivoya Admin' },
  sales: { email: 'sales@aivoya.local', displayName: 'Aivoya Sales' },
  reviewer: { email: 'reviewer@aivoya.local', displayName: 'Aivoya Reviewer' },
} as const

const grants: Record<(typeof SYSTEM_ROLE_KEYS)[number], readonly PermissionKey[]> = {
  // system.admin is an internal-staff, cross-tenant permission (operator console). It must
  // NEVER be granted to a tenant role — a customer's own admin would otherwise reach every
  // tenant's billing. Grant it only to internal operator accounts, individually.
  tenant_admin: PERMISSION_KEYS.filter((key) => key !== 'system.admin'),
  sales: [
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
  ],
  reviewer: ['product.read', 'content.read', 'campaign.read', 'audit.read', 'job.read'],
}

export async function seedDevelopmentDatabase(env: NodeJS.ProcessEnv): Promise<void> {
  if (env.APP_ENV === 'production') throw new Error('DEV_SEED_FORBIDDEN_IN_PRODUCTION')
  const password = env.DEV_SEED_PASSWORD
  if (!password || password.length < 12) throw new Error('DEV_SEED_PASSWORD_INVALID')
  const directDatabaseUrl = env.DATABASE_DIRECT_URL
  if (!directDatabaseUrl) throw new Error('DEV_SEED_DATABASE_URL_MISSING')
  await seedWithMigratorTransaction(password, directDatabaseUrl)
}

async function seedWithMigratorTransaction(password: string, directDatabaseUrl: string): Promise<void> {
  const database = createDatabaseClient(directDatabaseUrl)

  try {
    const credentialHash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 65_536,
      timeCost: 3,
      parallelism: 1,
    })
    await database.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE aivoya_owner')
      const requestId = randomUUID()
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${ids.tenant}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${ids.users.tenant_admin}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${requestId}, true)`

      const actualUserIds = {} as Record<(typeof SYSTEM_ROLE_KEYS)[number], string>
      for (const roleKey of SYSTEM_ROLE_KEYS) {
        const identity = users[roleKey]
        const user = await tx.user.upsert({
          where: { emailNormalized: identity.email },
          create: {
            id: ids.users[roleKey],
            emailNormalized: identity.email,
            displayName: identity.displayName,
            status: 'ACTIVE',
            devCredentialHash: credentialHash,
          },
          update: {
            displayName: identity.displayName,
            status: 'ACTIVE',
            devCredentialHash: credentialHash,
          },
        })
        actualUserIds[roleKey] = user.id
        // Two separate credential stores:
        //   * users.credential_hash (devCredentialHash) -> POST /api/v1/dev/login
        //   * password_credentials  -> POST /api/v1/auth/login (the formal flow the web UI uses)
        // Seed both so either login path authenticates the same demo password.
        await tx.passwordCredential.upsert({
          where: { userId: user.id },
          create: { userId: user.id, passwordHash: credentialHash, algorithm: 'ARGON2ID' },
          update: { passwordHash: credentialHash, algorithm: 'ARGON2ID' },
        })
      }

      await tx.tenant.upsert({
        where: { slug: 'aivoya-demo' },
        create: {
          id: ids.tenant,
          slug: 'aivoya-demo',
          name: 'Aivoya Demo',
          status: 'ACTIVE',
          createdById: actualUserIds.tenant_admin,
        },
        update: { name: 'Aivoya Demo', status: 'ACTIVE' },
      })

      for (const permissionKey of PERMISSION_KEYS) {
        await tx.permission.upsert({
          where: { key: permissionKey },
          create: { key: permissionKey, description: permissionKey },
          update: { description: permissionKey },
        })
      }

      for (const roleKey of SYSTEM_ROLE_KEYS) {
        const membership = await tx.membership.upsert({
          where: { tenantId_userId: { tenantId: ids.tenant, userId: actualUserIds[roleKey] } },
          create: {
            id: ids.memberships[roleKey],
            tenantId: ids.tenant,
            userId: actualUserIds[roleKey],
            status: 'ACTIVE',
          },
          update: { status: 'ACTIVE', suspendedAt: null, removedAt: null },
        })
        const role = await tx.role.upsert({
          where: { tenantId_key: { tenantId: ids.tenant, key: roleKey } },
          create: {
            id: ids.roles[roleKey],
            tenantId: ids.tenant,
            key: roleKey,
            name: users[roleKey].displayName,
            systemManaged: true,
          },
          update: { name: users[roleKey].displayName, systemManaged: true },
        })
        await tx.rolePermission.deleteMany({
          where: { tenantId: ids.tenant, roleId: role.id },
        })
        await tx.rolePermission.createMany({
          data: grants[roleKey].map((permissionKey) => ({
            tenantId: ids.tenant,
            roleId: role.id,
            permissionKey,
          })),
        })
        await tx.membershipRole.deleteMany({
          where: { tenantId: ids.tenant, membershipId: membership.id },
        })
        await tx.membershipRole.create({
          data: {
            tenantId: ids.tenant,
            membershipId: membership.id,
            roleId: role.id,
          },
        })
      }

      await tx.entitlementDefinition.upsert({
        where: { key: 'phase0.test.jobs' },
        create: {
          key: 'phase0.test.jobs',
          kind: 'QUOTA',
          description: 'Phase 0 development test jobs',
          unit: 'job',
        },
        update: { kind: 'QUOTA', description: 'Phase 0 development test jobs', unit: 'job' },
      })

      let plan = await tx.plan.findUnique({
        where: { key_version: { key: 'phase0-dev', version: 1 } },
      })
      if (!plan) {
        plan = await tx.plan.create({
          data: {
            id: ids.plan,
            key: 'phase0-dev',
            version: 1,
            name: 'Phase 0 Development',
          },
        })
      }
      if (!plan.publishedAt) {
        plan = await tx.plan.update({
          where: { id: plan.id },
          data: { name: 'Phase 0 Development' },
        })
        await tx.planEntitlement.upsert({
          where: {
            planId_planVersion_entitlementKey: {
              planId: plan.id,
              planVersion: plan.version,
              entitlementKey: 'phase0.test.jobs',
            },
          },
          update: { enabled: true, limitValue: 1000n },
          create: {
            planId: plan.id,
            planVersion: plan.version,
            entitlementKey: 'phase0.test.jobs',
            enabled: true,
            limitValue: 1000n,
          },
        })
        plan = await tx.plan.update({
          where: { id: plan.id },
          data: { publishedAt: new Date() },
        })
      } else {
        const entitlement = await tx.planEntitlement.findUnique({
          where: {
            planId_planVersion_entitlementKey: {
              planId: plan.id,
              planVersion: plan.version,
              entitlementKey: 'phase0.test.jobs',
            },
          },
        })
        if (
          plan.name !== 'Phase 0 Development'
          || !entitlement
          || !entitlement.enabled
          || entitlement.limitValue !== 1000n
        ) {
          throw new Error('DEV_SEED_PLAN_INVALID')
        }
      }

      await tx.tenantSubscription.upsert({
        where: { id: ids.subscription },
        create: {
          id: ids.subscription,
          tenantId: ids.tenant,
          planId: plan.id,
          planVersion: plan.version,
          status: 'ACTIVE',
          startsAt: new Date(0),
        },
        update: { status: 'ACTIVE', endsAt: null },
      })
      await tx.quotaBucket.upsert({
        where: { tenantId_entitlementKey_periodKey: {
          tenantId: ids.tenant,
          entitlementKey: 'phase0.test.jobs',
          periodKey: 'development',
        } },
        create: {
          id: ids.bucket,
          tenantId: ids.tenant,
          subscriptionId: ids.subscription,
          entitlementKey: 'phase0.test.jobs',
          periodKey: 'development',
          limitValue: 1000n,
        },
        update: { subscriptionId: ids.subscription, limitValue: 1000n },
      })
    })
  } finally {
    await database.$disconnect()
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : undefined
if (invokedPath && fileURLToPath(import.meta.url) === invokedPath) {
  loadLocalEnvironment()
  seedDevelopmentDatabase(process.env).catch((error: unknown) => {
    const message = error instanceof Error && error.message.startsWith('DEV_SEED_')
      ? error.message
      : 'DEV_SEED_FAILED'
    console.error(message)
    process.exitCode = 1
  })
}
