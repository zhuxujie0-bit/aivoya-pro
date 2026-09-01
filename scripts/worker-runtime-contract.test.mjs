import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { evaluateWorkerRuntimeDiagnosis, REQUIRED_RUNTIME_CHECKS } from './worker-runtime-health.mjs'

const launcher = fileURLToPath(new URL('./aivoya-worker-launcher.sh', import.meta.url))
const dropIn = fileURLToPath(new URL('./systemd/aivoya-worker.service.d/10-runtime-contract.conf', import.meta.url))

function launcherTestEnvironment(shared, release) {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    AIVOYA_WORKER_TEST_MODE: '1',
    AIVOYA_WORKER_SHARED_ENV_FILE: shared,
    AIVOYA_WORKER_CURRENT_RELEASE: release,
  }
}

function productionLauncherBranch(source) {
  const lines = source.split('\n')
  const elseIndex = lines.findIndex((line) => line === 'else')
  const fiIndex = lines.findIndex((line, index) => index > elseIndex && line === 'fi')
  assert.ok(elseIndex > 0 && fiIndex > elseIndex, 'launcher must have a test-mode if/else block')
  return lines.slice(elseIndex + 1, fiIndex).join('\n')
}

function readyDiagnosis() {
  return {
    serviceActive: true,
    databaseRoleIsWorker: true,
    workerPasswordConfigured: true,
    databaseTargetMatchesShared: true,
    redisTargetMatchesShared: true,
    bullmqPrefixMatchesShared: true,
    processCwdMatchesCurrentRelease: true,
    processReleaseMatchesCurrentRelease: true,
    commandTargetsCanonicalWorker: true,
    contentAssetRequireProvider: true,
    openAiKeyConfigured: true,
    llmBaseUrlConfigured: true,
    llmKeyConfigured: true,
    llmModelIsLuna: true,
    roles: { processors: true, outbox: true, reconciler: true },
  }
}

test('runtime readiness fails closed when any release, target, or provider check drifts', () => {
  const diagnosis = readyDiagnosis()
  assert.equal(evaluateWorkerRuntimeDiagnosis(diagnosis).ready, true)
  const drifted = { ...diagnosis, redisTargetMatchesShared: false }
  assert.deepEqual(evaluateWorkerRuntimeDiagnosis(drifted), {
    ready: false,
    failedChecks: ['redisTargetMatchesShared'],
  })
  const missingRole = { ...diagnosis, roles: { ...diagnosis.roles, outbox: false } }
  assert.deepEqual(evaluateWorkerRuntimeDiagnosis(missingRole), {
    ready: false,
    failedChecks: ['roles.outbox'],
  })
  assert.deepEqual(REQUIRED_RUNTIME_CHECKS.slice(0, 3), [
    'serviceActive',
    'databaseRoleIsWorker',
    'databaseTargetMatchesShared',
  ])
})

test('launcher derives a worker-role DATABASE_URL without putting credentials in argv', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-launcher-'))
  const shared = join(directory, 'shared.env')
  const release = join(directory, 'release')
  mkdirSync(join(release, 'apps', 'worker', 'dist'), { recursive: true })
  writeFileSync(shared, [
    'DATABASE_URL=postgresql://aivoya_app:app-secret@db.example.invalid:5432/aivoya?sslmode=require',
    'AIVOYA_WORKER_PASSWORD=worker/secret',
    'REDIS_URL=redis://:redis-secret@redis.example.invalid:6379/0',
    'BULLMQ_PREFIX=aivoya:production',
    'CONTENT_ASSET_REQUIRE_PROVIDER=false',
  ].join('\n') + '\n')
  writeFileSync(join(release, 'apps', 'worker', 'dist', 'main.js'), [
    'const expected = {',
    '  database: process.env.DATABASE_URL,',
    '  cwd: process.cwd(),',
    '  argv: process.argv.slice(1),',
    '  providerRequired: process.env.CONTENT_ASSET_REQUIRE_PROVIDER,',
    '}',
    'process.stdout.write(JSON.stringify(expected))',
  ].join('\n'))

  const result = spawnSync('bash', [launcher], {
    encoding: 'utf8',
    env: launcherTestEnvironment(shared, release),
  })
  assert.equal(result.status, 0, result.stderr)
  const output = JSON.parse(result.stdout)
  assert.equal(output.database, 'postgresql://aivoya_worker:worker%2Fsecret@db.example.invalid:5432/aivoya?sslmode=require')
  assert.equal(output.cwd, realpathSync(release))
  assert.deepEqual(output.argv, [join(release, 'apps', 'worker', 'dist', 'main.js')])
  assert.equal(output.providerRequired, 'true')
  assert.doesNotMatch(result.stderr, /worker\/secret|app-secret|redis-secret/u)
})

