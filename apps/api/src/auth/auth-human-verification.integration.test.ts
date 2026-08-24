import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest'
import { AuthHumanVerificationService } from './auth-human-verification.service.js'

const redisUrl = () => process.env.AIVOYA_TEST_REDIS_URL?.trim() ?? inject('aivoyaRedisUrl')
const namespace = `aivoya:test:auth-human:v1:${randomUUID()}`
const config = {
  appEnv: 'test',
  authLoginAbuse: { keyPrefix: namespace, hmacSecret: 'x'.repeat(48) },
} as never

describe('AuthHumanVerificationService Redis 7 integration', () => {
  let redis: Redis
  let service: AuthHumanVerificationService

  beforeAll(async () => {
    redis = new Redis(redisUrl(), { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 })
    await redis.connect()
    service = new AuthHumanVerificationService(config, redis)
  })

  afterAll(async () => {
    const keys = await redis.keys(`${namespace}:human:*`)
    if (keys.length) await redis.unlink(...keys)
    await redis.quit()
  })

  it('binds a one-time challenge and proof to the normalized account and IP', async () => {
    const input = { normalizedEmail: 'person@example.com', ipAddress: '203.0.113.7' }
    const challengeId = await service.issueChallenge(input)
    await expect(service.completeChallenge({ ...input, challengeId }))
      .resolves.toEqual({ proof: expect.any(String) })
    await expect(service.completeChallenge({ ...input, challengeId }))
      .rejects.toMatchObject({ response: { code: 'AUTH_HUMAN_VERIFICATION_INVALID' } })

    const secondChallengeId = await service.issueChallenge(input)
    const { proof } = await service.completeChallenge({ ...input, challengeId: secondChallengeId })
    await expect(service.consumeProof({ ...input, proof })).resolves.toBeUndefined()
    await expect(service.consumeProof({ ...input, proof }))
      .rejects.toMatchObject({ response: { code: 'AUTH_HUMAN_VERIFICATION_REQUIRED' } })
  })

  it('trusts only the same account in the same browser token for thirty days', async () => {
    const trustedDeviceToken = await service.issueTrustedDevice('person@example.com')
    await expect(service.isTrustedDevice(trustedDeviceToken, 'person@example.com')).resolves.toBe(true)
    await expect(service.isTrustedDevice(trustedDeviceToken, 'other@example.com')).resolves.toBe(false)
    const keys = await redis.keys(`${namespace}:human:trusted:*`)
    expect(keys).toHaveLength(1)
    expect(await redis.ttl(keys[0]!)).toBeGreaterThan(29 * 24 * 60 * 60)
  })
})
