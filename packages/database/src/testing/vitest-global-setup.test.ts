import { expect, test } from 'vitest'
import { startFixtureWithRyukPortRetry } from './vitest-global-setup.js'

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
