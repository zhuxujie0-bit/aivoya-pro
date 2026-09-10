import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import * as runtime from './diagnose-worker-runtime.mjs'

const {
  buildWorkerRuntimeDiagnosis,
  buildSharedProviderConfigDiagnosis,
  collectWorkerRuntimeDiagnosis,
  parseCanonicalWorkerCommand,
  parseSharedWorkerEnvironment,
  parseWorkerTargetUrl,
  parseWorkerProcessEnvironment,
  parseDatabaseRole,
  parseWorkerRoles,
} = runtime

const script = fileURLToPath(new URL('./diagnose-worker-runtime.mjs', import.meta.url))

const EMPTY_SYSTEMD_DIAGNOSIS = {
  restartPolicyEnabled: false,
  nRestarts: null,
  result: 'UNKNOWN',
  execMainCode: null,
  execMainStatus: null,
}

function parseLifecycleCodes(...args) {
  assert.equal(typeof runtime.parseLifecycleCodes, 'function')
  return runtime.parseLifecycleCodes(...args)
}

function parseSystemdServiceProperties(...args) {
  assert.equal(typeof runtime.parseSystemdServiceProperties, 'function')
  return runtime.parseSystemdServiceProperties(...args)
}

test('diagnosis returns only fixed booleans and detects the worker role, roles, prefix, and password', () => {
  assert.deepEqual(
    buildWorkerRuntimeDiagnosis({
      serviceActive: true,
      env: {
        DATABASE_URL: 'postgresql://aivoya_worker@db.invalid/aivoya',
        WORKER_ROLES: 'processors,outbox,reconciler',
        BULLMQ_PREFIX: 'aivoya:production',
        AIVOYA_WORKER_PASSWORD: 'opaque-worker-password',
        CONTENT_ASSET_REQUIRE_PROVIDER: 'enabled',
        OPENAI_API_KEY: 'opaque-openai-key',
        PRODUCT_VISION_API_KEY: 'opaque-vision-key',
        PRODUCT_VISION_MODEL: 'gpt-5.6-luna',
        LLM_BASE_URL: 'https://llm.invalid/v1',
        LLM_API_KEY: 'opaque-llm-key',
        LLM_MODEL: 'gpt-5.6-luna',
      },
    }),
    {
      serviceActive: true,
      databaseRoleIsWorker: true,
      workerPasswordConfigured: true,
      roles: { processors: true, outbox: true, reconciler: true },
      bullmqPrefixConfigured: true,
      contentAssetRequireProvider: true,
      openAiKeyConfigured: true,
      productVisionKeyConfigured: true,
      productVisionModelConfigured: true,
      outboundProxyConfigured: false,
      outboundProxyHost: null,
      llmBaseUrlConfigured: true,
      llmKeyConfigured: true,
      llmModelIsLuna: true,
    },
  )
})

test('content provider requirement accepts only z.stringbool truthy values and credentials use non-empty strings', () => {
  for (const value of ['true', 'TRUE', '1', 'yes', 'on', 'y', 'enabled']) {
    assert.equal(
      buildWorkerRuntimeDiagnosis({ serviceActive: true, env: { CONTENT_ASSET_REQUIRE_PROVIDER: value } })
        .contentAssetRequireProvider,
      true,
      value,
    )
  }
  for (const value of ['false', '0', 'no', 'off', 'n', 'disabled', 'other', '', ' true ']) {
    assert.equal(
      buildWorkerRuntimeDiagnosis({ serviceActive: true, env: { CONTENT_ASSET_REQUIRE_PROVIDER: value } })
        .contentAssetRequireProvider,
      false,
      value,
    )
  }
  assert.deepEqual(
    buildWorkerRuntimeDiagnosis({
      serviceActive: true,
      env: {
        OPENAI_API_KEY: ' ',
        PRODUCT_VISION_API_KEY: '',
        PRODUCT_VISION_MODEL: '\t',
        LLM_BASE_URL: ' ',
        LLM_API_KEY: '',
        LLM_MODEL: 'gpt-4o',
      },
    }),
    {
      serviceActive: true,
      databaseRoleIsWorker: false,
      workerPasswordConfigured: false,
      roles: { processors: true, outbox: true, reconciler: true },
      bullmqPrefixConfigured: false,
      contentAssetRequireProvider: false,
      openAiKeyConfigured: false,
      productVisionKeyConfigured: false,
      productVisionModelConfigured: false,
      outboundProxyConfigured: false,
      outboundProxyHost: null,
      llmBaseUrlConfigured: false,
      llmKeyConfigured: false,
      llmModelIsLuna: false,
    },
  )
})

