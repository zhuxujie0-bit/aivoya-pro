import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import {
  CLOSURE_DEADLINE_MS,
  TERMINATION_GRACE_MS,
  assertNode24,
  createPhaseOneSteps,
  createSafeVerificationEnv,
  runPhaseOneCli,
  runStep,
  verifyPhaseOne,
} from './verify-phase-one.mjs'

const EXPECTED_STEPS = [
  {
    name: 'runtime',
    timeoutMs: 60_000,
    commands: [['npm', ['run', 'verify:runtime']]],
  },
  {
    name: 'scope',
    timeoutMs: 60_000,
    commands: [['npm', ['run', 'verify:phase-one:scope']]],
  },
  {
    name: 'security',
    timeoutMs: 120_000,
    commands: [['npm', ['run', 'verify:phase-one:security']]],
  },
  {
    name: 'prisma',
    timeoutMs: 120_000,
    commands: [['npm', ['run', 'db:validate']]],
  },
  {
    name: 'lint',
    timeoutMs: 300_000,
    commands: [['npm', ['run', 'lint']]],
  },
  {
    name: 'typecheck',
    timeoutMs: 420_000,
    commands: [['npm', ['run', 'typecheck']]],
  },
  {
    name: 'unit',
    timeoutMs: 600_000,
    commands: [['npm', ['run', 'test']]],
  },
  {
    name: 'database-integration',
    timeoutMs: 900_000,
    commands: [['npm', ['run', 'test:integration', '--workspace', '@aivoya/database']]],
  },
  {
    name: 'storage-integration',
    timeoutMs: 900_000,
    commands: [
      [
        'npm',
        [
          'run',
          'test:integration',
          '--workspace',
          '@aivoya/provider-sdk',
          '--',
          '--run',
          'src/storage/s3-object-storage-provider.integration.test.ts',
        ],
      ],
      [
        'npm',
        [
          'run',
          'test:integration',
          '--workspace',
          '@aivoya/api',
          '--',
          '--run',
          'src/uploads/uploads.minio.e2e.test.ts',
        ],
      ],
      [
        'npm',
        [
          'run',
          'test:integration',
          '--workspace',
          '@aivoya/worker',
          '--',
          '--run',
          'src/maintenance/upload-maintenance.integration.test.ts',
        ],
      ],
    ],
  },
  {
    name: 'api-e2e',
    timeoutMs: 900_000,
    commands: [['npm', ['run', 'test:integration', '--workspace', '@aivoya/api']]],
  },
  {
    name: 'worker-recovery',
    timeoutMs: 1_200_000,
    commands: [['npm', ['run', 'test:integration', '--workspace', '@aivoya/worker']]],
  },
  {
    name: 'build',
    timeoutMs: 600_000,
    commands: [['npm', ['run', 'build']]],
  },
  {
    name: 'production',
    timeoutMs: 180_000,
    commands: [['npm', ['run', 'verify:phase-one:production']]],
  },
  {
    name: 'clean-diff',
    timeoutMs: 60_000,
    commands: [
      ['git', ['diff', '--quiet']],
      ['git', ['diff', '--cached', '--quiet']],
      [
        'git',
        ['status', '--porcelain', '--untracked-files=all', '--ignored=no'],
        { requireEmptyStdout: true },
      ],
    ],
  },
]

class FakeClock {
  #nextId = 1
  #now = 0
  #timers = new Map()

  now = () => this.#now

  setTimeout = (callback, delayMs) => {
    const id = this.#nextId
    this.#nextId += 1
    this.#timers.set(id, { at: this.#now + delayMs, callback })
    return id
  }

  clearTimeout = (id) => {
    this.#timers.delete(id)
  }

