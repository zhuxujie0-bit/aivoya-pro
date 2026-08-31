import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { sharedWorkspaces } from './build-shared-workspaces.mjs'

test('keeps only shared packages, in the order the root declares them', () => {
  assert.deepEqual(
    sharedWorkspaces({
      workspaces: ['packages/a', 'apps/web', 'packages/b', 'apps/api', 'packages/c'],
    }),
    ['packages/a', 'packages/b', 'packages/c'],
  )
})

test('rejects a root that declares no workspaces rather than building nothing', () => {
  assert.throws(() => sharedWorkspaces({}), /workspaces/)
  assert.throws(() => sharedWorkspaces({ workspaces: [] }), /workspaces/)
  assert.throws(() => sharedWorkspaces({ workspaces: ['apps/web'] }), /packages\//)
})

test('derives every shared package of this repository, including build-less ones', () => {
  const root = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const derived = sharedWorkspaces(root)

  // The hardcoded list this replaces silently omitted `packages/agent-contracts`, which has no
  // build script. Deriving from the root declaration is what keeps the gate honest as packages
  // are added -- `apps/worker` on PR #83 imports a package that did not exist when the list was
  // written, and a stale list fails typecheck in a way that looks like the PR's fault.
  assert.ok(derived.includes('packages/agent-contracts'))
  assert.ok(derived.includes('packages/contracts'))
  assert.ok(derived.includes('packages/provider-sdk'))
  assert.equal(derived.some((ws) => ws.startsWith('apps/')), false)
  assert.deepEqual(derived, root.workspaces.filter((ws) => ws.startsWith('packages/')))
})
