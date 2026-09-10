import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { assertSupportedRuntime } from './verify-runtime.mjs'

test('Node 26 is the supported runtime and Node 24 is rejected', () => {
  assert.doesNotThrow(() => assertSupportedRuntime({ nodeVersion: '26.8.1', npmUserAgent: 'npm/11.19.0 node/v26.8.1' }))
  assert.throws(() => assertSupportedRuntime({ nodeVersion: '24.16.0', npmUserAgent: 'npm/11.19.0 node/v24.16.0' }), /Node.js 26/)
})

test('the runtime wrapper accepts the current PATH on Node 26 machines', () => {
  const script = fileURLToPath(new URL('./use-node26', import.meta.url))
  const result = spawnSync('sh', [script, 'node', '--version'], {
    encoding: 'utf8', env: { ...process.env, AIVOYA_NODE26_BIN: '' },
  })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^v26\./)
})

test('package engines and version-manager selection agree on Node 26', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.engines.node, '>=26 <27')
  assert.match(readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim(), /^26(?:\.|$)/)
})

test('historical use-node24 commands forward to Node 26', () => {
  const result = spawnSync('sh', [fileURLToPath(new URL('./use-node24', import.meta.url)), 'node', '--version'], {
    encoding: 'utf8', env: process.env,
  })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^v26\./)
})
