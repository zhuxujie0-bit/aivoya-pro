import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { GenericContainer, RandomPortGenerator, Wait, type StartedTestContainer } from 'testcontainers'
import { Client } from 'pg'
import { bootstrapRuntimeRoles } from '../admin/bootstrap-runtime-roles.js'
import {
  createDatabaseClient,
  resetPrismaClientForTesting,
  type DatabaseClient,
} from '../client.js'
import type { Postgres16Fixture as Postgres16FixtureView, Postgres16FixtureUrls } from './fixture-context.js'

const run = promisify(execFile)
const databaseRoot = fileURLToPath(new URL('../../', import.meta.url))
const prismaCli = fileURLToPath(new URL('../../../../node_modules/prisma/build/index.js', import.meta.url))
const prismaConfigModule = pathToFileURL(fileURLToPath(new URL('../../../../node_modules/prisma/config.js', import.meta.url))).href
const schemaPath = fileURLToPath(new URL('../../prisma/schema.prisma', import.meta.url))
const migrationsPath = fileURLToPath(new URL('../../prisma/migrations', import.meta.url))
const activeFixtures = new Set<StartedPostgres16Fixture>()
const randomPortGenerator = new RandomPortGenerator()
export const MAX_HOST_PORT_START_ATTEMPTS = 3

export type HostPortGenerator = (excludedPorts: readonly number[]) => Promise<number>

export interface HostPortBindingRetryOptions<T> {
  readonly excludedPorts: readonly number[]
  readonly generatePort: HostPortGenerator
  readonly start: (hostPort: number) => Promise<T>
}

export async function generateRandomHostPort(excludedPorts: readonly number[] = []): Promise<number> {
  let port: number
  do {
    port = await randomPortGenerator.generatePort()
  } while (excludedPorts.includes(port))
  return port
}

export function fixtureHostPortExclusions(environment: NodeJS.ProcessEnv = process.env): number[] {
  const ryukPort = Number(environment.TESTCONTAINERS_RYUK_PORT)
  return Number.isSafeInteger(ryukPort) && ryukPort > 0 ? [5432, ryukPort] : [5432]
}

export async function retryHostPortBinding<T>(options: HostPortBindingRetryOptions<T>): Promise<T> {
  return retryPortBinding(options, isPostgresHostPortBindingError)
}

export async function retryRyukPortBinding<T>(options: HostPortBindingRetryOptions<T>): Promise<T> {
  return retryPortBinding(options, isRyukPortBindingError)
}

async function retryPortBinding<T>(
  options: HostPortBindingRetryOptions<T>,
  isRetryableError: (error: unknown) => boolean,
): Promise<T> {
  for (let attempt = 0; attempt < MAX_HOST_PORT_START_ATTEMPTS; attempt += 1) {
    const hostPort = await options.generatePort(options.excludedPorts)
    try {
      return await options.start(hostPort)
    } catch (error: unknown) {
      if (!isRetryableError(error) || attempt === MAX_HOST_PORT_START_ATTEMPTS - 1) throw error
    }
  }
  throw new Error('Host port retry loop exhausted unexpectedly')
}

function isPostgresHostPortBindingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /Bind for (?:0\.0\.0\.0|127\.0\.0\.1|\[::\]):\d+ failed: port is already allocated|Timed out after \d+ms while waiting for container ports to be bound to the host/.test(message)
}

function isRyukPortBindingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message === 'Expected Reaper to map exposed port 8080'
}

export interface PrismaCommandInvocation {
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
}

export type PrismaCommandRunner = (invocation: PrismaCommandInvocation) => Promise<void>

export interface Postgres16FixtureOptions {
  readonly adminUsername?: string
  readonly initialize?: boolean
  readonly runPrisma?: PrismaCommandRunner
}

export function assertLoopbackPostgres16TestUrl(value: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('AIVOYA_TEST_POSTGRES16_ADMIN_URL_INVALID')
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Error('AIVOYA_TEST_POSTGRES16_ADMIN_URL_INVALID')
  }
  if (!new Set(['127.0.0.1', 'localhost', '[::1]']).has(url.hostname)) {
    throw new Error('AIVOYA_TEST_POSTGRES16_ADMIN_URL_MUST_BE_LOOPBACK')
  }
  if (url.pathname !== '/aivoya') {
    throw new Error('AIVOYA_TEST_POSTGRES16_ADMIN_URL_MUST_TARGET_AIVOYA')
  }
  return url
}

export async function executePrismaCommand(invocation: PrismaCommandInvocation): Promise<void> {
  await run(process.execPath, [prismaCli, ...invocation.args], invocation)
}

export interface StartedPostgres16Fixture extends Postgres16FixtureView {
  readonly container: StartedTestContainer
  deployMigrations(): Promise<void>
  migrateDev(name: string): Promise<void>
  verifyMigrateDevInTemporaryWorkspace(name: string): Promise<void>
  generatePrismaClient(): Promise<void>
  stop(): Promise<void>
}

