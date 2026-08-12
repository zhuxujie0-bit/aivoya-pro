import { expect, test } from 'vitest'
import { fixtureHostPortExclusions } from './postgres16-fixture.js'
import {
  startConfiguredPostgres16Fixture,
  startFixtureWithRyukPortRetry,
} from './vitest-global-setup.js'

test('uses an explicitly configured loopback PostgreSQL 16 fixture without starting Testcontainers', async () => {
  const calls: string[] = []
  const external = { port: 55432, urls: { admin: '', migrator: '', app: '', worker: '' } }

  const result = await startConfiguredPostgres16Fixture({
    environment: { AIVOYA_TEST_POSTGRES16_ADMIN_URL: 'postgresql://postgres@127.0.0.1:55432/aivoya' },
    startExternal: async (databaseUrl) => {
      calls.push(`external:${databaseUrl}`)
      return external
    },
    startContainer: async () => {
      calls.push('container')
      throw new Error('container path must not run')
    },
  })

  expect(result).toBe(external)
  expect(calls).toEqual(['external:postgresql://postgres@127.0.0.1:55432/aivoya'])
})

test('the shared fixture startup honors an external PostgreSQL URL before Ryuk or Testcontainers', async () => {
  const calls: string[] = []
  const external = { port: 55432 }

  const result = await startFixtureWithRyukPortRetry({
    environment: { AIVOYA_TEST_POSTGRES16_ADMIN_URL: 'postgresql://postgres@127.0.0.1:55432/aivoya' },
    generatePort: async () => {
      calls.push('generate-port')
      return 55101
    },
    startExternal: async (databaseUrl) => {
      calls.push(`external:${databaseUrl}`)
      return external
    },
    startFixture: async () => {
      calls.push('container')
      throw new Error('container path must not run')
    },
  })

  expect(result).toBe(external)
  expect(calls).toEqual(['external:postgresql://postgres@127.0.0.1:55432/aivoya'])
})

test('retries a newly configured Ryuk port before starting the fixture', async () => {
  const environment: NodeJS.ProcessEnv = {}
  const generatedPorts: number[] = []
  const fixturePorts: string[] = []
  let fixturesStarted = 0

  await startFixtureWithRyukPortRetry({
    environment,
    generatePort: async (excludedPorts) => {
      generatedPorts.push(...excludedPorts)
      return generatedPorts.length === 1 ? 55101 : 55102
    },
    startFixture: async () => {
      fixturePorts.push(environment.TESTCONTAINERS_RYUK_PORT ?? '')
      fixturesStarted += 1
      if (fixturesStarted === 1) throw new Error('Expected Reaper to map exposed port 8080')
      return undefined
    },
  })

  expect(generatedPorts).toEqual([5432, 5432])
  expect(fixturePorts).toEqual(['55101', '55102'])
  expect(environment.TESTCONTAINERS_RYUK_PORT).toBe('55102')
  expect(fixturesStarted).toBe(2)
})

test('rotates a preconfigured Ryuk port after a Ryuk collision and exposes the replacement to PG', async () => {
  const environment: NodeJS.ProcessEnv = { TESTCONTAINERS_RYUK_PORT: '55101' }
  const generatedExclusions: number[][] = []
  const fixturePorts: string[] = []
  const pgExclusions: number[][] = []

  await startFixtureWithRyukPortRetry({
    environment,
    generatePort: async (excludedPorts) => {
      generatedExclusions.push([...excludedPorts])
      return 55102
    },
    startFixture: async () => {
      fixturePorts.push(environment.TESTCONTAINERS_RYUK_PORT ?? '')
      pgExclusions.push(fixtureHostPortExclusions(environment))
      if (fixturePorts.length === 1) throw new Error('Expected Reaper to map exposed port 8080')
      return undefined
    },
  })

  expect(fixturePorts).toEqual(['55101', '55102'])
  expect(generatedExclusions).toEqual([[5432, 55101]])
  expect(pgExclusions).toEqual([[5432, 55101], [5432, 55102]])
})
