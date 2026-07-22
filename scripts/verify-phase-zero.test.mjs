import assert from 'node:assert/strict'
import test from 'node:test'
import { PHASE_ZERO_STEPS } from './verify-phase-zero.mjs'

test('runs the complete phase zero quality gates in deterministic order', () => {
  assert.deepEqual(PHASE_ZERO_STEPS.map((step) => step.name), [
    'runtime',
    'web-contract',
    'database-schema',
    'lint',
    'typecheck',
    'unit',
    'integration',
    'build',
  ])
})

test('never deletes persistent Docker volumes', () => {
  const serialized = JSON.stringify(PHASE_ZERO_STEPS)
  assert.doesNotMatch(serialized, /down\s+-v|--volumes|docker\s+volume\s+(?:rm|prune)/i)
})
