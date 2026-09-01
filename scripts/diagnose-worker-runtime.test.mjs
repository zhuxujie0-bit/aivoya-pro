import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  buildWorkerRuntimeDiagnosis,
  collectWorkerRuntimeDiagnosis,
  parseWorkerProcessEnvironment,
  parseDatabaseRole,
  parseWorkerRoles,
} from './diagnose-worker-runtime.mjs'

const script = fileURLToPath(new URL('./diagnose-worker-runtime.mjs', import.meta.url))

test('diagnosis returns only fixed booleans and detects the worker role, roles, prefix, and password', () => {
  assert.deepEqual(
    buildWorkerRuntimeDiagnosis({
      serviceActive: true,
      env: {
        DATABASE_URL: 'postgresql://aivoya_worker@db.invalid/aivoya',
        WORKER_ROLES: 'processors,outbox,reconciler',
        BULLMQ_PREFIX: 'aivoya:production',
        AIVOYA_WORKER_PASSWORD: 'opaque-worker-password',
      },
    }),
    {
      serviceActive: true,
      databaseRoleIsWorker: true,
      workerPasswordConfigured: true,
      roles: { processors: true, outbox: true, reconciler: true },
      bullmqPrefixConfigured: true,
    },
  )
})

test('effective worker roles distinguish the absent default from an explicit empty value', () => {
  const allRoles = { processors: true, outbox: true, reconciler: true }
  const noRoles = { processors: false, outbox: false, reconciler: false }

  assert.deepEqual(parseWorkerRoles(undefined), allRoles)
  assert.deepEqual(buildWorkerRuntimeDiagnosis({ serviceActive: true, env: {} }).roles, allRoles)
  assert.deepEqual(buildWorkerRuntimeDiagnosis({ serviceActive: true, env: { WORKER_ROLES: undefined } }).roles, allRoles)
  assert.deepEqual(parseWorkerRoles(''), noRoles)
  assert.deepEqual(parseWorkerRoles('   '), noRoles)
  assert.deepEqual(parseWorkerRoles('unknown'), noRoles)
  assert.deepEqual(buildWorkerRuntimeDiagnosis({ serviceActive: true, env: { WORKER_ROLES: '' } }).roles, noRoles)
  assert.deepEqual(parseWorkerRoles('outbox'), { processors: false, outbox: true, reconciler: false })
})

test('malformed database URLs and unknown roles fail closed without throwing', () => {
  assert.equal(parseDatabaseRole('not a URL'), false)
  assert.equal(parseDatabaseRole('postgresql://aivoya_app@db.invalid/aivoya'), false)
  assert.equal(parseDatabaseRole('https://aivoya_worker@db.invalid/aivoya'), false)
  assert.deepEqual(parseWorkerRoles('processors,unknown,, outbox'), {
    processors: true,
    outbox: true,
    reconciler: false,
  })
})

test('active worker diagnosis reads only the active process environment, not shared configuration', () => {
  const calls = []
  const sharedEnv = {
    DATABASE_URL: 'postgresql://aivoya_app:shared@db.invalid/aivoya',
    WORKER_ROLES: 'reconciler',
    BULLMQ_PREFIX: 'shared-prefix',
    AIVOYA_WORKER_PASSWORD: '',
  }
  const diagnosis = collectWorkerRuntimeDiagnosis({
    execFileSyncImpl(command, args) {
      calls.push([command, args])
      if (args[0] === 'is-active') return Buffer.alloc(0)
      return '4242\n'
    },
    readFileSyncImpl(path) {
      assert.equal(path, '/proc/4242/environ')
      return Buffer.from([
        'DATABASE_URL=postgresql://aivoya_worker:active@db.invalid/aivoya',
        'WORKER_ROLES=processors,outbox',
        'BULLMQ_PREFIX=active-prefix',
        'AIVOYA_WORKER_PASSWORD=active-password',
        'SHARED_ONLY=must-not-be-read',
      ].join('\0'))
    },
  })

  assert.deepEqual(diagnosis, {
    serviceActive: true,
    databaseRoleIsWorker: true,
    workerPasswordConfigured: true,
    roles: { processors: true, outbox: true, reconciler: false },
    bullmqPrefixConfigured: true,
  })
  assert.deepEqual(calls, [
    ['systemctl', ['is-active', '--quiet', 'aivoya-worker.service']],
    ['systemctl', ['show', '--property', 'MainPID', '--value', 'aivoya-worker.service']],
  ])
  assert.equal(buildWorkerRuntimeDiagnosis({ serviceActive: true, env: sharedEnv }).databaseRoleIsWorker, false)
  assert.equal(diagnosis.roles.reconciler, false)
})

