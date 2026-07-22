import assert from 'node:assert/strict'
import test from 'node:test'
import { assertSupportedRuntime, parseMajor } from './verify-runtime.mjs'

test('parseMajor reads a semantic-version major', () => {
  assert.equal(parseMajor('24.4.1'), 24)
})

test('Node 24 and npm 11 are accepted', () => {
  assert.doesNotThrow(() =>
    assertSupportedRuntime({
      nodeVersion: '24.4.1',
      npmUserAgent: 'npm/11.5.2 node/v24.4.1 darwin arm64',
    }),
  )
})

test('Node 23, Node 25, and npm 10 are rejected', () => {
  assert.throws(
    () => assertSupportedRuntime({ nodeVersion: '23.11.0', npmUserAgent: 'npm/11.5.2 node/v23.11.0' }),
    /Node.js 24/,
  )
  assert.throws(
    () => assertSupportedRuntime({ nodeVersion: '25.0.0', npmUserAgent: 'npm/11.5.2 node/v25.0.0' }),
    /Node.js 24/,
  )
  assert.throws(
    () => assertSupportedRuntime({ nodeVersion: '24.4.1', npmUserAgent: 'npm/10.9.0 node/v24.4.1' }),
    /npm 11/,
  )
})
