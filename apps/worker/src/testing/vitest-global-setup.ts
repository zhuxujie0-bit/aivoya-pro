import {
  fixtureHostPortExclusions,
  generateRandomHostPort,
  retryHostPortBinding,
  startFixtureWithRyukPortRetry,
  startPostgres16Fixture,
} from '@aivoya/database/testing'
import { GenericContainer, Wait } from 'testcontainers'

export default async function setup({
  provide,
}: {
  provide(key: 'aivoyaPostgres16Fixture' | 'aivoyaRedisUrl', value: unknown): void
}): Promise<() => Promise<void>> {
  const postgres = await startFixtureWithRyukPortRetry({
    environment: process.env,
    generatePort: generateRandomHostPort,
    startFixture: startPostgres16Fixture,
  })
  try {
    const redis = await retryHostPortBinding({
      excludedPorts: [...fixtureHostPortExclusions(), 6379],
      generatePort: generateRandomHostPort,
      start: (hostPort) => new GenericContainer('redis:7-alpine')
        .withExposedPorts({ container: 6379, host: hostPort })
        .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
        .withStartupTimeout(60_000)
        .start(),
    })
    provide('aivoyaPostgres16Fixture', { port: postgres.port, urls: postgres.urls })
    provide('aivoyaRedisUrl', `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`)
    return async () => {
      await Promise.all([redis.stop(), postgres.stop()])
    }
  } catch (error) {
    await postgres.stop()
    throw error
  }
}
