import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyWebContract } from './verify-web-contract.mjs'

test('migrated Web preserves Aivoya runtime invariants', async () => {
  const errors = await verifyWebContract(process.cwd())
  assert.deepEqual(errors, [])
})
