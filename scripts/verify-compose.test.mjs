import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import test from 'node:test'
import { verifyCompose } from './verify-compose.mjs'

const run = promisify(execFile)

test('Compose declares the four loopback-only dependencies', async () => {
  const { stdout } = await run('docker', ['compose', '--env-file', '/dev/null', 'config', '--format', 'json'], {
    cwd: new URL('../', import.meta.url),
    env: {
      ...process.env,
      AIVOYA_BOOTSTRAP_PASSWORD: 'test-bootstrap-password',
      AIVOYA_MIGRATOR_PASSWORD: 'test-migrator-password',
      AIVOYA_APP_PASSWORD: 'test-app-password',
      AIVOYA_WORKER_PASSWORD: 'test-worker-password',
    },
  })
  const compose = JSON.parse(stdout)
  assert.deepEqual(verifyCompose(compose), [])
})
