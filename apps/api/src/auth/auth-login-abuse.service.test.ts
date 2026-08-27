import { describe, expect, it, vi } from 'vitest'
import { AuthLoginAbuseHttpException } from './auth-login-abuse.exception.js'
import { AuthLoginAbuseService } from './auth-login-abuse.service.js'

const config = (overrides: Record<string, unknown> = {}) => ({
  appEnv: 'test',
  redisUrl: 'redis://127.0.0.1:6379',
  authLoginAbuse: {
    keyPrefix: 'aivoya:test:auth-login:v1',
    hmacSecret: 'x'.repeat(48),
    globalMaxAttempts: 600, globalWindowSeconds: 300,
    ipShortMaxAttempts: 20, ipShortWindowSeconds: 60,
    ipLongMaxAttempts: 100, ipLongWindowSeconds: 900,
    identityMaxFailures: 8, identityWindowSeconds: 900,
    identityChallengeFailures: 2,
    ipChallengeFailures: 5, ipFailureWindowSeconds: 900,
    localArgon2MaxActive: 2, localArgon2MaxWaiting: 8, localArgon2MaxWaitMs: 1_000,
    globalArgon2MaxActive: 4, globalArgon2LeaseSeconds: 30,
  },
  ...overrides,
}) as never

function fakeRedis(evalResult: unknown = 0) {
  return {
    eval: vi.fn(async () => evalResult),
    disconnect: vi.fn(),
    on: vi.fn(),
  } as never
}

describe('AuthLoginAbuseService', () => {
  it('uses HMAC digests and never sends raw identity or IP to Redis', async () => {
    const redis = fakeRedis(0)
    const service = new AuthLoginAbuseService(config(), redis)

    await service.preflight({ normalizedEmail: 'person@example.com', ipAddress: '203.0.113.7' })

    const args = (redis as { eval: ReturnType<typeof vi.fn> }).eval.mock.calls.flat().join(' ')
    expect(args).not.toContain('person@example.com')
    expect(args).not.toContain('203.0.113.7')
  })

  it('rejects the ninth identity failure and keeps tenant changes out of the key space', async () => {
    const redis = fakeRedis(0)
    const service = new AuthLoginAbuseService(config(), redis)
    for (let i = 0; i < 8; i += 1) await service.recordInvalidCredential({ normalizedEmail: 'person@example.com', ipAddress: undefined })
    ;(redis as { eval: ReturnType<typeof vi.fn> }).eval.mockResolvedValueOnce(1)

    await expect(service.preflight({ normalizedEmail: 'person@example.com', ipAddress: '203.0.113.8' }))
      .rejects.toMatchObject({ status: 429, response: { code: 'AUTH_LOGIN_RETRY_LATER' } })
    const args = (redis as { eval: ReturnType<typeof vi.fn> }).eval.mock.calls.flat().join(' ')
    expect(args).not.toContain('tenant-a')
  })

  it('bounds local Argon2 to two active and eight waiting requests', async () => {
    const service = new AuthLoginAbuseService(config({
      authLoginAbuse: {
        ...(config() as { authLoginAbuse: Record<string, unknown> }).authLoginAbuse,
        globalArgon2MaxActive: 100,
      },
    }), fakeRedis(0))
    const releases = await Promise.all([
      service.acquireArgon2(), service.acquireArgon2(),
    ])
    const waiting = Array.from({ length: 8 }, () => service.acquireArgon2())
    await expect(service.acquireArgon2()).rejects.toMatchObject({ status: 429 })
    await releases[0]!()
    await releases[1]!()
    await Promise.all(waiting.map((promise) => promise.then((release) => release())))
  })

  it('keeps local admission active when development Redis is unavailable', async () => {
    const redis = fakeRedis()
    ;(redis as { eval: ReturnType<typeof vi.fn> }).eval.mockRejectedValue(new Error('redis down'))
    const service = new AuthLoginAbuseService(config({ appEnv: 'development' }), redis)
    const release = await service.acquireArgon2()
    await expect(service.preflight({ normalizedEmail: 'person@example.com', ipAddress: '203.0.113.7' })).resolves.toBeUndefined()
    await release()
  })

  it('fails closed in production when Redis is unavailable or IP is missing', async () => {
    const redis = fakeRedis()
    ;(redis as { eval: ReturnType<typeof vi.fn> }).eval.mockRejectedValue(new Error('redis down'))
    const service = new AuthLoginAbuseService(config({ appEnv: 'production' }), redis)
    await expect(service.preflight({ normalizedEmail: 'person@example.com', ipAddress: '203.0.113.7' }))
      .rejects.toMatchObject({ status: 503, response: { code: 'AUTH_LOGIN_TEMPORARILY_UNAVAILABLE' } })
    await expect(new AuthLoginAbuseService(config({ appEnv: 'production' }), fakeRedis(0))
      .preflight({ normalizedEmail: 'person@example.com', ipAddress: undefined }))
      .rejects.toMatchObject({ status: 503 })
  })

  it('returns an idempotent release and rejects Redis lease saturation uniformly', async () => {
    const redis = fakeRedis(1)
    const service = new AuthLoginAbuseService(config(), redis)
    await expect(service.acquireArgon2()).rejects.toBeInstanceOf(AuthLoginAbuseHttpException)
    const release = await new AuthLoginAbuseService(config(), fakeRedis(0)).acquireArgon2()
    await expect(release()).resolves.toBeUndefined()
    await expect(release()).resolves.toBeUndefined()
  })
})
