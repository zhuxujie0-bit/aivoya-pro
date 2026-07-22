import { describe, expect, it, vi } from 'vitest'
import { HealthService } from './health.service.js'
import {
  createApiHealthRuntime,
  createHealthDependencies,
  type HealthProbeInput,
} from './dependency-probes.js'

function input(overrides: Partial<HealthProbeInput> = {}): HealthProbeInput {
  return {
    expectedMigration: '20260721100000_reliable_jobs_events',
    redisRequired: false,
    queryDatabase: vi.fn(async (sql: string) => (
      sql.includes('_prisma_migrations')
        ? [{ migration_name: '20260721100000_reliable_jobs_events' }]
        : [{ value: 1 }]
    )),
    pingRedis: vi.fn(async () => 'PONG'),
    fetchUrl: vi.fn(async () => ({ ok: true })),
    ...overrides,
  }
}

describe('createHealthDependencies', () => {
  it('passes when PostgreSQL has the expected latest migration', async () => {
    const dependencies = createHealthDependencies(input())

    await expect(Promise.all(dependencies.map(({ check }) => check()))).resolves.toBeDefined()
    expect(dependencies.map(({ name }) => name)).toEqual(['postgresql', 'migration', 'redis'])
  })

  it('fails migration readiness when the latest migration differs', async () => {
    const dependencies = createHealthDependencies(input({
      queryDatabase: vi.fn(async (sql: string) => (
        sql.includes('_prisma_migrations') ? [{ migration_name: 'older' }] : [{ value: 1 }]
      )),
    }))

    await expect(dependencies.find(({ name }) => name === 'migration')?.check())
      .rejects.toThrow('HEALTH_MIGRATION_MISMATCH')
  })

  it('preserves the configured Redis requirement', () => {
    const dependencies = createHealthDependencies(input({ redisRequired: true }))

    expect(dependencies.find(({ name }) => name === 'redis')?.requiredForApi).toBe(true)
  })

  it('omits optional object storage and mail probes without configured URLs', () => {
    expect(createHealthDependencies(input()).map(({ name }) => name))
      .toEqual(['postgresql', 'migration', 'redis'])
  })

  it('reports optional HTTP failures without exposing their URL', async () => {
    const secretUrl = 'http://secret-user:secret-password@storage.internal/health'
    const dependencies = createHealthDependencies(input({
      s3HealthUrl: secretUrl,
      fetchUrl: vi.fn(async (url: string) => {
        throw new Error(`request to ${url} failed`)
      }),
    }))

    const result = await new HealthService(dependencies).ready()

    expect(result.status).toBe('degraded')
    expect(JSON.stringify(result)).not.toContain(secretUrl)
    expect(result.dependencies?.find(({ name }) => name === 'minio')?.status).toBe('unavailable')
  })
})

describe('createApiHealthRuntime', () => {
  it('uses validated config and closes PostgreSQL and a connected Redis client once', async () => {
    const database = {
      $queryRawUnsafe: vi.fn(async () => [{ migration_name: '20260721100000_reliable_jobs_events' }]),
      $disconnect: vi.fn(async () => undefined),
    }
    const redis = {
      status: 'ready',
      ping: vi.fn(async () => 'PONG'),
      quit: vi.fn(async () => 'OK'),
      disconnect: vi.fn(),
    }
    const runtime = createApiHealthRuntime({
      config: {
        readinessRedisRequired: true,
        s3HealthUrl: 'http://minio.internal/minio/health/live',
        mailpitHealthUrl: 'http://mailpit.internal/readyz',
      },
      database,
      redis,
      fetchUrl: vi.fn(async () => ({ ok: true })),
    })

    expect(runtime.dependencies.find(({ name }) => name === 'redis')?.requiredForApi).toBe(true)
    expect(runtime.dependencies.map(({ name }) => name)).toContain('minio')
    expect(runtime.dependencies.map(({ name }) => name)).toContain('mailpit')

    await runtime.close()
    await runtime.close()

    expect(redis.quit).toHaveBeenCalledOnce()
    expect(redis.disconnect).not.toHaveBeenCalled()
    expect(database.$disconnect).toHaveBeenCalledOnce()
  })

  it.each(['wait', 'reconnecting', 'connecting', 'end'])(
    'disconnects a %s Redis client without waiting for a shutdown connection',
    async (status) => {
    const database = {
      $queryRawUnsafe: vi.fn(async () => []),
      $disconnect: vi.fn(async () => undefined),
    }
    const redis = {
      status,
      ping: vi.fn(async () => 'PONG'),
      quit: vi.fn(async () => 'OK'),
      disconnect: vi.fn(),
    }
    const runtime = createApiHealthRuntime({
      config: { readinessRedisRequired: false },
      database,
      redis,
      fetchUrl: vi.fn(async () => ({ ok: true })),
    })

    await runtime.close()

    expect(redis.disconnect).toHaveBeenCalledOnce()
    expect(redis.quit).not.toHaveBeenCalled()
    },
  )

  it('force-disconnects Redis when graceful quit fails', async () => {
    const database = {
      $queryRawUnsafe: vi.fn(async () => []),
      $disconnect: vi.fn(async () => undefined),
    }
    const redis = {
      status: 'ready',
      ping: vi.fn(async () => 'PONG'),
      quit: vi.fn(async () => { throw new Error('quit failed') }),
      disconnect: vi.fn(),
    }
    const runtime = createApiHealthRuntime({
      config: { readinessRedisRequired: false },
      database,
      redis,
      fetchUrl: vi.fn(async () => ({ ok: true })),
    })

    await expect(runtime.close()).resolves.toBeUndefined()

    expect(redis.disconnect).toHaveBeenCalledOnce()
    expect(database.$disconnect).toHaveBeenCalledOnce()
  })
})
