import { describe, expect, it } from 'vitest'
import {
  assertLoopbackPostgres16TestUrl,
  fixtureHostPortExclusions,
  retryHostPortBinding,
  retryRyukPortBinding,
} from './postgres16-fixture.js'

describe('assertLoopbackPostgres16TestUrl', () => {
  it('accepts only an explicit loopback aivoya database', () => {
    expect(assertLoopbackPostgres16TestUrl('postgresql://postgres@127.0.0.1:55432/aivoya').port).toBe('55432')
    expect(() => assertLoopbackPostgres16TestUrl('postgresql://postgres@example.com:5432/aivoya'))
      .toThrow('AIVOYA_TEST_POSTGRES16_ADMIN_URL_MUST_BE_LOOPBACK')
    expect(() => assertLoopbackPostgres16TestUrl('postgresql://postgres@127.0.0.1:55432/postgres'))
      .toThrow('AIVOYA_TEST_POSTGRES16_ADMIN_URL_MUST_TARGET_AIVOYA')
  })
})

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

  it('retries the Testcontainers PG host-port timeout', async () => {
    let attempts = 0

    const result = await retryHostPortBinding({
      excludedPorts: [5432],
      generatePort: async () => 55100 + attempts,
      start: async () => {
        attempts += 1
        if (attempts === 1) throw new Error('Timed out after 60000ms while waiting for container ports to be bound to the host')
        return 'started'
      },
    })

    expect(result).toBe('started')
    expect(attempts).toBe(2)
  })

  it.each([
    'Expected Reaper to map exposed port 8080',
    'Failed to bind the PostgreSQL bootstrap socket',
    'background worker failed to bind to the event stream',
  ])('does not retry non-PG host-port errors: %s', async (message) => {
    let attempts = 0

    await expect(retryHostPortBinding({
      excludedPorts: [5432],
      generatePort: async () => 55100,
      start: async () => {
        attempts += 1
        throw new Error(message)
      },
    })).rejects.toThrow(message)

    expect(attempts).toBe(1)
  })

  it('retries the Ryuk port-mapping error outside the PG retry path', async () => {
    let attempts = 0

    const result = await retryRyukPortBinding({
      excludedPorts: [5432],
      generatePort: async () => 55100 + attempts,
      start: async () => {
        attempts += 1
        if (attempts === 1) throw new Error('Expected Reaper to map exposed port 8080')
        return 'started'
      },
    })

    expect(result).toBe('started')
    expect(attempts).toBe(2)
  })

  it.each([
    'Timed out after 60000ms while waiting for container ports to be bound to the host',
    'Bind for 0.0.0.0:55101 failed: port is already allocated',
  ])('does not retry a PG port error in the Ryuk retry path: %s', async (message) => {
    const error = new Error(message)
    let generated = 0
    let started = 0

    await expect(retryRyukPortBinding({
      excludedPorts: [5432],
      generatePort: async () => {
        generated += 1
        return 55100
      },
      start: async () => {
        started += 1
        throw error
      },
    })).rejects.toBe(error)

    expect(generated).toBe(1)
    expect(started).toBe(1)
  })
})

describe('fixtureHostPortExclusions', () => {
  it('excludes PostgreSQL default and the configured Ryuk host port', () => {
    expect(fixtureHostPortExclusions({ TESTCONTAINERS_RYUK_PORT: '55100' })).toEqual([5432, 55100])
  })
})
