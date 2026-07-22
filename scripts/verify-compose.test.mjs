import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import test from 'node:test'
import { verifyCompose } from './verify-compose.mjs'

const run = promisify(execFile)

test('Compose declares the four loopback-only dependencies', async () => {
  const { stdout } = await run('docker', ['compose', 'config', '--format', 'json'], {
    cwd: new URL('../', import.meta.url),
  })
  const compose = JSON.parse(stdout)
  assert.deepEqual(verifyCompose(compose), [])
})