test('LLM readiness exposes only configured booleans and recognizes Luna models case-insensitively', () => {
  assert.deepEqual(
    buildWorkerRuntimeDiagnosis({
      serviceActive: true,
      env: {
        LLM_BASE_URL: ' https://llm.invalid/v1 ',
        LLM_API_KEY: 'opaque-llm-key',
        LLM_MODEL: 'GPT-5.6-LUNA',
      },
    }),
    {
      serviceActive: true,
      databaseRoleIsWorker: false,
      workerPasswordConfigured: false,
      roles: { processors: true, outbox: true, reconciler: true },
      bullmqPrefixConfigured: false,
      contentAssetRequireProvider: false,
      openAiKeyConfigured: false,
      productVisionKeyConfigured: false,
      productVisionModelConfigured: false,
      outboundProxyConfigured: false,
      outboundProxyHost: null,
      llmBaseUrlConfigured: true,
      llmKeyConfigured: true,
      llmModelIsLuna: true,
    },
  )
  assert.equal(
    buildWorkerRuntimeDiagnosis({ serviceActive: true, env: { LLM_MODEL: 'gpt-4o' } })
      .llmModelIsLuna,
    false,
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
      if (path === '/opt/aivoya/shared/.env') {
        return Buffer.from([
          'DATABASE_URL=postgresql://aivoya_app:shared@db.invalid/aivoya',
          'BULLMQ_PREFIX=shared-prefix',
        ].join('\n'))
      }
      assert.equal(path, '/proc/4242/environ')
      return Buffer.from([
        'DATABASE_URL=postgresql://aivoya_worker:active@db.invalid/aivoya',
        'WORKER_ROLES=processors,outbox',
        'BULLMQ_PREFIX=active-prefix',
        'AIVOYA_WORKER_PASSWORD=active-password',
        'CONTENT_ASSET_REQUIRE_PROVIDER=on',
        'OPENAI_API_KEY=active-openai-key',
        'PRODUCT_VISION_API_KEY=active-vision-key',
        'PRODUCT_VISION_MODEL=active-luna-model',
        'LLM_BASE_URL=https://llm.invalid/v1',
        'LLM_API_KEY=active-llm-key',
        'LLM_MODEL=gpt-5.6-luna',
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
    contentAssetRequireProvider: true,
    openAiKeyConfigured: true,
    productVisionKeyConfigured: true,
    productVisionModelConfigured: true,
    outboundProxyConfigured: false,
    outboundProxyHost: null,
    llmBaseUrlConfigured: true,
    llmKeyConfigured: true,
    llmModelIsLuna: true,
    databaseTargetMatchesShared: false,
    redisTargetMatchesShared: false,
    bullmqPrefixMatchesShared: false,
    processCwdMatchesCurrentRelease: false,
    processReleaseMatchesCurrentRelease: false,
    commandTargetsCanonicalWorker: false,
    systemd: EMPTY_SYSTEMD_DIAGNOSIS,
    lifecycleCodes: [],
  })
  assert.deepEqual(calls, [
    ['systemctl', ['is-active', '--quiet', 'aivoya-worker.service']],
    ['systemctl', ['show', '--property', 'Restart,NRestarts,Result,ExecMainCode,ExecMainStatus', 'aivoya-worker.service']],
    ['journalctl', ['-u', 'aivoya-worker.service', '-n', '100', '--no-pager', '-o', 'cat']],
    ['systemctl', ['show', '--property', 'MainPID', '--value', 'aivoya-worker.service']],
  ])
  assert.equal(buildWorkerRuntimeDiagnosis({ serviceActive: true, env: sharedEnv }).databaseRoleIsWorker, false)
  assert.equal(diagnosis.roles.reconciler, false)
})

test('process environment parsing is null-separated and allowlisted', () => {
  const parsed = parseWorkerProcessEnvironment(Buffer.from([
    'DATABASE_URL=postgresql://aivoya_worker@db.invalid/aivoya',
    'REDIS_URL=redis://:password@redis.invalid:6379/0',
    'WORKER_ROLES=processors',
    'BULLMQ_PREFIX=prefix',
    'AIVOYA_WORKER_PASSWORD=password',
    'CONTENT_ASSET_REQUIRE_PROVIDER=true',
    'OPENAI_API_KEY=openai-key',
    'PRODUCT_VISION_API_KEY=vision-key',
    'PRODUCT_VISION_MODEL=luna-model',
    'LLM_BASE_URL=https://llm.invalid/v1',
    'LLM_API_KEY=llm-key',
    'LLM_MODEL=gpt-5.6-luna',
    'HOME=/root',
    'DATABASE_URL=last-value',
  ].join('\0') + '\0'))
  assert.deepEqual(parsed, {
    DATABASE_URL: 'last-value',
    REDIS_URL: 'redis://:password@redis.invalid:6379/0',
    WORKER_ROLES: 'processors',
    BULLMQ_PREFIX: 'prefix',
    AIVOYA_WORKER_PASSWORD: 'password',
    CONTENT_ASSET_REQUIRE_PROVIDER: 'true',
    OPENAI_API_KEY: 'openai-key',
    PRODUCT_VISION_API_KEY: 'vision-key',
    PRODUCT_VISION_MODEL: 'luna-model',
    LLM_BASE_URL: 'https://llm.invalid/v1',
    LLM_API_KEY: 'llm-key',
    LLM_MODEL: 'gpt-5.6-luna',
  })
  assert.doesNotMatch(JSON.stringify(parsed), /\/root/u)
})

test('target URL comparison ignores credentials and fragments but includes effective port, pathname, and query', () => {
  assert.equal(
    parseWorkerTargetUrl(
      'postgresql://worker:active@db.invalid/aivoya?sslmode=require#ignored',
      'postgresql://app:shared@DB.INVALID:5432/aivoya?sslmode=require',
    ),
    true,
  )
  assert.equal(
    parseWorkerTargetUrl('redis://:active@redis.invalid/0', 'redis://:shared@redis.invalid:6379/0'),
    true,
  )
  assert.equal(
    parseWorkerTargetUrl('redis://redis.invalid/0?a=b%26c=d', 'redis://redis.invalid/0?a=b&c=d'),
    false,
  )
  assert.equal(
    parseWorkerTargetUrl('redis://redis.invalid/0?tag=a&tag=b', 'redis://redis.invalid/0?tag=b&tag=a'),
    true,
  )
  for (const [active, shared] of [
    ['postgresql://worker@db-a.invalid/aivoya', 'postgresql://worker@db-b.invalid/aivoya'],
    ['postgresql://worker@db.invalid/aivoya?sslmode=require', 'postgresql://worker@db.invalid/aivoya?sslmode=disable'],
    ['redis://redis.invalid/0', 'redis://redis.invalid/1'],
    ['redis://redis.invalid:6380/0', 'redis://redis.invalid/0'],
    ['not a URL', 'postgresql://db.invalid/aivoya'],
  ]) {
    assert.equal(parseWorkerTargetUrl(active, shared), false, `${active} vs ${shared}`)
  }
  assert.equal(parseWorkerTargetUrl('', 'redis://redis.invalid/0'), false)
  assert.equal(parseWorkerTargetUrl('redis://redis.invalid/0', ''), false)
})

test('shared target dotenv parsing treats command text as data and never executes it', () => {
  const marker = join(mkdtempSync(join(tmpdir(), 'aivoya-worker-dotenv-')), 'must-not-exist')
  const parsed = parseSharedWorkerEnvironment([
    `DATABASE_URL='postgresql://app:$(touch ${marker})@db.invalid/aivoya'`,
    'REDIS_URL="redis://:secret@redis.invalid:6379/0"',
    'BULLMQ_PREFIX=prefix',
  ].join('\n'))

  assert.equal(parsed.DATABASE_URL, `postgresql://app:$(touch ${marker})@db.invalid/aivoya`)
  assert.equal(parsed.REDIS_URL, 'redis://:secret@redis.invalid:6379/0')
  assert.equal(existsSync(marker), false)
})

test('canonical worker command matching accepts only node dist/main.js or npm start workspace worker', () => {
  assert.equal(parseCanonicalWorkerCommand('/usr/bin/node\0dist/main.js\0'), true)
  assert.equal(parseCanonicalWorkerCommand('node\0/opt/aivoya/current/apps/worker/dist/main.js\0'), true)
  assert.equal(parseCanonicalWorkerCommand('/usr/bin/npm\0start\0--workspace\0@aivoya/worker\0'), true)
  assert.equal(parseCanonicalWorkerCommand('npm\0start\0--workspace=@aivoya/worker\0'), true)
  assert.equal(parseCanonicalWorkerCommand('npm\0run\0start\0--workspace\0@aivoya/worker\0'), true)
  assert.equal(parseCanonicalWorkerCommand('npm\0run\0start\0--workspace=@aivoya/worker\0'), true)
  assert.equal(parseCanonicalWorkerCommand('node\0/usr/local/lib/node_modules/npm/bin/npm-cli.js\0start\0--workspace\0@aivoya/worker\0'), true)
  assert.equal(parseCanonicalWorkerCommand('node\0/usr/local/lib/node_modules/npm/bin/npm-cli.js\0run\0start\0--workspace=@aivoya/worker\0'), true)
  assert.equal(parseCanonicalWorkerCommand('node\0src/main.ts\0'), false)
  assert.equal(parseCanonicalWorkerCommand('npm\0run\0dev\0--workspace\0@aivoya/worker\0'), false)
  assert.equal(parseCanonicalWorkerCommand('npm\0start\0--workspace\0@aivoya/api\0'), false)
  assert.equal(parseCanonicalWorkerCommand('node\0/usr/local/lib/node_modules/npm/bin/npm-cli.js\0run\0dev\0--workspace\0@aivoya/worker\0'), false)
  assert.equal(parseCanonicalWorkerCommand('npm\0run\0start\0--workspace\0@aivoya/worker\0extra\0'), false)
  assert.equal(parseCanonicalWorkerCommand(''), false)
})

test('active diagnosis compares process targets and release markers without exposing source values', () => {
  const files = new Map([
    ['/proc/4242/environ', Buffer.from([
      'DATABASE_URL=postgresql://aivoya_worker:active@DB.INVALID:5432/aivoya?sslmode=require',
      'REDIS_URL=redis://:active@REDIS.INVALID/0',
      'WORKER_ROLES=processors,outbox,reconciler',
      'BULLMQ_PREFIX=aivoya:production',
    ].join('\0'))],
    ['/opt/aivoya/shared/.env', [
      'DATABASE_URL=postgresql://aivoya_app:shared@db.invalid/aivoya?sslmode=require#ignored',
      'REDIS_URL=redis://:shared@redis.invalid:6379/0',
      'BULLMQ_PREFIX=aivoya:production',
    ].join('\n')],
    ['/proc/4242/cmdline', '/usr/bin/node\0dist/main.js\0'],
    ['/opt/aivoya/releases/release/.release-commit', '0123456789abcdef0123456789abcdef01234567\n'],
  ])
  const calls = []
  const diagnosis = collectWorkerRuntimeDiagnosis({
    execFileSyncImpl(command, args) {
      calls.push([command, args])
      if (args[0] === 'is-active') return Buffer.alloc(0)
      return '4242\n'
    },
    readFileSyncImpl(path) {
      assert.ok(files.has(path), `unexpected read: ${path}`)
      return files.get(path)
    },
    realpathSyncImpl(path) {
      if (path === '/proc/4242/cwd') return '/opt/aivoya/releases/release'
      if (path === '/opt/aivoya/current') return '/opt/aivoya/releases/release'
      throw new Error(`unexpected realpath: ${path}`)
    },
  })

  assert.equal(diagnosis.databaseTargetMatchesShared, true)
  assert.equal(diagnosis.redisTargetMatchesShared, true)
  assert.equal(diagnosis.bullmqPrefixMatchesShared, true)
  assert.equal(diagnosis.processCwdMatchesCurrentRelease, true)
  assert.equal(diagnosis.processReleaseMatchesCurrentRelease, true)
  assert.equal(diagnosis.commandTargetsCanonicalWorker, true)
  assert.doesNotMatch(JSON.stringify(diagnosis), /db\.invalid|redis\.invalid|production|012345|node|dist|release/u)
  assert.deepEqual(calls, [
    ['systemctl', ['is-active', '--quiet', 'aivoya-worker.service']],
    ['systemctl', ['show', '--property', 'Restart,NRestarts,Result,ExecMainCode,ExecMainStatus', 'aivoya-worker.service']],
    ['journalctl', ['-u', 'aivoya-worker.service', '-n', '100', '--no-pager', '-o', 'cat']],
    ['systemctl', ['show', '--property', 'MainPID', '--value', 'aivoya-worker.service']],
  ])
})

test('active diagnosis fails all runtime drift probes closed when an active process races away', () => {
  const diagnosis = collectWorkerRuntimeDiagnosis({
    execFileSyncImpl(_command, args) {
      if (args[0] === 'is-active') return Buffer.alloc(0)
      return '4242\n'
    },
    readFileSyncImpl(path) {
      if (path === '/proc/4242/environ') throw new Error('process exited')
      throw new Error('not reached')
    },
    realpathSyncImpl() {
      throw new Error('not reached')
    },
  })
  assert.deepEqual(
    Object.fromEntries(Object.entries(diagnosis).filter(([key]) => key.endsWith('MatchesShared')
      || key.endsWith('MatchesCurrentRelease') || key === 'commandTargetsCanonicalWorker')),
    {
      databaseTargetMatchesShared: false,
      redisTargetMatchesShared: false,
      bullmqPrefixMatchesShared: false,
      processCwdMatchesCurrentRelease: false,
      processReleaseMatchesCurrentRelease: false,
      commandTargetsCanonicalWorker: false,
    },
  )
})

test('active diagnosis marks cwd, release, and command drift independently', () => {
  const files = new Map([
    ['/proc/4242/environ', 'DATABASE_URL=postgresql://worker@db.invalid/aivoya\0REDIS_URL=redis://redis.invalid/0\0BULLMQ_PREFIX=prefix\0'],
    ['/opt/aivoya/shared/.env', 'DATABASE_URL=postgresql://app@db.invalid/aivoya\nREDIS_URL=redis://redis.invalid:6379/0\nBULLMQ_PREFIX=prefix\n'],
    ['/opt/aivoya/releases/old/.release-commit', '0123456789abcdef0123456789abcdef01234567\n'],
    ['/opt/aivoya/releases/current/.release-commit', '89abcdef0123456789abcdef0123456789abcdef\n'],
    ['/proc/4242/cmdline', '/usr/bin/node\0src/main.js\0'],
  ])
  const diagnosis = collectWorkerRuntimeDiagnosis({
    execFileSyncImpl(_command, args) {
      return args[0] === 'is-active' ? Buffer.alloc(0) : '4242\n'
    },
    readFileSyncImpl(path) {
      if (!files.has(path)) throw new Error(`unexpected read: ${path}`)
      return files.get(path)
    },
    realpathSyncImpl(path) {
      if (path === '/proc/4242/cwd') return '/opt/aivoya/releases/old'
      if (path === '/opt/aivoya/current') return '/opt/aivoya/releases/current'
      throw new Error(`unexpected realpath: ${path}`)
    },
  })

  assert.equal(diagnosis.databaseTargetMatchesShared, true)
  assert.equal(diagnosis.redisTargetMatchesShared, true)
  assert.equal(diagnosis.bullmqPrefixMatchesShared, true)
  assert.equal(diagnosis.processCwdMatchesCurrentRelease, false)
  assert.equal(diagnosis.processReleaseMatchesCurrentRelease, false)
  assert.equal(diagnosis.commandTargetsCanonicalWorker, false)
})

test('active diagnosis rejects a canonical worker script rooted outside the current release', () => {
  const files = new Map([
    ['/proc/4242/environ', 'DATABASE_URL=postgresql://worker@db.invalid/aivoya\0REDIS_URL=redis://redis.invalid/0\0BULLMQ_PREFIX=prefix\0'],
    ['/opt/aivoya/shared/.env', 'DATABASE_URL=postgresql://app@db.invalid/aivoya\nREDIS_URL=redis://redis.invalid:6379/0\nBULLMQ_PREFIX=prefix\n'],
    ['/proc/4242/cmdline', '/usr/bin/node\0/opt/aivoya/releases/other/apps/worker/dist/main.js\0'],
    ['/opt/aivoya/releases/current/.release-commit', '0123456789abcdef0123456789abcdef01234567\n'],
  ])
  const diagnosis = collectWorkerRuntimeDiagnosis({
    execFileSyncImpl(_command, args) {
      return args[0] === 'is-active' ? Buffer.alloc(0) : '4242\n'
    },
    readFileSyncImpl(path) {
      if (!files.has(path)) throw new Error(`unexpected read: ${path}`)
      return files.get(path)
    },
    realpathSyncImpl(path) {
      if (path === '/proc/4242/cwd') return '/opt/aivoya/releases/current'
      if (path === '/opt/aivoya/current') return '/opt/aivoya/releases/current'
      throw new Error(`unexpected realpath: ${path}`)
    },
  })

  assert.equal(diagnosis.processCwdMatchesCurrentRelease, true)
  assert.equal(diagnosis.processReleaseMatchesCurrentRelease, true)
  assert.equal(diagnosis.commandTargetsCanonicalWorker, false)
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
      contentAssetRequireProvider: false,
      openAiKeyConfigured: false,
      productVisionKeyConfigured: false,
      productVisionModelConfigured: false,
      outboundProxyConfigured: false,
      outboundProxyHost: null,
      llmBaseUrlConfigured: false,
      llmKeyConfigured: false,
      llmModelIsLuna: false,
      databaseTargetMatchesShared: false,
      redisTargetMatchesShared: false,
      bullmqPrefixMatchesShared: false,
      processCwdMatchesCurrentRelease: false,
      processReleaseMatchesCurrentRelease: false,
      commandTargetsCanonicalWorker: false,
      systemd: EMPTY_SYSTEMD_DIAGNOSIS,
      lifecycleCodes: [],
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
      CONTENT_ASSET_REQUIRE_PROVIDER: 'true',
      OPENAI_API_KEY: 'sensitive-openai-key',
      PRODUCT_VISION_API_KEY: 'sensitive-vision-key',
      PRODUCT_VISION_MODEL: 'sensitive-vision-model',
    },
  })

  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), {
    serviceActive: true,
    databaseRoleIsWorker: false,
    workerPasswordConfigured: false,
    roles: { processors: true, outbox: true, reconciler: true },
    bullmqPrefixConfigured: false,
    contentAssetRequireProvider: false,
    openAiKeyConfigured: false,
    productVisionKeyConfigured: false,
    productVisionModelConfigured: false,
    outboundProxyConfigured: false,
    outboundProxyHost: null,
    llmBaseUrlConfigured: false,
    llmKeyConfigured: false,
    llmModelIsLuna: false,
    databaseTargetMatchesShared: false,
    redisTargetMatchesShared: false,
    bullmqPrefixMatchesShared: false,
    processCwdMatchesCurrentRelease: false,
    processReleaseMatchesCurrentRelease: false,
    commandTargetsCanonicalWorker: false,
    systemd: EMPTY_SYSTEMD_DIAGNOSIS,
    lifecycleCodes: [],
  })
  assert.doesNotMatch(result.stdout, /db\.private\.invalid|opaque|sensitive|aivoya_worker/u)
  assert.equal(result.stderr, '')
})

