import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { verifyCompose } from './verify-compose.mjs'

test('Compose declares the four loopback-only dependencies', async () => {
  const compose = JSON.parse(await readFile(new URL('../.tmp-compose.json', import.meta.url), 'utf8'))
  assert.deepEqual(verifyCompose(compose), [])
})
