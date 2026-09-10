import { randomBytes, randomUUID } from 'node:crypto'
import { appendFile, chmod, readFile, rename, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import argon2 from 'argon2'
import { PERMISSION_KEYS } from '../packages/contracts/src/auth/permissions.ts'
import {
  permissionsForFunctions,
  type WorkspaceFunctionId,
} from '../packages/contracts/src/auth/members.ts'
import { createDatabaseClient } from '../packages/database/src/client.ts'

const CREDENTIALS_FILE = '.demo-tenant-credentials.json'
const CREDENTIALS_PATH = fileURLToPath(new URL(`../${CREDENTIALS_FILE}`, import.meta.url))
const GITIGNORE_PATH = fileURLToPath(new URL('../.gitignore', import.meta.url))
const DEFAULT_SLUG = 'demo-mingge'
const DEFAULT_NAME = '体验租户 demo-mingge'
const CUSTOMER_ADMIN_PERMISSIONS = PERMISSION_KEYS.filter((key) => key !== 'system.admin')

type AccountSpec = {
  localPart: string
  displayName: string
  isAdmin: boolean
  functions: WorkspaceFunctionId[]
}

const accountSpecs: AccountSpec[] = [
  { localPart: 'admin', displayName: 'Demo Mingge Admin', isAdmin: true, functions: [] },
  { localPart: 'sales', displayName: 'Demo Mingge Sales', isAdmin: false, functions: ['leads', 'campaigns', 'inbox'] },
  { localPart: 'ops', displayName: 'Demo Mingge Ops', isAdmin: false, functions: ['content', 'analytics'] },
  { localPart: 'buyer', displayName: 'Demo Mingge Buyer', isAdmin: false, functions: ['content'] },
]

function readOption(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  if (index === -1) return undefined
  const value = process.argv[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`)
  return value
}

function validateSlug(value: string): string {
  const slug = value.trim().toLowerCase()
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(slug)) {
    throw new Error('INVALID_TENANT_SLUG')
  }
  return slug
}

function generatePassword(): string {
  return randomBytes(24).toString('base64url')
}

async function ensureCredentialsIgnored(): Promise<void> {
  const contents = await readFile(GITIGNORE_PATH, 'utf8')
  const entries = contents.split(/\r?\n/u).map((line) => line.trim())
  if (entries.includes(CREDENTIALS_FILE)) return
  const prefix = contents.endsWith('\n') ? '' : '\n'
  await appendFile(GITIGNORE_PATH, `${prefix}${CREDENTIALS_FILE}\n`, 'utf8')
}

async function tenantIdFromExistingCredentials(expectedSlug: string): Promise<string | undefined> {
  try {
    const parsed = JSON.parse(await readFile(CREDENTIALS_PATH, 'utf8')) as {
      tenant?: { id?: unknown; slug?: unknown }
    }
    if (parsed.tenant?.slug !== expectedSlug) return undefined
    const id = parsed.tenant.id
    return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id)
      ? id
      : undefined
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return undefined
    throw error
  }
}

async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65_536,
    timeCost: 3,
    parallelism: 1,
  })
}

const slug = validateSlug(readOption('--slug') ?? DEFAULT_SLUG)
const name = (readOption('--name') ?? (slug === DEFAULT_SLUG ? DEFAULT_NAME : `体验租户 ${slug}`)).trim()
if (!name || name.length > 160) throw new Error('INVALID_TENANT_NAME')

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL_REQUIRED')

await ensureCredentialsIgnored()

const accounts = await Promise.all(accountSpecs.map(async (spec) => {
  const password = generatePassword()
  return {
    ...spec,
    email: `${spec.localPart}@${slug}.local`,
    password,
    passwordHash: await hashPassword(password),
  }
}))

const database = createDatabaseClient(databaseUrl)
let tenantId = await tenantIdFromExistingCredentials(slug) ?? randomUUID()

try {
  await database.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL ROLE aivoya_owner')
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`

    const existingUsers = new Map<string, { id: string }>()
    for (const account of accounts) {
      const existing = await tx.user.findUnique({ where: { emailNormalized: account.email } })
      if (existing) existingUsers.set(account.email, existing)
    }

    const adminAccount = accounts[0]!
    const adminUser = await tx.user.upsert({
      where: { emailNormalized: adminAccount.email },
      create: {
        emailNormalized: adminAccount.email,
        displayName: adminAccount.displayName,
        status: 'ACTIVE',
        devCredentialHash: adminAccount.passwordHash,
      },
      update: {
        displayName: adminAccount.displayName,
        status: 'ACTIVE',
        devCredentialHash: adminAccount.passwordHash,
      },
    })

    await tx.$queryRaw`SELECT set_config('app.actor_id', ${adminUser.id}, true)`
    await tx.$queryRaw`SELECT set_config('app.request_id', ${randomUUID()}, true)`

    for (const [email, user] of existingUsers) {
      const membership = await tx.membership.findUnique({
        where: { tenantId_userId: { tenantId, userId: user.id } },
      })
      if (!membership) throw new Error(`ACCOUNT_ALREADY_BELONGS_ELSEWHERE:${email}`)
    }

    await tx.tenant.upsert({
      where: { slug },
      create: { id: tenantId, slug, name, status: 'ACTIVE', createdById: adminUser.id },
      update: { name, status: 'ACTIVE' },
    })

    for (const permissionKey of PERMISSION_KEYS) {
      await tx.permission.upsert({
        where: { key: permissionKey },
        create: { key: permissionKey, description: permissionKey },
        update: { description: permissionKey },
      })
    }

    const adminRole = await tx.role.upsert({
      where: { tenantId_key: { tenantId, key: 'tenant_admin' } },
      create: { tenantId, key: 'tenant_admin', name: 'Tenant Admin', systemManaged: true },
      update: { name: 'Tenant Admin', systemManaged: true },
    })
    await tx.rolePermission.deleteMany({ where: { tenantId, roleId: adminRole.id } })
    await tx.rolePermission.createMany({
      data: CUSTOMER_ADMIN_PERMISSIONS.map((permissionKey) => ({ tenantId, roleId: adminRole.id, permissionKey })),
    })

    for (const account of accounts) {
      const user = await tx.user.upsert({
        where: { emailNormalized: account.email },
        create: {
          emailNormalized: account.email,
          displayName: account.displayName,
          status: 'ACTIVE',
          devCredentialHash: account.passwordHash,
        },
        update: {
          displayName: account.displayName,
          status: 'ACTIVE',
          devCredentialHash: account.passwordHash,
        },
      })
      await tx.passwordCredential.upsert({
        where: { userId: user.id },
        create: { userId: user.id, passwordHash: account.passwordHash, algorithm: 'ARGON2ID' },
        update: { passwordHash: account.passwordHash, algorithm: 'ARGON2ID' },
      })
      const membership = await tx.membership.upsert({
        where: { tenantId_userId: { tenantId, userId: user.id } },
        create: { tenantId, userId: user.id, status: 'ACTIVE' },
        update: { status: 'ACTIVE', suspendedAt: null, removedAt: null },
      })

      let roleId = adminRole.id
      if (!account.isAdmin) {
        const role = await tx.role.upsert({
          where: { tenantId_key: { tenantId, key: `member:${user.id}` } },
          create: {
            tenantId,
            key: `member:${user.id}`,
            name: account.displayName,
            systemManaged: false,
          },
          update: { name: account.displayName, systemManaged: false },
        })
        roleId = role.id
        const grantedPermissions = permissionsForFunctions(account.functions)
        await tx.rolePermission.deleteMany({ where: { tenantId, roleId } })
        await tx.rolePermission.createMany({
          data: grantedPermissions.map((permissionKey) => ({ tenantId, roleId, permissionKey })),
        })
      }

      await tx.membershipRole.deleteMany({ where: { tenantId, membershipId: membership.id } })
      await tx.membershipRole.create({ data: { tenantId, membershipId: membership.id, roleId } })
    }
  })

  const temporaryPath = `${CREDENTIALS_PATH}.${process.pid}.tmp`
  const document = {
    generatedAt: new Date().toISOString(),
    tenant: { id: tenantId, slug, name },
    accounts: accounts.map(({ email, displayName, password, isAdmin, functions }) => ({
      email,
      displayName,
      password,
      isAdmin,
      functions: isAdmin ? ['all'] : functions,
    })),
  }
  await writeFile(temporaryPath, `${JSON.stringify(document, null, 2)}\n`, { mode: 0o600 })
  await rename(temporaryPath, CREDENTIALS_PATH)
  await chmod(CREDENTIALS_PATH, 0o600)

  process.stdout.write(`${JSON.stringify({
    ok: true,
    tenantId,
    slug,
    memberCount: accounts.length,
    adminPermissionCount: CUSTOMER_ADMIN_PERMISSIONS.length,
    credentialsFile: CREDENTIALS_FILE,
  })}\n`)
} finally {
  await database.$disconnect()
}
