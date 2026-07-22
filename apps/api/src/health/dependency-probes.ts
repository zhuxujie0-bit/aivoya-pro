import type { HealthDependency } from './health.types.js'

export const EXPECTED_DATABASE_MIGRATION = '20260721100000_reliable_jobs_events'

export interface HealthProbeInput {
  readonly expectedMigration: string
  readonly redisRequired: boolean
  readonly s3HealthUrl?: string
  readonly mailpitHealthUrl?: string
  queryDatabase(sql: string): Promise<readonly Record<string, unknown>[]>
  pingRedis(): Promise<string>
  fetchUrl(url: string): Promise<{ readonly ok: boolean }>
}

export interface ApiHealthRuntimeInput {
  readonly config: {
    readonly readinessRedisRequired: boolean
    readonly s3HealthUrl?: string
    readonly mailpitHealthUrl?: string
  }
  readonly database: {
    $queryRawUnsafe(sql: string): Promise<readonly Record<string, unknown>[]>
    $disconnect(): Promise<void>
  }
  readonly redis: {
    readonly status: string
    ping(): Promise<string>
    quit(): Promise<unknown>
    disconnect(): void
  }
  fetchUrl(url: string): Promise<{ readonly ok: boolean }>
}

export interface ApiHealthRuntime {
  readonly dependencies: readonly HealthDependency[]
  close(): Promise<void>
}

export function createHealthDependencies(input: HealthProbeInput): HealthDependency[] {
  const dependencies: HealthDependency[] = [
    {
      name: 'postgresql',
      requiredForApi: true,
      check: async () => {
        await input.queryDatabase('SELECT 1')
      },
    },
    {
      name: 'migration',
      requiredForApi: true,
      check: async () => {
        const rows = await input.queryDatabase(
          'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY finished_at DESC LIMIT 1',
        )
        if (rows[0]?.migration_name !== input.expectedMigration) {
          throw new Error('HEALTH_MIGRATION_MISMATCH')
        }
      },
    },
    {
      name: 'redis',
      requiredForApi: input.redisRequired,
      check: async () => {
        if (await input.pingRedis() !== 'PONG') throw new Error('HEALTH_REDIS_UNAVAILABLE')
      },
    },
  ]

  const optionalHttpDependencies = [
    ['minio', input.s3HealthUrl],
    ['mailpit', input.mailpitHealthUrl],
  ] as const

  for (const [name, url] of optionalHttpDependencies) {
    if (!url) continue
    dependencies.push({
      name,
      requiredForApi: false,
      check: async () => {
        if (!(await input.fetchUrl(url)).ok) throw new Error(`HEALTH_${name.toUpperCase()}_UNAVAILABLE`)
      },
    })
  }

  return dependencies
}

export function createApiHealthRuntime(input: ApiHealthRuntimeInput): ApiHealthRuntime {
  const dependencies = createHealthDependencies({
    expectedMigration: EXPECTED_DATABASE_MIGRATION,
    redisRequired: input.config.readinessRedisRequired,
    ...(input.config.s3HealthUrl ? { s3HealthUrl: input.config.s3HealthUrl } : {}),
    ...(input.config.mailpitHealthUrl ? { mailpitHealthUrl: input.config.mailpitHealthUrl } : {}),
    queryDatabase: (sql) => input.database.$queryRawUnsafe(sql),
    pingRedis: () => input.redis.ping(),
    fetchUrl: input.fetchUrl,
  })
  let closed = false

  return {
    dependencies,
    async close() {
      if (closed) return
      closed = true

      const closeRedis = async () => {
        if (input.redis.status !== 'ready') {
          input.redis.disconnect()
          return
        }
        try {
          await input.redis.quit()
        } catch {
          input.redis.disconnect()
        }
      }
      const results = await Promise.allSettled([closeRedis(), input.database.$disconnect()])
      const failures = results
        .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
        .map(({ reason }) => reason)
      if (failures.length === 1) throw failures[0]
      if (failures.length > 1) throw new AggregateError(failures, 'Health resource shutdown failed')
    },
  }
}
