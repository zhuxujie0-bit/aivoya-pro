import {
  generateRandomHostPort,
  retryRyukPortBinding,
  startPostgres16Fixture,
  type HostPortGenerator,
} from './postgres16-fixture.js'

export interface FixtureAfterRyukOptions<T> {
  readonly environment: NodeJS.ProcessEnv
  readonly generatePort: HostPortGenerator
  readonly startFixture: () => Promise<T>
}

export async function startFixtureWithRyukPortRetry<T>(options: FixtureAfterRyukOptions<T>): Promise<T> {
  const configuredRyukPort = hostPortFrom(options.environment.TESTCONTAINERS_RYUK_PORT)
  let useConfiguredRyukPort = configuredRyukPort !== undefined
  return retryRyukPortBinding({
    excludedPorts: configuredRyukPort === undefined ? [5432] : [5432, configuredRyukPort],
    generatePort: async (excludedPorts) => {
      if (useConfiguredRyukPort) {
        useConfiguredRyukPort = false
        return configuredRyukPort!
      }
      return options.generatePort(excludedPorts)
    },
    start: async (hostPort) => {
      options.environment.TESTCONTAINERS_RYUK_PORT = String(hostPort)
      return options.startFixture()
    },
  })
}

function hostPortFrom(value: string | undefined): number | undefined {
  const port = Number(value)
  return Number.isSafeInteger(port) && port > 0 ? port : undefined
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
