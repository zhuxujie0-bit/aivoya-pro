import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Redis } from 'ioredis'
import { inject } from 'vitest'
import { AuthLoginAbuseService } from './auth-login-abuse.service.js'

const redisUrl = () => process.env.AIVOYA_TEST_REDIS_URL?.trim() ?? inject('aivoyaRedisUrl')
const namespace = `aivoya:test:auth-login:v1:integration:${randomUUID()}`
const secret = 'x'.repeat(48)

function makeConfig(overrides: Record<string, unknown> = {}) {
  return {
    appEnv: 'test',
    redisUrl: redisUrl(),
    authLoginAbuse: {
      keyPrefix: namespace,
      hmacSecret: secret,
      globalMaxAttempts: 600, globalWindowSeconds: 300,
      ipShortMaxAttempts: 20, ipShortWindowSeconds: 60,
      ipLongMaxAttempts: 100, ipLongWindowSeconds: 900,
      identityMaxFailures: 8, identityWindowSeconds: 900,
      identityChallengeFailures: 2,
      ipChallengeFailures: 5, ipFailureWindowSeconds: 900,
      localArgon2MaxActive: 2, localArgon2MaxWaiting: 8, localArgon2MaxWaitMs: 1_000,
      globalArgon2MaxActive: 4, globalArgon2LeaseSeconds: 30,
      ...overrides,
    },
  } as never
}

describe('AuthLoginAbuseService Redis 7 integration', () => {
  let redis: Redis

  beforeAll(async () => {
    redis = new Redis(redisUrl(), { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 })
    await redis.connect()
    await redis.ping()
  })

  afterAll(async () => {
    const keys: string[] = []
    for await (const key of redis.scanStream({ match: `${namespace}:*`, count: 100 })) keys.push(...(key as string[]))
    if (keys.length) await redis.unlink(...keys)
    await redis.quit()
  })

  it('checks global cap before creating subject keys and gives all keys positive TTLs', async () => {
    const service = new AuthLoginAbuseService(makeConfig({ globalMaxAttempts: 2 }), new Redis(redisUrl(), { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 }))
    await service.preflight({ normalizedEmail: 'person@example.com', ipAddress: '203.0.113.7' })
    await service.preflight({ normalizedEmail: 'other@example.com', ipAddress: '203.0.113.8' })
    await expect(service.preflight({ normalizedEmail: 'third@example.com', ipAddress: '203.0.113.9' })).rejects.toMatchObject({ status: 429 })
    const keys = await redis.keys(`${namespace}:*`)
    expect(keys).toContain(`${namespace}:global`)
    expect(keys.filter((key) => key !== `${namespace}:global`)).toHaveLength(4)
    for (const key of keys) expect(await redis.ttl(key)).toBeGreaterThan(0)
    expect(keys.join(' ')).not.toContain('person@example.com')
    await service.onModuleDestroy()
  })

  it('limits identity failures across IPs without a tenant dimension', async () => {
    const service = new AuthLoginAbuseService(makeConfig(), new Redis(redisUrl(), { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 }))
    for (let i = 0; i < 8; i += 1) await service.recordInvalidCredential({ normalizedEmail: 'person@example.com', ipAddress: undefined })
    await expect(service.preflight({ normalizedEmail: 'person@example.com', ipAddress: '198.51.100.20' })).rejects.toMatchObject({ status: 429 })
    await service.onModuleDestroy()
  })

  it('requires human verification before the third failed credential attempt and clears it after success', async () => {
    const service = new AuthLoginAbuseService(makeConfig(), new Redis(redisUrl(), { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 }))
    const attempt = { normalizedEmail: 'adaptive@example.com', ipAddress: '198.51.100.21' }
    await expect(service.requiresHumanVerification(attempt)).resolves.toBe(false)
    await service.recordInvalidCredential(attempt)
    await expect(service.requiresHumanVerification(attempt)).resolves.toBe(false)
    await service.recordInvalidCredential(attempt)
    await expect(service.requiresHumanVerification(attempt)).resolves.toBe(true)
    await service.clearIdentityFailures(attempt.normalizedEmail)
    await expect(service.requiresHumanVerification(attempt)).resolves.toBe(false)
    await service.onModuleDestroy()
  })

  it('does not ask for human verification because of successful logins from a shared IP', async () => {
    // 回归：风险判定曾经读 preflight 的尝试计数器，而那个计数器对每一次登录（包括全部成功的）
    // 都递增。共用出口 IP 的团队因此互相拖累，本地反复测登录也会在一分钟内自己把自己锁进验证。
    const service = new AuthLoginAbuseService(makeConfig(), new Redis(redisUrl(), { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 }))
    const sharedIp = '198.51.100.30'
    // 15 次：低于硬限流上限（ipShortMaxAttempts 20，越线会直接 429），但高于旧的验证触发线
    // （取硬限流的一半，即 10）。旧实现到这里必然要求验证，新实现不会——差别只在这段区间里看得见。
    for (let i = 0; i < 15; i += 1) {
      await service.preflight({ normalizedEmail: `colleague-${i}@example.com`, ipAddress: sharedIp })
    }
    await expect(
      service.requiresHumanVerification({ normalizedEmail: 'newcomer@example.com', ipAddress: sharedIp }),
    ).resolves.toBe(false)
    await service.onModuleDestroy()
  })

  it('asks for human verification once one IP accumulates enough real failures', async () => {
    const service = new AuthLoginAbuseService(makeConfig(), new Redis(redisUrl(), { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 }))
    const attackerIp = '198.51.100.31'
    // 失败分散在不同账号上——单个账号的失败计数都没越线，越线的是这个 IP。
    for (let i = 0; i < 5; i += 1) {
      await service.recordInvalidCredential({ normalizedEmail: `victim-${i}@example.com`, ipAddress: attackerIp })
    }
    await expect(
      service.requiresHumanVerification({ normalizedEmail: 'victim-9@example.com', ipAddress: attackerIp }),
    ).resolves.toBe(true)
    await service.onModuleDestroy()
  })

  it('never over-admits the four-slot global Argon2 lease under concurrency', async () => {
    const services = Array.from({ length: 10 }, () => new AuthLoginAbuseService(makeConfig(), new Redis(redisUrl(), { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 })))
    const results = await Promise.allSettled(services.map((service) => service.acquireArgon2()))
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(4)
    await Promise.all(results.map(async (result) => {
      if (result.status === 'fulfilled') await result.value()
    }))
    await Promise.all(services.map((service) => service.onModuleDestroy()))
  })

  it('removes stale global leases and shuts down without waiting for reconnect', async () => {
    const leaseKey = `${namespace}:argon2`
    await redis.zadd(leaseKey, Date.now() - 31_000, 'stale-nonce')
    await redis.expire(leaseKey, 60)
    const service = new AuthLoginAbuseService(makeConfig(), new Redis(redisUrl(), { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 }))
    const release = await service.acquireArgon2()
    await release()
    expect(await redis.zscore(leaseKey, 'stale-nonce')).toBeNull()
    service.onModuleDestroy()
  })
})
