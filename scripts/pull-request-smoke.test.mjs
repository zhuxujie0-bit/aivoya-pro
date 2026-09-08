import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'

const source = readFileSync(new URL('../.github/workflows/pull-request-smoke.yml', import.meta.url), 'utf8')
const workflow = parse(source)
const smoke = workflow.jobs.smoke

test('pull request smoke is read-only and runs only for main pull requests', () => {
  assert.deepEqual(Object.keys(workflow.on), ['pull_request'])
  assert.deepEqual(workflow.on.pull_request, { branches: ['main'] })
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  assert.equal(smoke.permissions, undefined)
  assert.equal(workflow.concurrency.group, 'aivoya-pr-${{ github.event.pull_request.number }}')
  assert.equal(workflow.concurrency['cancel-in-progress'], true)
  assert.equal(smoke['runs-on'], 'ubuntu-latest')
  assert.equal(smoke['timeout-minutes'], 20)
  assert.deepEqual(smoke.env, {
    PUPPETEER_SKIP_DOWNLOAD: '1',
    ELECTRON_SKIP_BINARY_DOWNLOAD: '1',
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
    DATABASE_URL: 'postgresql://ci:ci@127.0.0.1:5432/ci_offline',
    DATABASE_DIRECT_URL: 'postgresql://ci:ci@127.0.0.1:5432/ci_offline',
  })
})

test('pull request smoke checks the exact base before focused verification', () => {
  const actionSteps = smoke.steps.filter((step) => step.uses)
  assert.deepEqual(actionSteps, [
    {
      name: 'Check out pull request',
      uses: 'actions/checkout@v4',
      with: { 'fetch-depth': 0, 'persist-credentials': false },
    },
    {
      name: 'Set up Node.js 26',
      uses: 'actions/setup-node@v4',
      with: { 'node-version-file': '.nvmrc', cache: 'npm' },
    },
  ])

  const commands = smoke.steps.filter((step) => step.run).map((step) => step.run.trim())
  assert.deepEqual(commands, [
    'npm install --global npm@11.17.0',
    'npm ci --include=dev',
    // Derived from the root `workspaces` array, never hardcoded here: a literal list drifts the
    // moment a shared package is added, and the resulting typecheck failure lands on whichever
    // pull request added it rather than on this gate.
    'node scripts/build-shared-workspaces.mjs',
    'npm run db:generate --workspace @aivoya/web',
    [
      'set -euo pipefail',
      'BASE_SHA="${{ github.event.pull_request.base.sha }}"',
      '[[ "$BASE_SHA" =~ ^[0-9a-f]{40}$ ]]',
      'git merge-base --is-ancestor "$BASE_SHA" HEAD',
      'git diff --check "$BASE_SHA...HEAD"',
    ].join('\n'),
    'AIVOYA_NODE26_BIN="$(dirname "$(command -v node)")" scripts/use-node26 node --test scripts/build-shared-workspaces.test.mjs scripts/pull-request-smoke.test.mjs scripts/check-interface-copy.test.mjs',
    'AIVOYA_NODE26_BIN="$(dirname "$(command -v node)")" scripts/use-node26 npm run check:i18n --workspace @aivoya/web',
    'npm run typecheck',
    'npm test --workspace @aivoya/desktop -- src/renderer/features/planner/DirectSearch.test.tsx',
    'npm test --workspace @aivoya/provider-sdk -- src/llm/llm-provider.test.ts',
    'npm run verify:web',
    'npm run build --workspace @aivoya/api',
    'npm run build --workspace @aivoya/worker',
    'npm run verify:phase-one:production',
    'npm run build --workspace @aivoya/web',
  ])
})
