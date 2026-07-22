import { config as loadEnv } from 'dotenv'
import { Client } from 'pg'
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'

loadEnv({ quiet: true })

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function assertPositiveFinite(value, name) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number`)
}

function awaitWithin(operation, timeoutMs, timeoutMessage) {
  let timeoutId
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs)
  })

  return Promise.race([Promise.resolve().then(operation), timeout]).finally(() => clearTimeout(timeoutId))
}

function infrastructureError(failures) {
  return new Error(`Infrastructure not ready: ${failures.join(', ')}`)
}

export async function waitUntilHealthy(checks, { timeoutMs = 30_000, intervalMs = 250 } = {}) {
  assertPositiveFinite(timeoutMs, 'timeoutMs')
  assertPositiveFinite(intervalMs, 'intervalMs')

  const deadline = Date.now() + timeoutMs
  let failures = []

  while (true) {
    failures = []
    for (const check of checks) {
      const remainingMs = deadline - Date.now()
      if (remainingMs <= 0) {
        failures.push(check.name)
        throw infrastructureError(failures)
      }
      try {
        await awaitWithin(() => check.run(), remainingMs, `${check.name} timed out`)
      } catch {
        failures.push(check.name)
      }
      if (Date.now() >= deadline) throw infrastructureError(failures)
    }
    if (failures.length === 0) return
    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) throw infrastructureError(failures)
    await delay(Math.min(intervalMs, remainingMs))
  }
}

const POSTGRES_TIMEOUT_MS = 750

export function createPostgresHealthCheck({
  databaseUrl = process.env.DATABASE_URL,
  cleanupTimeoutMs = POSTGRES_TIMEOUT_MS,
  createClient = (options) => new Client(options),
} = {}) {
  return {
    name: 'postgres',
    run: async () => {
      if (!databaseUrl) throw new Error('DATABASE_URL is required for PostgreSQL readiness')

      const client = createClient({
        connectionString: databaseUrl,
        connectionTimeoutMillis: POSTGRES_TIMEOUT_MS,
        query_timeout: POSTGRES_TIMEOUT_MS,
        statement_timeout: POSTGRES_TIMEOUT_MS,
      })
      let primaryError
      try {
        await client.connect()
        const result = await client.query('SHOW server_version_num')
        const versionNumber = Number(result.rows[0]?.server_version_num)
        const major = Math.floor(versionNumber / 10_000)
        if (major !== 16) throw new Error(`PostgreSQL 16 is required, found ${major || 'unknown'}`)
      } catch (error) {
        primaryError = error
        throw error
      } finally {
        try {
          await awaitWithin(() => client.end(), cleanupTimeoutMs, 'PostgreSQL cleanup timed out')
        } catch (cleanupError) {
          if (!primaryError) throw cleanupError
        }
      }
    },
  }
}

function tcp(host, port) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port })
    socket.setTimeout(750)
    socket.once('connect', () => { socket.destroy(); resolve() })
    socket.once('timeout', () => { socket.destroy(); reject(new Error('timeout')) })
    socket.once('error', reject)
  })
}

async function http(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(750) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
}

function endpoint(url, fallback) {
  return new URL(url ?? fallback)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const redisUrl = endpoint(process.env.REDIS_URL, 'redis://127.0.0.1:6379')
  const minioEndpoint = process.env.S3_ENDPOINT ?? 'http://127.0.0.1:9000'
  const mailpitHealthUrl = process.env.MAILPIT_HEALTH_URL ?? 'http://127.0.0.1:8025/livez'

  await waitUntilHealthy([
    createPostgresHealthCheck(),
    { name: 'redis', run: () => tcp(redisUrl.hostname, Number(redisUrl.port || 6379)) },
    { name: 'minio', run: () => http(new URL('/minio/health/ready', minioEndpoint).toString()) },
    { name: 'mailpit', run: () => http(mailpitHealthUrl) },
  ])
  process.stdout.write('Infrastructure ready\n')
}
