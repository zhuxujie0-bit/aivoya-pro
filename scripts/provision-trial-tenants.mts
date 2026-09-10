// 批量开设客户体验租户：与 szyq 主环境完全隔离的独立租户，每个租户一个 tenant_admin，
// 由客户的 admin 自行在成员管理里创建本公司子账号。复用 provision-demo-tenant.mts 的
// 事务与角色写法；密码按「简单默认」要求取固定模式（≥12 位，满足 AuthLoginRequestSchema）。
// 用法：DATABASE_URL=<direct/owner DSN> scripts/use-node26 npx tsx scripts/provision-trial-tenants.mts
//   可选 --count 10（默认 10）、--prefix trial（默认 trial）
// 输出：仓库根 .trial-tenant-credentials.json（0600，已 gitignore）+ stdout 摘要 JSON。
import { randomUUID } from 'node:crypto'
import { appendFile, chmod, readFile, rename, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import argon2 from 'argon2'
import { PERMISSION_KEYS } from '../packages/contracts/src/auth/permissions.ts'
import { createDatabaseClient } from '../packages/database/src/client.ts'

const CREDENTIALS_FILE = '.trial-tenant-credentials.json'
const CUSTOMER_ADMIN_PERMISSIONS = PERMISSION_KEYS.filter((key) => key !== 'system.admin')
const CREDENTIALS_PATH = fileURLToPath(new URL(`../${CREDENTIALS_FILE}`, import.meta.url))
const GITIGNORE_PATH = fileURLToPath(new URL('../.gitignore', import.meta.url))

function readOption(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  if (index === -1) return undefined
  const value = process.argv[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`)
  return value
}

const count = Number.parseInt(readOption('--count') ?? '10', 10)
if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error('INVALID_COUNT')
const prefix = (readOption('--prefix') ?? 'trial').trim().toLowerCase()
if (!/^[a-z0-9](?:[a-z0-9-]{0,20}[a-z0-9])?$/u.test(prefix)) throw new Error('INVALID_PREFIX')

async function ensureCredentialsIgnored(): Promise<void> {
  const contents = await readFile(GITIGNORE_PATH, 'utf8')
  const entries = contents.split(/\r?\n/u).map((line) => line.trim())
  if (entries.includes(CREDENTIALS_FILE)) return
  const prefixText = contents.endsWith('\n') ? '' : '\n'
  await appendFile(GITIGNORE_PATH, `${prefixText}${CREDENTIALS_FILE}\n`, 'utf8')
}

async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65_536,
    timeCost: 3,
    parallelism: 1,
  })
}

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL_REQUIRED')

await ensureCredentialsIgnored()

type TenantPlan = {
  slug: string
  name: string
  email: string
  displayName: string
  password: string
  passwordHash: string
}

const plans: TenantPlan[] = await Promise.all(
  Array.from({ length: count }, async (_, index) => {
    const ordinal = String(index + 1).padStart(2, '0')
    const slug = `${prefix}-c${ordinal}`
    // 简单默认密码：可读模式 + 序号，12 位以上；开号后由客户 admin 自行修改。
    const password = `Aivoya2026-c${ordinal}`
    return {
      slug,
      name: `体验租户 ${slug}`,
      email: `admin@${slug}.local`,
      displayName: `Trial C${ordinal} Admin`,
      password,
      passwordHash: await hashPassword(password),
    }
  }),
)

const database = createDatabaseClient(databaseUrl)
const results: Array<{ slug: string, tenantId: string, email: string }> = []

try {
  for (const plan of plans) {
    const tenantId = randomUUID()
    await database.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE aivoya_owner')

      const existingTenant = await tx.tenant.findUnique({ where: { slug: plan.slug } })
      const effectiveTenantId = existingTenant?.id ?? tenantId
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${effectiveTenantId}, true)`

      const existingUser = await tx.user.findUnique({ where: { emailNormalized: plan.email } })
      if (existingUser) {
        const membership = await tx.membership.findUnique({
          where: { tenantId_userId: { tenantId: effectiveTenantId, userId: existingUser.id } },
        })
        if (!membership) throw new Error(`ACCOUNT_ALREADY_BELONGS_ELSEWHERE:${plan.email}`)
      }

      const adminUser = await tx.user.upsert({
        where: { emailNormalized: plan.email },
        create: {
          emailNormalized: plan.email,
          displayName: plan.displayName,
          status: 'ACTIVE',
          devCredentialHash: plan.passwordHash,
        },
        update: {
          displayName: plan.displayName,
          status: 'ACTIVE',
          devCredentialHash: plan.passwordHash,
        },
      })

      await tx.$queryRaw`SELECT set_config('app.actor_id', ${adminUser.id}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${randomUUID()}, true)`

      await tx.tenant.upsert({
        where: { slug: plan.slug },
        create: { id: effectiveTenantId, slug: plan.slug, name: plan.name, status: 'ACTIVE', createdById: adminUser.id },
        update: { name: plan.name, status: 'ACTIVE' },
      })

      for (const permissionKey of PERMISSION_KEYS) {
        await tx.permission.upsert({
          where: { key: permissionKey },
          create: { key: permissionKey, description: permissionKey },
          update: { description: permissionKey },
        })
      }

      const adminRole = await tx.role.upsert({
        where: { tenantId_key: { tenantId: effectiveTenantId, key: 'tenant_admin' } },
        create: { tenantId: effectiveTenantId, key: 'tenant_admin', name: 'Tenant Admin', systemManaged: true },
        update: { name: 'Tenant Admin', systemManaged: true },
      })
      await tx.rolePermission.deleteMany({ where: { tenantId: effectiveTenantId, roleId: adminRole.id } })
      await tx.rolePermission.createMany({
        data: CUSTOMER_ADMIN_PERMISSIONS.map((permissionKey) => ({ tenantId: effectiveTenantId, roleId: adminRole.id, permissionKey })),
      })

      await tx.passwordCredential.upsert({
        where: { userId: adminUser.id },
        create: { userId: adminUser.id, passwordHash: plan.passwordHash, algorithm: 'ARGON2ID' },
        update: { passwordHash: plan.passwordHash, algorithm: 'ARGON2ID' },
      })
      const membership = await tx.membership.upsert({
        where: { tenantId_userId: { tenantId: effectiveTenantId, userId: adminUser.id } },
        create: { tenantId: effectiveTenantId, userId: adminUser.id, status: 'ACTIVE' },
        update: { status: 'ACTIVE', suspendedAt: null, removedAt: null },
      })
      await tx.membershipRole.deleteMany({ where: { tenantId: effectiveTenantId, membershipId: membership.id } })
      await tx.membershipRole.create({ data: { tenantId: effectiveTenantId, membershipId: membership.id, roleId: adminRole.id } })

      results.push({ slug: plan.slug, tenantId: effectiveTenantId, email: plan.email })
    })
  }

  const temporaryPath = `${CREDENTIALS_PATH}.${process.pid}.tmp`
  const document = {
    generatedAt: new Date().toISOString(),
    tenants: plans.map((plan, index) => ({
      slug: plan.slug,
      tenantId: results[index]!.tenantId,
      name: plan.name,
      admin: { email: plan.email, displayName: plan.displayName, password: plan.password, role: 'tenant_admin' },
    })),
  }
  await writeFile(temporaryPath, `${JSON.stringify(document, null, 2)}\n`, { mode: 0o600 })
  await rename(temporaryPath, CREDENTIALS_PATH)
  await chmod(CREDENTIALS_PATH, 0o600)

  process.stdout.write(`${JSON.stringify({
    ok: true,
    tenantCount: results.length,
    slugs: results.map(({ slug }) => slug),
    credentialsFile: CREDENTIALS_FILE,
  })}\n`)
} finally {
  await database.$disconnect()
}