test('shared-provider-config loads the fixed dotenv path through an injectable non-shell loader', () => {
  const env = {}
  const fixtureDirectory = mkdtempSync(join(tmpdir(), 'aivoya-provider-dotenv-'))
  const marker = join(fixtureDirectory, 'command-substitution-marker')
  const fixturePath = join(fixtureDirectory, '.env')
  writeFileSync(fixturePath, [
    'APP_ENV="production"',
    'PHASE_ONE_ENABLED="true"',
    'DATABASE_URL="postgresql://app:opaque@db.invalid/aivoya"',
    'REDIS_URL="redis://redis.invalid/0"',
    'WEB_ORIGIN="https://web.invalid"',
    'S3_ENDPOINT="https://storage.invalid"',
    'S3_PUBLIC_ENDPOINT="https://media.invalid"',
    'S3_REGION="fixture-region"',
    'S3_ACCESS_KEY_ID="opaque-access"',
    'S3_SECRET_ACCESS_KEY="opaque-secret"',
    'S3_BUCKET="fixture-bucket"',
    'CONTENT_ASSET_REQUIRE_PROVIDER="YES"',
    `OPENAI_API_KEY='$(touch ${marker})'`,
    'PRODUCT_VISION_API_KEY="quoted-vision-key"',
    "PRODUCT_VISION_MODEL='quoted-vision-model'",
    'LLM_BASE_URL="https://llm.invalid/v1"',
    'LLM_API_KEY="quoted-llm-key"',
    "LLM_MODEL='gpt-5.6-luna'",
    'DIGITAL_HUMAN_LLM_PROFILE_VERSION="digital-human-script/en-grounded/2"',
    'HEYGEN_API_KEY="opaque-heygen"',
    'HEYGEN_VOICE_ID="voice-id"',
    'HEYGEN_AVATAR_IMAGE_URL="https://media.invalid/avatar.png"',
    'HEYGEN_CDN_HOST_ALLOWLIST="cdn.invalid"',
    'AIVO_API_BASE_URL="https://aivo.invalid"',
    'AIVO_SERVICE_TOKEN="opaque-aivo"',
    'AIVO_PUBLIC_MEDIA_INPUT_HOSTS="media.invalid"',
    'AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS="cdn.invalid"',
  ].join('\n'))
  const providerEnvNames = [
    'APP_ENV',
    'PHASE_ONE_ENABLED',
    'DATABASE_URL',
    'REDIS_URL',
    'WEB_ORIGIN',
    'S3_ENDPOINT',
    'S3_PUBLIC_ENDPOINT',
    'S3_REGION',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'S3_BUCKET',
    'CONTENT_ASSET_REQUIRE_PROVIDER',
    'OPENAI_API_KEY',
    'PRODUCT_VISION_API_KEY',
    'PRODUCT_VISION_MODEL',
    'LLM_BASE_URL',
    'LLM_API_KEY',
    'LLM_MODEL',
    'DIGITAL_HUMAN_LLM_PROFILE_VERSION',
    'HEYGEN_API_KEY',
    'HEYGEN_VOICE_ID',
    'HEYGEN_AVATAR_IMAGE_URL',
    'HEYGEN_CDN_HOST_ALLOWLIST',
    'AIVO_API_BASE_URL',
    'AIVO_SERVICE_TOKEN',
    'AIVO_PUBLIC_MEDIA_INPUT_HOSTS',
    'AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS',
  ]
  const originalProcessEnv = Object.fromEntries(
    providerEnvNames.map((name) => [name, process.env[name]]),
  )
  for (const name of providerEnvNames) delete process.env[name]
  let loadedPath
  let diagnosis
  try {
    diagnosis = buildSharedProviderConfigDiagnosis({
      env,
      loadEnvFile(path, targetEnv) {
        loadedPath = path
        process.loadEnvFile(fixturePath)
        for (const name of providerEnvNames) targetEnv[name] = process.env[name]
      },
    })
  } finally {
    for (const name of providerEnvNames) {
      if (originalProcessEnv[name] === undefined) delete process.env[name]
      else process.env[name] = originalProcessEnv[name]
    }
  }

  assert.equal(loadedPath, '/opt/aivoya/shared/.env')
  assert.deepEqual(diagnosis, {
    source: 'shared-provider-config',
    appEnvProduction: true,
    phaseOneEnabled: true,
    coreRuntimeConfigured: true,
    storageConfigured: true,
    storagePublicEndpointConfigured: true,
    contentAssetRequireProvider: true,
    openAiKeyConfigured: true,
    productVisionKeyConfigured: true,
    productVisionModelConfigured: true,
    outboundProxyConfigured: false,
    outboundProxyHost: null,
    llmBaseUrlConfigured: true,
    llmKeyConfigured: true,
    llmModelIsLuna: true,
    digitalHumanConfigured: true,
    aivoMediaConfigured: true,
  })
  assert.equal(env.OPENAI_API_KEY, `$(touch ${marker})`)
  assert.equal(env.PRODUCT_VISION_API_KEY, 'quoted-vision-key')
  assert.equal(env.LLM_BASE_URL, 'https://llm.invalid/v1')
  assert.equal(env.LLM_API_KEY, 'quoted-llm-key')
  assert.equal(env.LLM_MODEL, 'gpt-5.6-luna')
  assert.equal(existsSync(marker), false)
})

