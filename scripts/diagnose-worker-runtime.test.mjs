import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  buildWorkerRuntimeDiagnosis,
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

test('CLI uses systemctl quietly and redacts every source value from stdout', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-worker-diagnose-'))
  const systemctl = join(directory, 'systemctl')
  writeFileSync(systemctl, '#!/usr/bin/env bash\nexit 0\n')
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
    databaseRoleIsWorker: true,
    workerPasswordConfigured: true,
    roles: { processors: true, outbox: false, reconciler: false },
    bullmqPrefixConfigured: true,
  })
  assert.doesNotMatch(result.stdout, /db\.private\.invalid|opaque|sensitive|aivoya_worker/u)
  assert.equal(result.stderr, '')
})

test('service failure and absent optional values remain fixed false booleans', () => {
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
    roles: { processors: false, outbox: false, reconciler: false },
    bullmqPrefixConfigured: false,
  })
  assert.equal(result.stderr, '')
})
