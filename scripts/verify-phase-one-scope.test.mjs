import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  assertPhaseOneScope,
  changedFilesSince,
  phaseOneScopeViolations,
} from './verify-phase-one-scope.mjs'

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

test('detects a deleted Web source file in the Git diff', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'aivoya-phase-one-scope-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const webFile = 'apps/web/src/pages/Deleted.tsx'
  const absoluteWebFile = path.join(root, webFile)

  execFileSync('git', ['init', '-q'], { cwd: root })
  mkdirSync(path.dirname(absoluteWebFile), { recursive: true })
  writeFileSync(absoluteWebFile, 'export const Deleted = () => null\n')
  execFileSync('git', ['add', '.'], { cwd: root })
  execFileSync(
    'git',
    ['-c', 'user.name=Phase One Test', '-c', 'user.email=phase-one@example.test', 'commit', '-qm', 'base'],
    { cwd: root },
  )
  execFileSync('git', ['branch', 'phase-one-base'], { cwd: root })
  rmSync(absoluteWebFile)
  execFileSync('git', ['add', '-A'], { cwd: root })
  execFileSync(
    'git',
    ['-c', 'user.name=Phase One Test', '-c', 'user.email=phase-one@example.test', 'commit', '-qm', 'delete web source'],
    { cwd: root },
  )

  const changedFiles = changedFilesSince('phase-one-base', root)
  assert.deepEqual(changedFiles, [webFile])
  assert.throws(() => assertPhaseOneScope(changedFiles), /apps\/web\/src\/pages\/Deleted\.tsx/)
})