export interface AttachedPostgres16Fixture extends Postgres16FixtureView {
  stop(): Promise<void>
}

export async function attachPostgres16Fixture(databaseUrl: string): Promise<AttachedPostgres16Fixture> {
  const adminUrl = assertLoopbackPostgres16TestUrl(databaseUrl)
  const versionClient = new Client({ connectionString: adminUrl.toString() })
  await versionClient.connect()
  try {
    const result = await versionClient.query<{ server_version_num: string }>('SHOW server_version_num')
    const version = Number(result.rows[0]?.server_version_num)
    if (!Number.isSafeInteger(version) || version < 160_000 || version >= 170_000) {
      throw new Error(`AIVOYA_TEST_POSTGRES16_VERSION_REQUIRED:${result.rows[0]?.server_version_num ?? 'unknown'}`)
    }
  } finally {
    await versionClient.end()
  }

  const migratorPassword = password()
  const appPassword = password()
  const workerPassword = password()
  await bootstrapRuntimeRoles({
    databaseUrl: adminUrl.toString(),
    migratorPassword,
    appPassword,
    workerPassword,
  })
  const urls = {
    admin: adminUrl.toString(),
    migrator: withCredentials(adminUrl, 'aivoya_migrator', migratorPassword),
    app: withCredentials(adminUrl, 'aivoya_app', appPassword),
    worker: withCredentials(adminUrl, 'aivoya_worker', workerPassword),
  }
  await executePrismaCommand({
    args: ['migrate', 'deploy', '--config', fileURLToPath(new URL('../../../../prisma.config.ts', import.meta.url))],
    cwd: databaseRoot,
    env: { DATABASE_URL: urls.migrator, PATH: process.env.PATH ?? '' },
  })
  return {
    port: Number(adminUrl.port || '5432'),
    urls,
    createAdminClient: () => createDatabaseClient(urls.admin),
    async stop() {
      await resetPrismaClientForTesting()
    },
  }
}

class Fixture implements StartedPostgres16Fixture {
  readonly port: number
  readonly urls: Postgres16FixtureUrls
  private stopped = false

  constructor(
    readonly container: StartedTestContainer,
    host: string,
    port: number,
    adminUsername: string,
    adminPassword: string,
    private readonly prismaCommandRunner: PrismaCommandRunner,
  ) {
    this.port = port
    const migratorPassword = password()
    const appPassword = password()
    const workerPassword = password()
    this.urls = {
      admin: databaseUrl(adminUsername, adminPassword, host, port),
      migrator: databaseUrl('aivoya_migrator', migratorPassword, host, port),
      app: databaseUrl('aivoya_app', appPassword, host, port),
      worker: databaseUrl('aivoya_worker', workerPassword, host, port),
    }
    this.bootstrapPasswords = { migratorPassword, appPassword, workerPassword }
  }

  private readonly bootstrapPasswords: {
    readonly migratorPassword: string
    readonly appPassword: string
    readonly workerPassword: string
  }

  async initialize(): Promise<void> {
    await bootstrapRuntimeRoles({
      databaseUrl: this.urls.admin,
      migratorPassword: this.bootstrapPasswords.migratorPassword,
      appPassword: this.bootstrapPasswords.appPassword,
      workerPassword: this.bootstrapPasswords.workerPassword,
    })
    await this.deployMigrations()
  }

  createAdminClient(): DatabaseClient {
    return createDatabaseClient(this.urls.admin)
  }

  async generatePrismaClient(): Promise<void> {
    await this.runPrisma(['generate'])
  }

  async deployMigrations(): Promise<void> {
    await this.runPrisma(['migrate', 'deploy'])
  }

  async migrateDev(name: string): Promise<void> {
    const shadow = await this.createShadowDatabase()
    try {
      await this.runPrisma(['migrate', 'dev', '--name', name], {
        SHADOW_DATABASE_URL: shadow.url,
      })
    } finally {
      await this.dropDatabase(shadow.name)
    }
  }