test('worker drop-in pins identity, restart policy, and bounded restart delay', () => {
  const source = readFileSync(dropIn, 'utf8')
  assert.match(source, /^User=aivoya$/mu)
  assert.match(source, /^Group=aivoya$/mu)
  assert.match(source, /^Restart=on-failure$/mu)
  assert.match(source, /^RestartSec=5s$/mu)
})

test('production launcher does not source the root-owned shared dotenv file', () => {
  const source = readFileSync(launcher, 'utf8')
  const productionBranch = productionLauncherBranch(source)
  assert.doesNotMatch(productionBranch, /source "\$SHARED_ENV_FILE"/u)
})

test('production launcher branch extraction catches an injected source in a fixture', () => {
  const source = readFileSync(launcher, 'utf8')
  const fixture = source.replace('\nelse\n', '\nelse\nsource "$SHARED_ENV_FILE"\n')
  const oldStyleBranch = fixture.split('else', 1)[1] ?? ''
  assert.doesNotMatch(oldStyleBranch, /source "\$SHARED_ENV_FILE"/u)
  assert.throws(
    () => assert.doesNotMatch(productionLauncherBranch(fixture), /source "\$SHARED_ENV_FILE"/u),
    assert.AssertionError,
  )
})

test('launcher rejects a WORKER_DATABASE_URL that does not identify the worker role', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-launcher-'))
  const shared = join(directory, 'shared.env')
  const release = join(directory, 'release')
  mkdirSync(join(release, 'apps', 'worker', 'dist'), { recursive: true })
  writeFileSync(shared, [
    'WORKER_DATABASE_URL=postgresql://aivoya_app:secret@db.example.invalid/aivoya',
    'REDIS_URL=redis://redis.example.invalid/0',
    'BULLMQ_PREFIX=aivoya:production',
  ].join('\n') + '\n')
  writeFileSync(join(release, 'apps', 'worker', 'dist', 'main.js'), '')
  const result = spawnSync('bash', [launcher], {
    encoding: 'utf8',
    env: launcherTestEnvironment(shared, release),
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /WORKER_DATABASE_URL is invalid/u)
  assert.doesNotMatch(result.stderr, /secret/u)
})

test('launcher prefers an explicit worker database URL over the shared app URL', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-launcher-'))
  const shared = join(directory, 'shared.env')
  const release = join(directory, 'release')
  mkdirSync(join(release, 'apps', 'worker', 'dist'), { recursive: true })
  writeFileSync(shared, [
    'DATABASE_URL=postgresql://aivoya_app:app-secret@db.example.invalid/aivoya',
    'WORKER_DATABASE_URL=postgresql://aivoya_worker:worker-secret@db.example.invalid/aivoya',
    'REDIS_URL=redis://redis.example.invalid/0',
    'BULLMQ_PREFIX=aivoya:production',
  ].join('\n') + '\n')
  writeFileSync(join(release, 'apps', 'worker', 'dist', 'main.js'), 'process.stdout.write(process.env.DATABASE_URL)\n')
  const result = spawnSync('bash', [launcher], {
    encoding: 'utf8',
    env: launcherTestEnvironment(shared, release),
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'postgresql://aivoya_worker:worker-secret@db.example.invalid/aivoya')
})

test('launcher fails closed when the shared worker database configuration is missing', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-launcher-'))
  const shared = join(directory, 'shared.env')
  const release = join(directory, 'release')
  mkdirSync(join(release, 'apps', 'worker', 'dist'), { recursive: true })
  writeFileSync(shared, 'REDIS_URL=redis://redis.example.invalid/0\nBULLMQ_PREFIX=aivoya:production\n')
  writeFileSync(join(release, 'apps', 'worker', 'dist', 'main.js'), '')
  const result = spawnSync('bash', [launcher], {
    encoding: 'utf8',
    env: launcherTestEnvironment(shared, release),
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /DATABASE_URL is required/u)
})