test('shared provider readiness fails each production group closed without exposing source values', () => {
  const diagnosis = buildSharedProviderConfigDiagnosis({
    env: {},
    loadEnvFile(_path, targetEnv) {
      Object.assign(targetEnv, {
        APP_ENV: 'development',
        PHASE_ONE_ENABLED: 'false',
        DATABASE_URL: 'postgresql://app:private@db.private.invalid/aivoya',
        REDIS_URL: ' ',
        WEB_ORIGIN: '',
        S3_ENDPOINT: 'https://storage.private.invalid',
        S3_REGION: 'private-region',
        S3_ACCESS_KEY_ID: 'private-access',
        S3_SECRET_ACCESS_KEY: '',
        S3_BUCKET: 'private-bucket',
        DIGITAL_HUMAN_LLM_PROFILE_VERSION: 'private-profile',
        HEYGEN_API_KEY: 'private-heygen',
        HEYGEN_VOICE_ID: 'private-voice',
        HEYGEN_AVATAR_IMAGE_URL: ' ',
        HEYGEN_CDN_HOST_ALLOWLIST: 'private-cdn.invalid',
        AIVO_API_BASE_URL: 'https://aivo.private.invalid',
        AIVO_SERVICE_TOKEN: 'private-aivo-token',
        AIVO_PUBLIC_MEDIA_INPUT_HOSTS: '',
        AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS: 'private-output.invalid',
      })
    },
  })

  assert.deepEqual(diagnosis, {
    source: 'shared-provider-config',
    appEnvProduction: false,
    phaseOneEnabled: false,
    coreRuntimeConfigured: false,
    storageConfigured: false,
    storagePublicEndpointConfigured: false,
    contentAssetRequireProvider: false,
    openAiKeyConfigured: false,
    productVisionKeyConfigured: false,
    productVisionModelConfigured: false,
    outboundProxyConfigured: false,
    outboundProxyHost: null,
    llmBaseUrlConfigured: false,
    llmKeyConfigured: false,
    llmModelIsLuna: false,
    digitalHumanConfigured: false,
    aivoMediaConfigured: false,
  })
  assert.doesNotMatch(JSON.stringify(diagnosis), /private|token|secret|voice|bucket|region/u)
})

