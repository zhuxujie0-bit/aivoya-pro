import { config as loadEnv } from 'dotenv'
import { Client } from 'pg'
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'

loadEnv({ quiet: true })

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function waitUntilHealthy(checks, { timeoutMs = 30_000, intervalMs = 250 } = {}) {
  const deadline = Date.now() + timeoutMs
  let failures = []

  while (Date.now() < deadline) {
    failures = []
    for (const check of checks) {
      try {
        await check.run()
      } catch {
        failures.push(check.name)
      }
    }
    if (failures.length === 0) return
    await delay(intervalMs)
  }

  throw new Error(`Infrastructure not ready: ${failures.join(', ')}`)
}

export function createPostgresHealthCheck({
  databaseUrl = process.env.DATABASE_URL,
  createClient = (connectionString) => new Client({ connectionString }),
} = {}) {
  return {
    name: 'postgres',
    run: async () => {
      if (!databaseUrl) throw new Error('DATABASE_URL is required for PostgreSQL readiness')

      const client = createClient(databaseUrl)
      try {
        await client.connect()
        const result = await client.query('SHOW server_version_num')
        const versionNumber = Number(result.rows[0]?.server_version_num)
        const major = Math.floor(versionNumber / 10_000)
        if (major !== 16) throw new Error(`PostgreSQL 16 is required, found ${major || 'unknown'}`)
      } finally {
        await client.end()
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
