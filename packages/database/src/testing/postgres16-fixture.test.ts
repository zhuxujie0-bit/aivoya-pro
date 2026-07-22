import { describe, expect, it } from 'vitest'
import {
  fixtureHostPortExclusions,
  retryHostPortBinding,
} from './postgres16-fixture.js'

describe('retryHostPortBinding', () => {
  it('retries an occupied host port with a newly generated port', async () => {
    const selectedPorts: number[] = []
    const startedPorts: number[] = []
    let generation = 0
    const result = await retryHostPortBinding({
      excludedPorts: [5432, 55100],
      generatePort: async (excludedPorts) => {
        selectedPorts.push(...excludedPorts)
        return [55101, 55102][generation++]!
      },
      start: async (hostPort) => {
        startedPorts.push(hostPort)
        if (hostPort === 55101) throw new Error('Bind for 0.0.0.0:55101 failed: port is already allocated')
        return 'started'
      },
    })

    expect(result).toBe('started')
    expect(startedPorts).toEqual([55101, 55102])
    expect(selectedPorts).toEqual([5432, 55100, 5432, 55100])
  })

  it('does not retry a non-port startup error', async () => {
    const error = new Error('PostgreSQL bootstrap failed')
    let generated = 0
    let started = 0

    await expect(retryHostPortBinding({
      excludedPorts: [5432],
      generatePort: async () => {
        generated += 1
        return 55101
      },
      start: async () => {
        started += 1
        throw error
      },
    })).rejects.toBe(error)

    expect(generated).toBe(1)
    expect(started).toBe(1)
  })

  it.each([
    'Timed out after 60000ms waiting for container ports to be bound to the host',
    'Expected Reaper to map exposed port 8080',
  ])('retries Testcontainers host-port failures: %s', async (message) => {
    let attempts = 0

    const result = await retryHostPortBinding({
      excludedPorts: [5432],
      generatePort: async () => 55100 + attempts,
      start: async () => {
        attempts += 1
        if (attempts === 1) throw new Error(message)
        return 'started'
      },
    })

    expect(result).toBe('started')
    expect(attempts).toBe(2)
  })
})

describe('fixtureHostPortExclusions', () => {
  it('excludes PostgreSQL default and the configured Ryuk host port', () => {
    expect(fixtureHostPortExclusions({ TESTCONTAINERS_RYUK_PORT: '55100' })).toEqual([5432, 55100])
  })
})
