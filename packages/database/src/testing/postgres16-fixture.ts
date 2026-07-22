import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers'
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
const activeFixtures = new Set<StartedPostgres16Fixture>()

export interface StartedPostgres16Fixture extends Postgres16FixtureView {
  readonly container: StartedTestContainer
  deployMigrations(): Promise<void>
  migrateDev(name: string): Promise<void>
  generatePrismaClient(): Promise<void>
  stop(): Promise<void>
}

class Fixture implements StartedPostgres16Fixture {
  readonly port: number
  readonly urls: Postgres16FixtureUrls
  private stopped = false

  constructor(readonly container: StartedTestContainer, host: string, port: number, adminPassword: string) {
    this.port = port
    const migratorPassword = password()
    const appPassword = password()
    const workerPassword = password()
    this.urls = {
      admin: databaseUrl('postgres', adminPassword, host, port),
      migrator: databaseUrl('aivoya_migrator', migratorPassword, host, port),
      app: databaseUrl('aivoya_app', appPassword, host, port),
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
    await this.runPrisma(['migrate', 'dev', '--name', name, '--skip-generate'])
  }

  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    activeFixtures.delete(this)
    await resetPrismaClientForTesting()
    await this.container.stop()
  }

  private async runPrisma(args: readonly string[]): Promise<void> {
    await run(process.execPath, [prismaCli, ...args, '--config', fileURLToPath(new URL('../../../../prisma.config.ts', import.meta.url))], {
      cwd: databaseRoot,
      env: { DATABASE_URL: this.urls.migrator, PATH: process.env.PATH ?? '' },
    })
  }
}

function password(): string {
  return randomBytes(24).toString('base64url')
}

function databaseUrl(username: string, userPassword: string, host: string, port: number): string {
  return `postgresql://${username}:${encodeURIComponent(userPassword)}@${host}:${port}/aivoya`
}

export async function startPostgres16Fixture(): Promise<StartedPostgres16Fixture> {
  const adminPassword = password()
  const container = await new GenericContainer('postgres:16-alpine')
    .withEnvironment({
      POSTGRES_DB: 'aivoya',
      POSTGRES_USER: 'postgres',
      POSTGRES_PASSWORD: adminPassword,
    })
    .withExposedPorts(5432)
    .withStartupTimeout(60_000)
    .withWaitStrategy(Wait.forAll([
      Wait.forListeningPorts(),
      Wait.forLogMessage(/database system is ready to accept connections/, 2),
    ]))
    .start()
  const fixture = new Fixture(container, container.getHost(), container.getMappedPort(5432), adminPassword)
  activeFixtures.add(fixture)
  try {
    await fixture.initialize()
    return fixture
  } catch (error) {
    await fixture.stop()
    throw error
  }
}

export async function stopPostgres16Fixtures(): Promise<void> {
  await Promise.all([...activeFixtures].map((fixture) => fixture.stop()))
}