test('process environment parsing is null-separated and allowlisted', () => {
  const parsed = parseWorkerProcessEnvironment(Buffer.from([
    'DATABASE_URL=postgresql://aivoya_worker@db.invalid/aivoya',
    'WORKER_ROLES=processors',
    'BULLMQ_PREFIX=prefix',
    'AIVOYA_WORKER_PASSWORD=password',
    'HOME=/root',
    'DATABASE_URL=last-value',
  ].join('\0') + '\0'))
  assert.deepEqual(parsed, {
    DATABASE_URL: 'last-value',
    WORKER_ROLES: 'processors',
    BULLMQ_PREFIX: 'prefix',
    AIVOYA_WORKER_PASSWORD: 'password',
  })
  assert.doesNotMatch(JSON.stringify(parsed), /\/root/u)
})

test('invalid PID and process environment failures preserve only the real service boolean', () => {
  for (const { pid, readError } of [
    { pid: '0\n', readError: false },
    { pid: 'not-a-pid\n', readError: false },
    { pid: '123\n', readError: true },
  ]) {
    const diagnosis = collectWorkerRuntimeDiagnosis({
      execFileSyncImpl(_command, args) {
        if (args[0] === 'is-active') return Buffer.alloc(0)
        return pid
      },
      readFileSyncImpl() {
        if (readError) throw new Error('raw read failure')
        return Buffer.from('DATABASE_URL=postgresql://aivoya_worker@db.invalid/aivoya\0')
      },
    })
    assert.deepEqual(diagnosis, {
      serviceActive: true,
      databaseRoleIsWorker: false,
      workerPasswordConfigured: false,
      roles: { processors: true, outbox: true, reconciler: true },
      bullmqPrefixConfigured: false,
    })
  }
})

test('CLI uses systemctl quietly and redacts every source value from stdout', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-worker-diagnose-'))
  const systemctl = join(directory, 'systemctl')
  writeFileSync(systemctl, '#!/usr/bin/env bash\nif [[ "${1:-}" == show ]]; then printf "999999\\n"; fi\nexit 0\n')
  chmodSync(systemctl, 0o755)
  const result = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${directory}:${process.env.PATH ?? ''}`,
      DATABASE_URL: 'postgresql://aivoya_worker:opaque@db.private.invalid/aivoya',
      WORKER_ROLES: 'processors',
      BULLMQ_PREFIX: 'sensitive-prefix',
      AIVOYA_WORKER_PASSWORD: 'sensitive-worker-password',
    },
  })

  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), {
    serviceActive: true,
    databaseRoleIsWorker: false,
    workerPasswordConfigured: false,
    roles: { processors: true, outbox: true, reconciler: true },
    bullmqPrefixConfigured: false,
  })
  assert.doesNotMatch(result.stdout, /db\.private\.invalid|opaque|sensitive|aivoya_worker/u)
  assert.equal(result.stderr, '')
})

test('service failure keeps probes false while absent worker roles use the effective default', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-worker-diagnose-'))
  const systemctl = join(directory, 'systemctl')
  writeFileSync(systemctl, '#!/usr/bin/env bash\nprintf "raw failure" >&2\nexit 3\n')
  chmodSync(systemctl, 0o755)
  const result = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${directory}:${process.env.PATH ?? ''}`,
      DATABASE_URL: 'bad URL',
      WORKER_ROLES: '',
      BULLMQ_PREFIX: ' ',
      AIVOYA_WORKER_PASSWORD: ' ',
    },
  })

  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), {
    serviceActive: false,
    databaseRoleIsWorker: false,
    workerPasswordConfigured: false,
    roles: { processors: true, outbox: true, reconciler: true },
    bullmqPrefixConfigured: false,
  })
  assert.equal(result.stderr, '')
})
