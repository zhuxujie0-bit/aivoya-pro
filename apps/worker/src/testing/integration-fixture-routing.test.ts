import { expect, test, vi } from 'vitest'

import { startConfiguredWorkerRedisFixture } from './integration-fixture-routing.js'

test('uses an explicitly configured Redis URL without starting Testcontainers', async () => {
  const startContainer = vi.fn(async () => ({ url: 'redis://container', stop: async () => undefined }))

  const redis = await startConfiguredWorkerRedisFixture({
    environment: { AIVOYA_TEST_REDIS_URL: ' redis://127.0.0.1:1 ' },
    startContainer,
  })

  expect(redis.url).toBe('redis://127.0.0.1:1')
  expect(startContainer).not.toHaveBeenCalled()
  await expect(redis.stop()).resolves.toBeUndefined()
})

test('preserves Redis Testcontainers startup by default', async () => {
  const container = { url: 'redis://container', stop: async () => undefined }
  const startContainer = vi.fn(async () => container)

  const redis = await startConfiguredWorkerRedisFixture({ environment: {}, startContainer })

  expect(redis).toBe(container)
  expect(startContainer).toHaveBeenCalledOnce()
})
