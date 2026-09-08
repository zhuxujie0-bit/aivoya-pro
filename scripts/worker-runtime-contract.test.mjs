import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  checkStableWorkerRuntime,
  evaluateWorkerRuntimeDiagnosis,
  REQUIRED_RUNTIME_CHECKS,
} from './worker-runtime-health.mjs'

const launcher = fileURLToPath(new URL('./aivoya-worker-launcher.sh', import.meta.url))
const dropIn = fileURLToPath(new URL('./systemd/aivoya-worker.service.d/10-runtime-contract.conf', import.meta.url))

function launcherTestEnvironment() {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
  }
}

function productionLauncherBranch(source) {
  const lines = source.split('\n')
  const thenIndex = lines.findIndex((line) => line === 'if [[ $# == 0 ]]; then')
  const elifIndex = lines.findIndex((line, index) => index > thenIndex && line === 'elif [[ $# == 3 && "$1" == --test ]]; then')
  assert.ok(thenIndex > 0 && elifIndex > thenIndex, 'launcher must have a production/test branch')
  return lines.slice(thenIndex + 1, elifIndex).join('\n')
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
    systemd: {
      restartPolicyEnabled: true,
      nRestarts: 0,
      result: 'success',
      execMainCode: 0,
      execMainStatus: 0,
    },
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

test('runtime health requires two stable samples across the restart window', async () => {
  const waits = []
  let calls = 0
  const result = await checkStableWorkerRuntime({
    collectDiagnosis: () => {
      calls += 1
      return readyDiagnosis()
    },
    wait: async (milliseconds) => { waits.push(milliseconds) },
  })
  assert.deepEqual(result, {
    ready: true,
    failedChecks: [],
    systemd: { nRestarts: 0, result: 'success', execMainStatus: 0 },
  })
  assert.equal(calls, 2)
  assert.deepEqual(waits, [6000])
})

test('runtime health rejects restart-count growth, start-limit, nonzero exit, and second-sample drift', async () => {
  const cases = [
    {
      name: 'restart-count growth',
      second: { systemd: { ...readyDiagnosis().systemd, nRestarts: 1 } },
      failed: 'systemdRestartCountStable',
    },
    {
      name: 'invalid restart count',
      first: { systemd: { ...readyDiagnosis().systemd, nRestarts: -1 } },
      second: { systemd: { ...readyDiagnosis().systemd, nRestarts: -1 } },
      failed: 'systemdRestartCountStable',
    },
    {
      name: 'start-limit result',
      first: { systemd: { ...readyDiagnosis().systemd, result: 'start-limit-hit' } },
      failed: 'systemdResult',
    },
    {
      name: 'nonzero exit',
      first: { systemd: { ...readyDiagnosis().systemd, execMainStatus: 7 } },
      failed: 'systemdExecMainStatus',
    },
    {
      name: 'nonzero exit code',
      first: { systemd: { ...readyDiagnosis().systemd, execMainCode: 1 } },
      failed: 'systemdExecMainStatus',
    },
    {
      name: 'second-sample drift',
      second: { commandTargetsCanonicalWorker: false },
      failed: 'commandTargetsCanonicalWorker',
    },
  ]
  for (const { name, first = {}, second = {}, failed } of cases) {
    let calls = 0
    const result = await checkStableWorkerRuntime({
      collectDiagnosis: () => {
        calls += 1
        return { ...readyDiagnosis(), ...(calls === 1 ? first : second) }
      },
      wait: async () => {},
    })
    assert.equal(result.ready, false, name)
    assert.ok(result.failedChecks.includes(failed), name)
    assert.equal(calls, 2, name)
  }
})

test('runtime health accepts a nonzero restart count that stays stable and exposes latest systemd evidence', async () => {
  const diagnosis = readyDiagnosis()
  diagnosis.systemd.nRestarts = 3
  const result = await checkStableWorkerRuntime({
    collectDiagnosis: async () => diagnosis,
    wait: async () => {},
  })

  assert.deepEqual(result, {
    ready: true,
    failedChecks: [],
    systemd: { nRestarts: 3, result: 'success', execMainStatus: 0 },
  })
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

  const result = spawnSync('bash', [launcher, '--test', shared, release], {
    encoding: 'utf8',
    env: launcherTestEnvironment(),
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
  assert.match(source, /^Environment="PATH=\/usr\/local\/sbin:\/usr\/local\/bin:\/usr\/sbin:\/usr\/bin:\/sbin:\/bin"$/mu)
})

test('launcher uses an absolute bash interpreter before fixed PATH setup', () => {
  assert.match(readFileSync(launcher, 'utf8'), /^#!\/bin\/bash$/mu)
})

test('launcher fails closed before booting the worker when PATH resolves Node 24', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-launcher-node-'))
  const bin = join(directory, 'bin')
  const shared = join(directory, 'shared.env')
  const release = join(directory, 'release')
  mkdirSync(bin, { recursive: true })
  mkdirSync(join(release, 'apps', 'worker', 'dist'), { recursive: true })
  const fakeNode = join(bin, 'node')
  writeFileSync(fakeNode, '#!/bin/bash\nprintf "v24.11.1\\n"\n')
  chmodSync(fakeNode, 0o755)
  writeFileSync(shared, [
    'DATABASE_URL=postgresql://aivoya_worker:worker-secret@db.example.invalid/aivoya',
    'REDIS_URL=redis://redis.example.invalid/0',
    'BULLMQ_PREFIX=aivoya:production',
  ].join('\n') + '\n')
  writeFileSync(join(release, 'apps', 'worker', 'dist', 'main.js'), '')

  const result = spawnSync('bash', [launcher, '--test', shared, release], {
    encoding: 'utf8',
    env: { PATH: `${bin}:/usr/bin:/bin` },
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Node runtime version is unsupported/u)
})

test('production launcher does not source the root-owned shared dotenv file', () => {
  const source = readFileSync(launcher, 'utf8')
  const productionBranch = productionLauncherBranch(source)
  assert.doesNotMatch(productionBranch, /source "\$SHARED_ENV_FILE"/u)
})

test('production launcher ignores environment test-mode flags and arguments are required for fixtures', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-launcher-'))
  const shared = join(directory, 'shared.env')
  const release = join(directory, 'release')
  mkdirSync(join(release, 'apps', 'worker', 'dist'), { recursive: true })
  writeFileSync(shared, [
    'DATABASE_URL=postgresql://aivoya_worker:worker-secret@db.example.invalid/aivoya',
    'REDIS_URL=redis://redis.example.invalid/0',
    'BULLMQ_PREFIX=aivoya:production',
  ].join('\n') + '\n')
  writeFileSync(join(release, 'apps', 'worker', 'dist', 'main.js'), '')
  const result = spawnSync('bash', [launcher], {
    encoding: 'utf8',
    env: {
      ...launcherTestEnvironment(),
      AIVOYA_WORKER_TEST_MODE: '1',
      AIVOYA_WORKER_SHARED_ENV_FILE: shared,
      AIVOYA_WORKER_CURRENT_RELEASE: release,
    },
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /current release is unavailable/u)
  assert.doesNotMatch(result.stderr, /worker-secret/u)
})

test('production launcher branch extraction catches an injected source in a fixture', () => {
  const source = readFileSync(launcher, 'utf8')
  const fixture = source.replace(
    '  SHARED_ENV_FILE=/opt/aivoya/shared/.env\n',
    '  SHARED_ENV_FILE=/opt/aivoya/shared/.env\n  source "$SHARED_ENV_FILE"\n',
  )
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
  const result = spawnSync('bash', [launcher, '--test', shared, release], {
    encoding: 'utf8',
    env: launcherTestEnvironment(),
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
  const result = spawnSync('bash', [launcher, '--test', shared, release], {
    encoding: 'utf8',
    env: launcherTestEnvironment(),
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
  const result = spawnSync('bash', [launcher, '--test', shared, release], {
    encoding: 'utf8',
    env: launcherTestEnvironment(),
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /DATABASE_URL is required/u)
})