  tick(delayMs) {
    const target = this.#now + delayMs
    while (true) {
      const next = [...this.#timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((left, right) => left[1].at - right[1].at || left[0] - right[0])[0]
      if (!next) break
      const [id, timer] = next
      this.#timers.delete(id)
      this.#now = timer.at
      timer.callback()
    }
    this.#now = target
  }

  get size() {
    return this.#timers.size
  }
}

function makeChild({ pid = 4321, withStdout = false } = {}) {
  const child = new EventEmitter()
  child.pid = pid
  if (withStdout) child.stdout = new EventEmitter()
  child.kill = () => true
  return child
}

function makeStep(timeoutMs = 100) {
  return Object.freeze({
    name: 'fixture',
    timeoutMs,
    commands: Object.freeze([
      Object.freeze({
        command: 'fixture-command',
        args: Object.freeze(['--fixture']),
      }),
    ]),
  })
}

test('declares the exact corrected 14-step inventory, commands, and timeouts', () => {
  const steps = createPhaseOneSteps()
  assert.deepEqual(
    steps.map((step) => ({
      name: step.name,
      timeoutMs: step.timeoutMs,
      commands: step.commands.map((command) => [
        command.command,
        [...command.args],
        ...(command.requireEmptyStdout ? [{ requireEmptyStdout: true }] : []),
      ]),
    })),
    EXPECTED_STEPS,
  )
  assert.deepEqual(steps.map((step) => step.name), [
    'runtime',
    'scope',
    'security',
    'prisma',
    'lint',
    'typecheck',
    'unit',
    'database-integration',
    'storage-integration',
    'api-e2e',
    'worker-recovery',
    'build',
    'production',
    'clean-diff',
  ])
  assert.equal(steps.at(-3).name, 'build')
  assert.equal(steps.at(-2).name, 'production')
  assert.equal(steps.at(-1).name, 'clean-diff')
})

test('freezes the complete manifest, command records, and argument arrays', () => {
  const steps = createPhaseOneSteps()
  assert.equal(Object.isFrozen(steps), true)
  for (const step of steps) {
    assert.equal(Object.isFrozen(step), true)
    assert.equal(Object.isFrozen(step.commands), true)
    for (const command of step.commands) {
      assert.equal(Object.isFrozen(command), true)
      assert.equal(Object.isFrozen(command.args), true)
    }
  }
  assert.throws(() => steps.push({}), TypeError)
  assert.throws(() => steps[0].commands[0].args.push('unsafe'), TypeError)
})

test('the clean-diff inventory is read-only and never cleans repository or Docker state', () => {
  const serialized = JSON.stringify(createPhaseOneSteps())
  assert.doesNotMatch(
    serialized,
    /git (?:clean|reset|checkout|stash)|docker.+(?:down|volume)|--volumes|-v/u,
  )
})

test('requires exactly Node 24 before invoking any step runner', async () => {
  for (const version of ['v23.11.0', 'v25.0.0', 'v26.4.0', 'invalid']) {
    let calls = 0
    assert.throws(() => assertNode24(version), /Node 24 required/u)
    await assert.rejects(
      verifyPhaseOne({
        nodeVersion: version,
        steps: createPhaseOneSteps().slice(0, 1),
        runStepImpl: async () => {
          calls += 1
        },
        stdout: { write() {} },
      }),
      /Node 24 required/u,
    )
    assert.equal(calls, 0)
  }
  assert.doesNotThrow(() => assertNode24('v24.9.1'))
})

test('awaits every step serially, including all Docker-heavy boundaries', async () => {
  const steps = createPhaseOneSteps()
  const calls = []
  let active = 0
  let maxActive = 0
  await verifyPhaseOne({
    nodeVersion: 'v24.9.1',
    steps,
    stdout: { write() {} },
    runStepImpl: async (step) => {
      calls.push(step.name)
      active += 1
      maxActive = Math.max(maxActive, active)
      await Promise.resolve()
      active -= 1
    },
  })
  assert.equal(maxActive, 1)
  assert.deepEqual(
    calls.filter((name) => [
      'database-integration',
      'storage-integration',
      'api-e2e',
      'worker-recovery',
    ].includes(name)),
    [
      'database-integration',
      'storage-integration',
      'api-e2e',
      'worker-recovery',
    ],
  )
})

test('stops at the first failure and the CLI reports only the failing step', async () => {
  const calls = []
  const output = []
  const steps = createPhaseOneSteps().slice(0, 5)
  const verifyImpl = () => verifyPhaseOne({
    nodeVersion: 'v24.1.0',
    steps,
    stdout: { write(value) { output.push(value) } },
    runStepImpl: async (step) => {
      calls.push(step.name)
      if (step.name === 'security') throw new Error('ambient-secret-value')
    },
  })
  const exitCode = await runPhaseOneCli({
    verifyImpl,
    stdout: { write(value) { output.push(value) } },
    stderr: { write(value) { output.push(value) } },
  })
  assert.equal(exitCode, 1)
  assert.deepEqual(calls, ['runtime', 'scope', 'security'])
  assert.match(output.join(''), /\[phase-one\] FAIL security: failed/u)
  assert.doesNotMatch(output.join(''), /ambient-secret-value/u)
  assert.doesNotMatch(output.join(''), /PASS all/u)
})

test('constructs a fresh positive-allowlist environment and strips credentials and redirections', () => {
  const source = {
    PATH: '/safe/node24/bin',
    HOME: '/safe/home',
    HTTPS_PROXY: 'http://safe-proxy.invalid',
    DOCKER_HOST: 'unix:///safe/docker.sock',
    TESTCONTAINERS_HOST_OVERRIDE: 'safe-host',
    PHASE_ONE_BASE_REF: 'safe-base',
    NODE_ENV: 'production',
    APP_ENV: 'production',
    NODE_OPTIONS: '--require /unsafe/inject.cjs',
    NODE_PATH: '/unsafe/modules',
    GIT_DIR: '/unsafe/repo',
    GIT_WORK_TREE: '/unsafe/tree',
    GIT_INDEX_FILE: '/unsafe/index',
    npm_config_token: 'unsafe-npm-token',
    NPM_TOKEN: 'unsafe-npm-token',
    DATABASE_URL: 'postgresql://unsafe',
    DATABASE_PASSWORD: 'unsafe-database-password',
    REDIS_URL: 'redis://unsafe',
    S3_SECRET_ACCESS_KEY: 'unsafe-s3-secret',
    LLM_API_KEY: 'unsafe-llm-key',
    SENTRY_DSN: 'https://unsafe',
    MINIO_ROOT_PASSWORD: 'unsafe-minio-password',
    AIVOYA_FAULT_POINT: 'unsafe-fault-point',
  }
  const result = createSafeVerificationEnv(source)
  assert.notEqual(result, source)
  assert.equal(result.PATH, source.PATH)
  assert.equal(result.HOME, source.HOME)
  assert.equal(result.HTTPS_PROXY, source.HTTPS_PROXY)
  assert.equal(result.DOCKER_HOST, source.DOCKER_HOST)
  assert.equal(result.TESTCONTAINERS_HOST_OVERRIDE, source.TESTCONTAINERS_HOST_OVERRIDE)
  assert.equal(result.PHASE_ONE_BASE_REF, source.PHASE_ONE_BASE_REF)
  assert.equal(result.NODE_ENV, 'test')
  assert.equal(result.APP_ENV, 'test')
  assert.equal(result.GIT_OPTIONAL_LOCKS, '0')
  assert.equal(result.npm_config_update_notifier, 'false')
  assert.equal(result.npm_config_fund, 'false')
  assert.equal(result.npm_config_audit, 'false')
  for (const key of [
    'NODE_OPTIONS',
    'NODE_PATH',
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'npm_config_token',
    'NPM_TOKEN',
    'DATABASE_URL',
    'DATABASE_PASSWORD',
    'REDIS_URL',
    'S3_SECRET_ACCESS_KEY',
    'LLM_API_KEY',
    'SENTRY_DSN',
    'MINIO_ROOT_PASSWORD',
    'AIVOYA_FAULT_POINT',
  ]) {
    assert.equal(result[key], undefined, key)
  }
})

test('spawns with argument arrays, shell disabled, injected cwd, and a fresh safe environment', async () => {
  const child = makeChild()
  const calls = []
  const sourceEnv = { PATH: '/safe/bin', DATABASE_URL: 'postgresql://unsafe' }
  const promise = runStep(makeStep(), {
    cwd: '/safe/repository',
    sourceEnv,
    spawnImpl(command, args, options) {
      calls.push({ command, args, options })
      return child
    },
  })
  child.emit('close', 0, null)
  await promise
  assert.equal(calls.length, 1)
  assert.equal(Array.isArray(calls[0].args), true)
  assert.deepEqual(calls[0].args, ['--fixture'])
  assert.equal(calls[0].options.shell, false)
  assert.equal(calls[0].options.cwd, '/safe/repository')
  assert.equal(calls[0].options.stdio, 'inherit')
  assert.equal(calls[0].options.windowsHide, true)
  assert.equal(calls[0].options.detached, process.platform !== 'win32')
  assert.notEqual(calls[0].options.env, sourceEnv)
  assert.equal(calls[0].options.env.PATH, '/safe/bin')
  assert.equal(calls[0].options.env.DATABASE_URL, undefined)
})

test('times out with one SIGTERM, then one SIGKILL after five seconds', async () => {
  const clock = new FakeClock()
  const child = makeChild()
  const signals = []
  const promise = runStep(makeStep(100), {
    clock,
    spawnImpl: () => child,
    killTree(_child, signal) {
      signals.push(signal)
    },
  })
  clock.tick(100)
  assert.deepEqual(signals, ['SIGTERM'])
  clock.tick(TERMINATION_GRACE_MS)
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL'])
  child.emit('close', 0, null)
  await assert.rejects(promise, /timed out after 0\.1s \(SIGTERM -> SIGKILL\)/u)
  assert.equal(clock.size, 0)
})

test('a timed-out child that closes during grace fails without SIGKILL', async () => {
  const clock = new FakeClock()
  const child = makeChild()
  const signals = []
  const promise = runStep(makeStep(100), {
    clock,
    spawnImpl: () => child,
    killTree(_child, signal) {
      signals.push(signal)
    },
  })
  clock.tick(100)
  child.emit('close', 0, null)
  await assert.rejects(promise, /timed out after 0\.1s/u)
  clock.tick(TERMINATION_GRACE_MS + CLOSURE_DEADLINE_MS)
  assert.deepEqual(signals, ['SIGTERM'])
  assert.equal(clock.size, 0)
})

test('a child error after timeout preserves timeout teardown through the closure deadline', async () => {
  const clock = new FakeClock()
  const child = makeChild()
  const signals = []
  const promise = runStep(makeStep(100), {
    clock,
    spawnImpl: () => child,
    killTree(_child, signal) {
      signals.push(signal)
    },
  })
  const rejected = assert.rejects(
    promise,
    /timed out after 0\.1s \(SIGTERM -> SIGKILL; closure not reported\)/u,
  )
  clock.tick(100)
  child.emit('error', new Error('error emitted during timeout teardown'))
  await Promise.resolve()
  assert.deepEqual(signals, ['SIGTERM'])
  clock.tick(TERMINATION_GRACE_MS)
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL'])
  clock.tick(CLOSURE_DEADLINE_MS)
  await rejected
  assert.equal(clock.size, 0)
})

test('a nonzero close clears the timeout and never sends a later signal', async () => {
  const clock = new FakeClock()
  const child = makeChild()
  const signals = []
  const promise = runStep(makeStep(100), {
    clock,
    spawnImpl: () => child,
    killTree(_child, signal) {
      signals.push(signal)
    },
  })
  child.emit('close', 7, null)
  await assert.rejects(promise, /exited with code 7/u)
  clock.tick(100 + TERMINATION_GRACE_MS + CLOSURE_DEADLINE_MS)
  assert.deepEqual(signals, [])
  assert.equal(clock.size, 0)
})

test('error followed by close settles once as a stable spawn failure', async () => {
  const clock = new FakeClock()
  const child = makeChild()
  const promise = runStep(makeStep(), {
    clock,
    spawnImpl: () => child,
  })
  child.emit('error', new Error('unsafe operating-system detail'))
  child.emit('close', 1, null)
  await assert.rejects(promise, /could not spawn fixture-command/u)
  assert.equal(clock.size, 0)
})

test('rejects after the post-SIGKILL closure deadline when close never arrives', async () => {
  const clock = new FakeClock()
  const child = makeChild()
  const signals = []
  const promise = runStep(makeStep(100), {
    clock,
    spawnImpl: () => child,
    killTree(_child, signal) {
      signals.push(signal)
    },
  })
  clock.tick(100)
  clock.tick(TERMINATION_GRACE_MS)
  clock.tick(CLOSURE_DEADLINE_MS)
  await assert.rejects(promise, /timed out after 0\.1s \(SIGTERM -> SIGKILL; closure not reported\)/u)
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL'])
  assert.equal(clock.size, 0)
})

test('forwards parent interruption, removes listeners, and starts no later step', async () => {
  const signalSource = new EventEmitter()
  const child = makeChild()
  const signals = []
  const first = makeStep(1_000)
  const second = Object.freeze({ ...makeStep(1_000), name: 'later' })
  const spawned = []
  const verification = verifyPhaseOne({
    nodeVersion: 'v24.1.0',
    steps: [first, second],
    stdout: { write() {} },
    runStepImpl: (step) => {
      spawned.push(step.name)
      return runStep(step, {
        signalSource,
        spawnImpl: () => child,
        killTree(_child, signal) {
          signals.push(signal)
        },
      })
    },
  })
  assert.equal(signalSource.listenerCount('SIGINT'), 1)
  assert.equal(signalSource.listenerCount('SIGTERM'), 1)
  signalSource.emit('SIGINT')
  child.emit('close', null, 'SIGINT')
  await assert.rejects(verification, /interrupted by SIGINT/u)
  assert.deepEqual(signals, ['SIGINT'])
  assert.deepEqual(spawned, ['fixture'])
  assert.equal(signalSource.listenerCount('SIGINT'), 0)
  assert.equal(signalSource.listenerCount('SIGTERM'), 0)
})

test('reports parent SIGTERM as interruption rather than a step timeout', async () => {
  const signalSource = new EventEmitter()
  const child = makeChild()
  const signals = []
  const promise = runStep(makeStep(1_000), {
    signalSource,
    spawnImpl: () => child,
    killTree(_child, signal) {
      signals.push(signal)
    },
  })
  signalSource.emit('SIGTERM')
  child.emit('close', null, 'SIGTERM')
  await assert.rejects(promise, /interrupted by SIGTERM/u)
  assert.deepEqual(signals, ['SIGTERM'])
  assert.equal(signalSource.listenerCount('SIGINT'), 0)
  assert.equal(signalSource.listenerCount('SIGTERM'), 0)
})

test('a child error after parent SIGTERM preserves interruption teardown through closure deadline', async () => {
  const clock = new FakeClock()
  const signalSource = new EventEmitter()
  const child = makeChild()
  const signals = []
  const promise = runStep(makeStep(1_000), {
    clock,
    signalSource,
    spawnImpl: () => child,
    killTree(_child, signal) {
      signals.push(signal)
    },
  })
  const rejected = assert.rejects(
    promise,
    /interrupted by SIGTERM -> SIGKILL; closure not reported/u,
  )
  signalSource.emit('SIGTERM')
  child.emit('error', new Error('error emitted during interruption teardown'))
  await Promise.resolve()
  assert.deepEqual(signals, ['SIGTERM'])
  clock.tick(TERMINATION_GRACE_MS)
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL'])
  clock.tick(CLOSURE_DEADLINE_MS)
  await rejected
  assert.equal(signalSource.listenerCount('SIGINT'), 0)
  assert.equal(signalSource.listenerCount('SIGTERM'), 0)
  assert.equal(clock.size, 0)
})

test('runs subcommands serially and rejects non-empty clean status without leaking paths', async () => {
  const cleanStep = createPhaseOneSteps().at(-1)
  const calls = []
  const children = []
  const promise = runStep(cleanStep, {
    spawnImpl(command, args, options) {
      calls.push({ command, args, options })
      const child = makeChild({ withStdout: options.stdio !== 'inherit' })
      children.push(child)
      return child
    },
  })
  assert.equal(children.length, 1)
  children[0].emit('close', 0, null)
  await Promise.resolve()
  assert.equal(children.length, 2)
  children[1].emit('close', 0, null)
  await Promise.resolve()
  assert.equal(children.length, 3)
  children[2].stdout.emit('data', '?? unsafe-untracked-secret.txt\n')
  children[2].emit('close', 0, null)
  await assert.rejects(promise, (error) => {
    assert.match(error.message, /working tree is not clean/u)
    assert.doesNotMatch(error.message, /unsafe-untracked-secret/u)
    return true
  })
  assert.deepEqual(
    calls.map(({ command, args }) => [command, args]),
    EXPECTED_STEPS.at(-1).commands.map(([command, args]) => [command, args]),
  )
  assert.equal(calls[2].options.shell, false)
})

test('prints stable start/pass output and one final success line', async () => {
  const output = []
  let now = 1_000
  const exitCode = await runPhaseOneCli({
    verifyImpl: () => verifyPhaseOne({
      nodeVersion: 'v24.1.0',
      steps: createPhaseOneSteps().slice(0, 2),
      stdout: { write(value) { output.push(value) } },
      now: () => {
        now += 25
        return now
      },
      runStepImpl: async () => undefined,
    }),
    stdout: { write(value) { output.push(value) } },
    stderr: { write(value) { output.push(value) } },
  })
  assert.equal(exitCode, 0)
  assert.match(output.join(''), /\[phase-one\] START 01\/02 runtime \(timeout 60s\)/u)
  assert.match(output.join(''), /\[phase-one\] PASS runtime \(25ms\)/u)
  assert.match(output.join(''), /\[phase-one\] PASS all 2 steps/u)
  assert.doesNotMatch(output.join(''), /\[phase-one\] FAIL/u)
})

test('root package exposes the one-command gate and includes every script test in unit coverage', async () => {
  const packageJson = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  )
  assert.equal(packageJson.scripts['verify:phase-one'], 'node scripts/verify-phase-one.mjs')
  assert.equal(
    packageJson.scripts.test,
    'npm run test:scripts && npm run test --workspaces --if-present',
  )
})

test('root README documents backend-only prerequisites, serial acceptance, and focused debugging', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  assert.match(readme, /^## Phase 1 backend verification$/mu)
  assert.match(readme, /export PATH=\/opt\/homebrew\/opt\/node@24\/bin:\$PATH/u)
  assert.match(readme, /npm run verify:runtime/u)
  assert.match(readme, /npm run verify:phase-one/u)
  assert.match(readme, /Node 24 and npm 11/u)
  assert.match(readme, /running Docker daemon/u)
  assert.match(readme, /serially/u)
  assert.match(readme, /first failure/u)
  assert.match(readme, /verify:phase-one:production.*after.*build/us)
  assert.match(readme, /git status --short/u)
  assert.match(
    readme,
    /npm run test:integration --workspace @aivoya\/provider-sdk -- --run src\/storage\/s3-object-storage-provider\.integration\.test\.ts/u,
  )
  assert.match(readme, /npm run test:integration --workspace @aivoya\/database/u)
  assert.match(readme, /npm run test:integration --workspace @aivoya\/api/u)
  assert.match(readme, /npm run test:integration --workspace @aivoya\/worker/u)
})
