import {
  fixtureHostPortExclusions,
  generateRandomHostPort,
  retryHostPortBinding,
  startFixtureWithRyukPortRetry,
  startPostgres16Fixture,
} from '@aivoya/database/testing'
import { GenericContainer, Wait } from 'testcontainers'
import { startConfiguredWorkerRedisFixture } from './integration-fixture-routing.js'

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
    const redis = await startConfiguredWorkerRedisFixture({
      environment: process.env,
      startContainer: async () => {
        const container = await retryHostPortBinding({
          excludedPorts: [...fixtureHostPortExclusions(), 6379],
          generatePort: generateRandomHostPort,
          start: (hostPort) => new GenericContainer('redis:7-alpine')
            .withExposedPorts({ container: 6379, host: hostPort })
            .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
            .withStartupTimeout(60_000)
            .start(),
        })
        return {
          url: `redis://${container.getHost()}:${container.getMappedPort(6379)}`,
          stop: () => container.stop(),
        }
      },
    })
    provide('aivoyaPostgres16Fixture', { port: postgres.port, urls: postgres.urls })
    provide('aivoyaRedisUrl', redis.url)
    return async () => {
      await Promise.all([redis.stop(), postgres.stop()])
    }
  } catch (error) {
    await postgres.stop()
    throw error
  }
}