test('shared-provider-config CLI fails closed on a missing fixed dotenv file without exposing errors or values', () => {
  const result = spawnSync(process.execPath, [script, '--shared-provider-config'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      OPENAI_API_KEY: 'secret-openai-key',
      PRODUCT_VISION_API_KEY: 'secret-vision-key',
      PRODUCT_VISION_MODEL: 'secret-vision-model',
      PRODUCT_VISION_BASE_URL: 'https://secret-provider.example.invalid',
    },
  })

  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr, 'shared-provider-config unavailable\n')
  assert.doesNotMatch(result.stderr, /secret-openai-key|secret-vision-key|secret-vision-model|secret-provider\.example/u)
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
    contentAssetRequireProvider: false,
    openAiKeyConfigured: false,
    productVisionKeyConfigured: false,
    productVisionModelConfigured: false,
    outboundProxyConfigured: false,
    outboundProxyHost: null,
    llmBaseUrlConfigured: false,
    llmKeyConfigured: false,
    llmModelIsLuna: false,
    databaseTargetMatchesShared: false,
    redisTargetMatchesShared: false,
    bullmqPrefixMatchesShared: false,
    processCwdMatchesCurrentRelease: false,
    processReleaseMatchesCurrentRelease: false,
    commandTargetsCanonicalWorker: false,
    systemd: EMPTY_SYSTEMD_DIAGNOSIS,
    lifecycleCodes: [],
  })
  assert.equal(result.stderr, '')
})

