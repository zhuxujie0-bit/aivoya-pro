import assert from 'node:assert/strict'
import test from 'node:test'

import { assertPhaseOneScope, phaseOneScopeViolations } from './verify-phase-one-scope.mjs'

test('rejects every change under the Web source tree', () => {
  const changedFiles = [
    'packages/api-client/src/products.ts',
    'apps/web/src/pages/Products.tsx',
    'apps/web/src/components/ProductCard.tsx',
  ]

  assert.deepEqual(phaseOneScopeViolations(changedFiles), [
    'apps/web/src/pages/Products.tsx',
    'apps/web/src/components/ProductCard.tsx',
  ])
  assert.throws(() => assertPhaseOneScope(changedFiles), /apps\/web\/src\/pages\/Products\.tsx/)
})

test('accepts backend, contract, API-client, migration, and plan changes', () => {
  assert.doesNotThrow(() => assertPhaseOneScope([
    'packages/contracts/src/products.ts',
    'packages/api-client/src/products.ts',
    'packages/database/prisma/schema.prisma',
    'apps/api/src/products/products.controller.ts',
    'apps/worker/src/processors/product-parse.processor.ts',
    'docs/superpowers/plans/phase-one.md',
  ]))
})
