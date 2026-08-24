import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import test from 'node:test'
import { verifyCompose } from './verify-compose.mjs'

const run = promisify(execFile)

test('Compose declares the four loopback-only dependencies', async () => {
  const { stdout } = await run('docker', ['compose', '--profile', 'memory', '--env-file', '/dev/null', 'config', '--format', 'json'], {
    cwd: new URL('../', import.meta.url),
    env: {
      ...process.env,
      AIVOYA_BOOTSTRAP_PASSWORD: 'test-bootstrap-password',
      AIVOYA_MIGRATOR_PASSWORD: 'test-migrator-password',
      AIVOYA_APP_PASSWORD: 'test-app-password',
      AIVOYA_WORKER_PASSWORD: 'test-worker-password',
      HINDSIGHT_DB_PASSWORD: 'test-hindsight-password',
      HINDSIGHT_API_DATABASE_URL: 'postgresql://hindsight:test-hindsight-password@postgres:5432/hindsight',
    },
  })
  const compose = JSON.parse(stdout)
  assert.deepEqual(verifyCompose(compose), [])
  assert.equal(compose.services.postgres.image, 'pgvector/pgvector:pg16')
  assert.equal(compose.services['hindsight-postgres'], undefined)
  assert.equal(compose.services.hindsight.depends_on.postgres.condition, 'service_healthy')
  assert.equal(compose.volumes['hindsight-postgres-data'], undefined)
  assert.ok(compose.services.postgres.volumes.some((volume) => volume.target === '/docker-entrypoint-initdb.d'))
})

test('Hindsight initialization creates an isolated database and vector extension', async () => {
  const source = await readFile(new URL('../infra/postgres/init/10-create-hindsight.sh', import.meta.url), 'utf8')
  assert.match(source, /HINDSIGHT_DB_PASSWORD:\?/)
  assert.match(source, /CREATE ROLE hindsight/)
  assert.match(source, /CREATE DATABASE hindsight/)
  assert.match(source, /CREATE EXTENSION IF NOT EXISTS vector/)
})