test('systemd property parser returns a fixed safe nested diagnosis and fails closed', () => {
  assert.deepEqual(
    parseSystemdServiceProperties([
      'Restart=on-failure',
      'NRestarts=7',
      'Result=exit-code',
      'ExecMainCode=1',
      'ExecMainStatus=-2',
    ].join('\n')),
    {
      restartPolicyEnabled: true,
      nRestarts: 7,
      result: 'exit-code',
      execMainCode: 1,
      execMainStatus: -2,
    },
  )
  assert.deepEqual(
    parseSystemdServiceProperties([
      'Restart=no',
      'NRestarts=9007199254740992',
      'Result=not-allowlisted',
      'ExecMainCode=1.0',
      'ExecMainStatus=1e3',
    ].join('\n')),
    EMPTY_SYSTEMD_DIAGNOSIS,
  )
})

test('lifecycle parser accepts exact plain or top-level safe JSON codes only, sorted and bounded', () => {
  const journal = [
    'WORKER_STARTUP_FAILURE',
    'prefix WORKER_STARTUP_FAILURE',
    '{"message":"WORKER_STARTUP_FAILURE"}',
    '{"error":{"code":"PROCESS_UNCAUGHT_EXCEPTION"}}',
    '{"code":"WORKER_TERMINAL_FAILURE","message":"WORKER_STARTUP_FAILURE"}',
    '{"safeCode":"PROCESS_UNHANDLED_REJECTION","message":"opaque-token"}',
    '{"event":"worker.startup.failed","stage":"postgres","safeCode":"WORKER_POSTGRES_UNAVAILABLE"}',
    '{"event":"worker.startup.failed","stage":"bullmq","safeCode":"WORKER_BULLMQ_STARTUP_FAILED"}',
    '{"event":"worker.startup.failed","stage":"config","safeCode":"WORKER_CONFIG_INVALID"}',
    '{"event":"worker.startup.failed","stage":"roles","safeCode":"WORKER_ROLES_STARTUP_FAILED"}',
    '{"event":"worker.startup.failed","stage":"workload","safeCode":"WORKER_WORKLOAD_STARTUP_FAILED"}',
    '{"code":"UNKNOWN_CODE"}',
    'not-json',
  ].join('\n')
  assert.deepEqual(parseLifecycleCodes(Buffer.from(journal)), [
    { code: 'PROCESS_UNHANDLED_REJECTION', count: 1 },
    { code: 'WORKER_BULLMQ_STARTUP_FAILED', count: 1 },
    { code: 'WORKER_CONFIG_INVALID', count: 1 },
    { code: 'WORKER_POSTGRES_UNAVAILABLE', count: 1 },
    { code: 'WORKER_ROLES_STARTUP_FAILED', count: 1 },
    { code: 'WORKER_STARTUP_FAILURE', count: 1 },
    { code: 'WORKER_TERMINAL_FAILURE', count: 1 },
    { code: 'WORKER_WORKLOAD_STARTUP_FAILED', count: 1 },
  ])

  const bounded = Array.from({ length: 150 }, () => 'WORKER_STARTUP_FAILURE').join('\n')
  assert.deepEqual(parseLifecycleCodes(`${bounded}\n`), [
    { code: 'WORKER_STARTUP_FAILURE', count: 100 },
  ])
  assert.deepEqual(parseLifecycleCodes(Buffer.from('WORKER_STARTUP_FAILURE')), [
    { code: 'WORKER_STARTUP_FAILURE', count: 1 },
  ])
  assert.doesNotMatch(
    JSON.stringify(parseLifecycleCodes('{"message":"opaque-journal-token"}')),
    /opaque-journal-token/u,
  )
})

