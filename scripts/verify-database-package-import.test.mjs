import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'

test('Node 24 imports the built database package with its CommonJS cron dependency', () => {
  assert.equal(process.versions.node.split('.')[0], '24')
  const root = new URL('..', import.meta.url)
  for (const workspace of ['@aivoya/contracts', '@aivoya/buyer-qualification', '@aivoya/database']) {
    assert.doesNotThrow(() => execFileSync('npm', ['run', 'build', '--workspace', workspace], {
      cwd: root,
      stdio: 'pipe',
    }))
  }
  assert.doesNotThrow(() => execFileSync(process.execPath, [
    '--input-type=module',
    '--eval',
    "await import('./packages/database/dist/index.js')",
  ], { cwd: root, stdio: 'pipe' }))
})
