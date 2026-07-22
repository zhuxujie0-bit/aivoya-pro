import { configurePrismaClientForTesting, createDatabaseClient, type DatabaseClient } from '../client.js'

export interface Postgres16FixtureUrls {
  readonly admin: string
  readonly migrator: string
  readonly app: string
  readonly worker: string
}

export interface Postgres16FixtureDescriptor {
  readonly port: number
  readonly urls: Postgres16FixtureUrls
}

export interface Postgres16Fixture {
  readonly port: number
  readonly urls: Postgres16FixtureUrls
  createAdminClient(): DatabaseClient
}

let fixture: Postgres16Fixture | undefined

export function installPostgres16FixtureForTesting(
  descriptor: Postgres16FixtureDescriptor,
  role: 'app' | 'worker' = 'app',
): void {
  configurePrismaClientForTesting(descriptor.urls[role])
  fixture = {
    port: descriptor.port,
    urls: descriptor.urls,
    createAdminClient: () => createDatabaseClient(descriptor.urls.admin),
  }
}

export function getPostgres16Fixture(): Postgres16Fixture {
  if (!fixture) throw new Error('PostgreSQL 16 integration fixture is not installed')
  return fixture
}
