import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/prisma/client.js'

export type DatabaseClient = PrismaClient

let prismaClient: DatabaseClient | undefined
let testDatabaseUrl: string | undefined

export function createDatabaseClient(databaseUrl: string): DatabaseClient {
  const adapter = new PrismaPg(databaseUrl)
  return new PrismaClient({ adapter })
}

export function getPrismaClient(): DatabaseClient {
  const databaseUrl = testDatabaseUrl ?? process.env.DATABASE_URL
  if (!databaseUrl) throw new Error('DATABASE_URL is required to create the runtime Prisma client')
  prismaClient ??= createDatabaseClient(databaseUrl)
  return prismaClient
}

export function configurePrismaClientForTesting(databaseUrl: string): void {
  if (process.env.APP_ENV !== 'test') throw new Error('Prisma test configuration requires APP_ENV=test')
  if (prismaClient) throw new Error('resetPrismaClientForTesting must be called before reconfiguration')
  testDatabaseUrl = databaseUrl
}

export async function resetPrismaClientForTesting(): Promise<void> {
  if (prismaClient) await prismaClient.$disconnect()
  prismaClient = undefined
  testDatabaseUrl = undefined
}

export async function probeDatabase(client: DatabaseClient): Promise<void> {
  await client.$queryRaw`SELECT 1 AS value`
}

export async function disconnectDatabase(client: DatabaseClient): Promise<void> {
  await client.$disconnect()
}
