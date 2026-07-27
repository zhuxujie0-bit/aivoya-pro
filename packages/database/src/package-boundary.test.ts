import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'

test('keeps Testcontainers fixtures out of the runtime root and publishes an explicit testing subpath', async () => {
  const runtime = await import('./index.js')
  const testing = await import('./testing/index.js')
  const packageJson = JSON.parse(await readFile(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')) as {
    exports: Record<string, unknown>
  }

  assert.equal('getPostgres16Fixture' in runtime, false)
  assert.equal('getPostgres16Fixture' in testing, true)
  assert.deepEqual(packageJson.exports['./testing'], {
    types: './dist/testing/index.d.ts',
    default: './dist/testing/index.js',
  })
})
