import { GenericContainer, Wait } from 'testcontainers'

export default async function setup({
  provide,
}: {
  provide(key: 'aivoyaRedisUrl', value: unknown): void
}): Promise<() => Promise<void>> {
  const externalRedis = process.env.AIVOYA_TEST_REDIS_URL?.trim()
  if (externalRedis) {
    process.env.AIVOYA_TEST_REDIS_URL = externalRedis
    provide('aivoyaRedisUrl', externalRedis)
    return async () => undefined
  }
  const container = await new GenericContainer('redis:7-alpine')
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
    .withStartupTimeout(60_000)
    .start()
  const redisUrl = `redis://${container.getHost()}:${container.getMappedPort(6379)}`
  process.env.AIVOYA_TEST_REDIS_URL = redisUrl
  provide('aivoyaRedisUrl', redisUrl)
  return async () => { await container.stop() }
}