  async verifyMigrateDevInTemporaryWorkspace(name: string): Promise<void> {
    const shadow = await this.createShadowDatabase()
    const workspace = await createTemporaryMigrationWorkspace()
    try {
      await this.runPrisma(['migrate', 'dev', '--name', name], {
        SHADOW_DATABASE_URL: shadow.url,
      }, workspace.configPath)
    } finally {
      await rm(workspace.directory, { recursive: true, force: true })
      await this.dropDatabase(shadow.name)
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    activeFixtures.delete(this)
    await resetPrismaClientForTesting()
    await this.container.stop()
  }

  private async runPrisma(args: readonly string[], environment: NodeJS.ProcessEnv = {}, configPath = fileURLToPath(new URL('../../../../prisma.config.ts', import.meta.url))): Promise<void> {
    await this.prismaCommandRunner({
      args: [...args, '--config', configPath],
      cwd: databaseRoot,
      env: { DATABASE_URL: this.urls.migrator, ...environment, PATH: process.env.PATH ?? '' },
    })
  }

  private async createShadowDatabase(): Promise<{ name: string; url: string }> {
    const name = `aivoya_shadow_${randomBytes(8).toString('hex')}`
    const admin = new Client({ connectionString: this.urls.admin })
    await admin.connect()
    try {
      await admin.query(`CREATE DATABASE ${quoteIdentifier(name)}`)
      await admin.query(`GRANT CONNECT, TEMPORARY ON DATABASE ${quoteIdentifier(name)} TO aivoya_migrator`)
      await admin.query(`GRANT CREATE ON DATABASE ${quoteIdentifier(name)} TO aivoya_owner`)
    } finally {
      await admin.end()
    }

    const shadowAdmin = new Client({ connectionString: withDatabaseName(this.urls.admin, name) })
    await shadowAdmin.connect()
    try {
      await shadowAdmin.query('ALTER SCHEMA public OWNER TO aivoya_owner')
      await shadowAdmin.query('GRANT USAGE, CREATE ON SCHEMA public TO aivoya_migrator')
    } finally {
      await shadowAdmin.end()
    }

    return { name, url: withDatabaseName(this.urls.migrator, name) }
  }

  private async dropDatabase(name: string): Promise<void> {
    const admin = new Client({ connectionString: this.urls.admin })
    await admin.connect()
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(name)} WITH (FORCE)`)
    } finally {
      await admin.end()
    }
  }
}

function password(): string {
  return randomBytes(24).toString('base64url')
}

function databaseUrl(username: string, userPassword: string, host: string, port: number): string {
  return `postgresql://${username}:${encodeURIComponent(userPassword)}@${host}:${port}/aivoya`
}

function withDatabaseName(databaseUrl: string, databaseName: string): string {
  const url = new URL(databaseUrl)
  url.pathname = `/${databaseName}`
  return url.toString()
}

function withCredentials(databaseUrl: URL, username: string, userPassword: string): string {
  const url = new URL(databaseUrl)
  url.username = username
  url.password = userPassword
  return url.toString()
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`
}

async function createTemporaryMigrationWorkspace(): Promise<{ directory: string; configPath: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'aivoya-prisma-migrate-dev-'))
  const temporarySchemaPath = join(directory, 'schema.prisma')
  const temporaryMigrationsPath = join(directory, 'migrations')
  const configPath = join(directory, 'prisma.config.ts')
  try {
    await cp(migrationsPath, temporaryMigrationsPath, { recursive: true })
  } catch (error: unknown) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
    await mkdir(temporaryMigrationsPath, { recursive: true })
  }
  const schema = await readFile(schemaPath, 'utf8')
  await writeFile(temporarySchemaPath, `${schema}\nmodel Task0MigrateDevProof {\n  id Int @id\n}\n`)
  await writeFile(configPath, `import { defineConfig } from ${JSON.stringify(prismaConfigModule)}\n\nexport default defineConfig({\n  schema: ${JSON.stringify(temporarySchemaPath)},\n  migrations: { path: ${JSON.stringify(temporaryMigrationsPath)} },\n  datasource: { url: process.env.DATABASE_URL, shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL },\n})\n`)
  return { directory, configPath }
}

export async function startPostgres16Fixture(options: Postgres16FixtureOptions = {}): Promise<StartedPostgres16Fixture> {
  const adminUsername = options.adminUsername ?? 'postgres'
  const adminPassword = password()
  const container = await retryHostPortBinding({
    excludedPorts: fixtureHostPortExclusions(),
    generatePort: generateRandomHostPort,
    start: (hostPort) => new GenericContainer('postgres:16-alpine')
      .withEnvironment({
        POSTGRES_DB: 'aivoya',
        POSTGRES_USER: adminUsername,
        POSTGRES_PASSWORD: adminPassword,
      })
      .withExposedPorts({ container: 5432, host: hostPort })
      .withStartupTimeout(60_000)
      .withWaitStrategy(Wait.forAll([
        Wait.forListeningPorts(),
        Wait.forLogMessage(/database system is ready to accept connections/, 2),
      ]))
      .start(),
  })
  const fixture = new Fixture(
    container,
    container.getHost(),
    container.getMappedPort(5432),
    adminUsername,
    adminPassword,
    options.runPrisma ?? executePrismaCommand,
  )
  activeFixtures.add(fixture)
  try {
    if (options.initialize ?? true) await fixture.initialize()
    return fixture
  } catch (error) {
    await fixture.stop()
    throw error
  }
}

export async function stopPostgres16Fixtures(): Promise<void> {
  await Promise.all([...activeFixtures].map((fixture) => fixture.stop()))
}