test('inactive diagnosis still collects fixed systemd and journal evidence without reading process files', () => {
  const calls = []
  const diagnosis = collectWorkerRuntimeDiagnosis({
    execFileSyncImpl(command, args, options) {
      calls.push({ command, args, options })
      if (args[0] === 'is-active') throw new Error('inactive')
      if (command === 'systemctl') {
        return [
          'Restart=always',
          'NRestarts=3',
          'Result=watchdog',
          'ExecMainCode=2',
          'ExecMainStatus=6',
        ].join('\n')
      }
      return '{"safeCode":"WORKER_STARTUP_FAILURE"}\n'
    },
    readFileSyncImpl() {
      throw new Error('inactive diagnosis must not read process files')
    },
  })

  assert.equal(diagnosis.serviceActive, false)
  assert.deepEqual(diagnosis.systemd, {
    restartPolicyEnabled: true,
    nRestarts: 3,
    result: 'watchdog',
    execMainCode: 2,
    execMainStatus: 6,
  })
  assert.deepEqual(diagnosis.lifecycleCodes, [{ code: 'WORKER_STARTUP_FAILURE', count: 1 }])
  assert.deepEqual(calls.map(({ command, args }) => [command, args]), [
    ['systemctl', ['is-active', '--quiet', 'aivoya-worker.service']],
    ['systemctl', ['show', '--property', 'Restart,NRestarts,Result,ExecMainCode,ExecMainStatus', 'aivoya-worker.service']],
    ['journalctl', ['-u', 'aivoya-worker.service', '-n', '100', '--no-pager', '-o', 'cat']],
  ])
  assert.equal(calls[1].options.timeout, 5000)
  assert.equal(calls[1].options.maxBuffer, 64 * 1024)
  assert.equal(calls[2].options.timeout, 5000)
  assert.equal(calls[2].options.maxBuffer, 64 * 1024)
})

test('systemd and journal command failures return safe empty evidence without exposing command output', () => {
  const diagnosis = collectWorkerRuntimeDiagnosis({
    execFileSyncImpl(command, args) {
      if (args[0] === 'is-active') throw new Error('inactive')
      throw new Error(`${command} opaque-url=https://secret.invalid token=secret-token`)
    },
    readFileSyncImpl() {
      throw new Error('inactive diagnosis must not read process files')
    },
  })

  assert.deepEqual(diagnosis.systemd, EMPTY_SYSTEMD_DIAGNOSIS)
  assert.deepEqual(diagnosis.lifecycleCodes, [])
  assert.doesNotMatch(JSON.stringify(diagnosis), /secret\.invalid|secret-token|opaque-url/u)
})
