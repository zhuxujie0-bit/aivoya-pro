import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'

const source = readFileSync(new URL('../.github/workflows/deploy-production.yml', import.meta.url), 'utf8')
const workflow = parse(source)
const deploy = workflow.jobs.deploy

test('production workflow deploys main through the protected VPS environment', () => {
  assert.deepEqual(workflow.on.push.branches, ['main'])
  assert.deepEqual(workflow.on.workflow_dispatch, null)
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  assert.equal(workflow.concurrency.group, 'aivoya-production')
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  assert.equal(deploy.environment, 'VPS_HOST')
  assert.equal(deploy.env.PUPPETEER_SKIP_DOWNLOAD, '1')
  assert.equal(deploy.env.ELECTRON_SKIP_BINARY_DOWNLOAD, '1')
  assert.equal(deploy.env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD, '1')
})

test('validation completes before the exact commit is uploaded and deployed', () => {
  const commands = deploy.steps.filter((step) => step.run).map((step) => step.run).join('\n')
  const validationCommands = deploy.steps
    .filter((step) => step.run && step.name !== 'Deploy exact commit')
    .map((step) => step.run.trim())
  assert.deepEqual(validationCommands, [
    'npm install --global npm@11.17.0',
    'npm ci --include=dev',
    'npm run verify:runtime',
    'npm run verify:web',
    'npm run verify:memory-boundary',
    'npm run build --workspace @aivoya/contracts',
    'npm run build --workspace @aivoya/agent-portable-runtime',
    'npm run build --workspace @aivoya/outreach-execution-core',
    'npm run build --workspace @aivoya/buyer-qualification',
    'npm run db:validate',
    'npm run build',
    'npm run verify:phase-one:production',
    'npm --prefix website ci --include=dev',
    'npm --prefix website run build',
  ])
  const required = [
    'npm --prefix website run build',
    'tar --create --gzip',
    'scp',
    'deploy-prebuilt.sh',
  ]

  let previous = -1
  for (const marker of required) {
    const index = commands.indexOf(marker)
    assert.ok(index > previous, `${marker} must appear in deployment order`)
    previous = index
  }

  const checkout = deploy.steps.find((step) => step.uses === 'actions/checkout@v4')
  assert.equal(checkout.with['persist-credentials'], false)

  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  assert.deepEqual(deployment.env, {
    VPS_HOST: '${{ secrets.VPS_HOST }}',
    VPS_USER: '${{ secrets.VPS_USER }}',
    VPS_SSH_KEY: '${{ secrets.VPS_SSH_KEY }}',
  })
  assert.doesNotMatch(deployment.run, /git archive|deploy-production\.sh/u)
  assert.doesNotMatch(commands, /set -x/u)
})

test('the desktop client never reaches the production server', () => {
  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  assert.match(deployment.run, /--exclude='\.\/apps\/desktop'/u)

  // The desktop app is distributed as signed mac/windows installers by
  // desktop-release.yml. It must stay out of the root build fanout so an
  // Electron build failure can never block a backend deployment.
  const desktop = JSON.parse(
    readFileSync(new URL('../apps/desktop/package.json', import.meta.url), 'utf8'),
  )
  assert.equal(desktop.scripts.build, undefined)
  assert.equal(typeof desktop.scripts['build:app'], 'string')
})
