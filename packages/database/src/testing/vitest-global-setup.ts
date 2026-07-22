import {
  generateRandomHostPort,
  retryHostPortBinding,
  startPostgres16Fixture,
  type HostPortGenerator,
} from './postgres16-fixture.js'

export interface FixtureAfterRyukOptions<T> {
  readonly environment: NodeJS.ProcessEnv
  readonly generatePort: HostPortGenerator
  readonly startFixture: () => Promise<T>
}

export async function startFixtureWithRyukPortRetry<T>(options: FixtureAfterRyukOptions<T>): Promise<T> {
  if (options.environment.TESTCONTAINERS_RYUK_PORT === undefined) {
    return retryHostPortBinding({
      excludedPorts: [5432],
      generatePort: options.generatePort,
      start: async (hostPort) => {
        options.environment.TESTCONTAINERS_RYUK_PORT = String(hostPort)
        return options.startFixture()
      },
    })
  }
  return options.startFixture()
}

export default async function setup({ provide }: { provide: (key: 'aivoyaPostgres16Fixture', value: unknown) => void }): Promise<() => Promise<void>> {
  const fixture = await startFixtureWithRyukPortRetry({
    environment: process.env,
    generatePort: generateRandomHostPort,
    startFixture: startPostgres16Fixture,
  })
  provide('aivoyaPostgres16Fixture', { port: fixture.port, urls: fixture.urls })
  return async () => {
    await fixture.stop()
  }
}
