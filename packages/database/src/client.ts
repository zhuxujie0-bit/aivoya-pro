import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/prisma/client.js'

export type DatabaseClient = PrismaClient

export function createDatabaseClient(databaseUrl: string): DatabaseClient {
  const adapter = new PrismaPg(databaseUrl)
  return new PrismaClient({ adapter })
}

export async function probeDatabase(client: DatabaseClient): Promise<void> {
  await client.$queryRaw`SELECT 1 AS value`
}

export async function disconnectDatabase(client: DatabaseClient): Promise<void> {
  await client.$disconnect()
}
