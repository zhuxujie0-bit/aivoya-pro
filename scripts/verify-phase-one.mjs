import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const TERMINATION_GRACE_MS = 5_000
export const CLOSURE_DEADLINE_MS = 2_000
export const PHASE_ONE_ROOT_DIR = fileURLToPath(new URL('..', import.meta.url))

const SAFE_ENV_KEYS = Object.freeze([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'TMP',
  'TEMP',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'CI',
  'TERM',
  'COLORTERM',
  'FORCE_COLOR',
  'NO_COLOR',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'no_proxy',
  'DOCKER_HOST',
  'DOCKER_CONTEXT',
  'DOCKER_CONFIG',
  'DOCKER_CERT_PATH',
  'DOCKER_TLS_VERIFY',
  'TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE',
  'TESTCONTAINERS_HOST_OVERRIDE',
  'TESTCONTAINERS_RYUK_CONTAINER_PRIVILEGED',
  'TESTCONTAINERS_HUB_IMAGE_NAME_PREFIX',
  'PHASE_ONE_BASE_REF',
])

class PhaseOneStepError extends Error {
  constructor(stepName, reason) {
    super(`${stepName}: ${reason}`)
    this.name = 'PhaseOneStepError'
    this.stepName = stepName
    this.reason = reason
  }
}

function command(commandName, args, options = {}) {
  return Object.freeze({
    command: commandName,
    args: Object.freeze([...args]),
    ...(options.requireEmptyStdout ? { requireEmptyStdout: true } : {}),
  })
}

function step(name, timeoutMs, commands) {
  return Object.freeze({
    name,
    timeoutMs,
    commands: Object.freeze(commands),
  })
}

export function createPhaseOneSteps() {
  return Object.freeze([
    step('runtime', 60_000, [
      command('npm', ['run', 'verify:runtime']),
    ]),
    step('scope', 60_000, [
      command('npm', ['run', 'verify:phase-one:scope']),
    ]),
    step('security', 120_000, [
      command('npm', ['run', 'verify:phase-one:security']),
    ]),
    step('prisma', 120_000, [
      command('npm', ['run', 'db:validate']),
    ]),
    step('lint', 300_000, [
      command('npm', ['run', 'lint']),
    ]),
    step('typecheck', 420_000, [
      command('npm', ['run', 'typecheck']),
    ]),
    step('unit', 600_000, [
      command('npm', ['run', 'test']),
    ]),
    step('database-integration', 900_000, [
      command('npm', ['run', 'test:integration', '--workspace', '@aivoya/database']),
    ]),
    step('storage-integration', 900_000, [
      command('npm', [
        'run',
        'test:integration',
        '--workspace',
        '@aivoya/provider-sdk',
        '--',
        '--run',
        'src/storage/s3-object-storage-provider.integration.test.ts',
      ]),
      command('npm', [
        'run',
        'test:integration',
        '--workspace',
        '@aivoya/api',
        '--',
        '--run',
        'src/uploads/uploads.minio.e2e.test.ts',
      ]),
      command('npm', [
        'run',
        'test:integration',
        '--workspace',
        '@aivoya/worker',
        '--',
        '--run',
        'src/maintenance/upload-maintenance.integration.test.ts',
      ]),
    ]),
    step('api-e2e', 900_000, [
      command('npm', ['run', 'test:integration', '--workspace', '@aivoya/api']),
    ]),
    step('worker-recovery', 1_200_000, [
      command('npm', ['run', 'test:integration', '--workspace', '@aivoya/worker']),
    ]),
    step('build', 600_000, [
      command('npm', ['run', 'build']),
    ]),
    step('production', 180_000, [
      command('npm', ['run', 'verify:phase-one:production']),
    ]),
    step('clean-diff', 60_000, [
      command('git', ['diff', '--quiet']),
      command('git', ['diff', '--cached', '--quiet']),
      command(
        'git',
        ['status', '--porcelain', '--untracked-files=all', '--ignored=no'],
        { requireEmptyStdout: true },
      ),
    ]),
  ])
}

export function assertNode26(nodeVersion) {
  const match = /^v(\d+)(?:\.|$)/u.exec(nodeVersion)
  if (!match || Number(match[1]) !== 26) {
    throw new Error(`Node 26 required; received ${nodeVersion}`)
  }
}

export function createSafeVerificationEnv(sourceEnv = process.env) {
  const env = {}
  for (const key of SAFE_ENV_KEYS) {
    if (sourceEnv[key] !== undefined) env[key] = sourceEnv[key]
  }
  return {
    ...env,
    NODE_ENV: 'test',
    APP_ENV: 'test',
    GIT_OPTIONAL_LOCKS: '0',
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
  }
}

function formatSeconds(milliseconds) {
  return `${milliseconds / 1_000}s`
}

function defaultKillTree(child, signal, platform) {
  if (platform !== 'win32' && Number.isInteger(child.pid)) {
    process.kill(-child.pid, signal)
    return
  }
  child.kill(signal)
}

export function runStep(stepDefinition, {
  spawnImpl = spawn,
  cwd = PHASE_ONE_ROOT_DIR,
  env,
  sourceEnv = process.env,
  clock = { setTimeout, clearTimeout },
  signalSource = process,
  platform = process.platform,
  killTree = defaultKillTree,
} = {}) {
  const childEnv = env ?? createSafeVerificationEnv(sourceEnv)

  return new Promise((resolve, reject) => {
    let activeChild
    let commandIndex = 0
    let settled = false
    let timedOut = false
    let interruptedSignal
    let sentSigkill = false
    let timeoutTimer
    let graceTimer
    let closureTimer

    const clearTimers = () => {
      if (timeoutTimer !== undefined) clock.clearTimeout(timeoutTimer)
      if (graceTimer !== undefined) clock.clearTimeout(graceTimer)
      if (closureTimer !== undefined) clock.clearTimeout(closureTimer)
      timeoutTimer = undefined
      graceTimer = undefined
      closureTimer = undefined
    }

    const removeSignalListeners = () => {
      signalSource.removeListener('SIGINT', onSigint)
      signalSource.removeListener('SIGTERM', onSigterm)
    }

    const settle = (error) => {
      if (settled) return
      settled = true
      clearTimers()
      removeSignalListeners()
      if (error) reject(error)
      else resolve()
    }

    const terminationReason = (closureMissing = false) => {
      if (interruptedSignal) {
        const suffix = sentSigkill ? ` -> SIGKILL${closureMissing ? '; closure not reported' : ''}` : ''
        return `interrupted by ${interruptedSignal}${suffix}`
      }
      const suffix = sentSigkill
        ? ` (SIGTERM -> SIGKILL${closureMissing ? '; closure not reported' : ''})`
        : ''
      return `timed out after ${formatSeconds(stepDefinition.timeoutMs)}${suffix}`
    }

    const killActive = (signal) => {
      if (!activeChild) return
      try {
        killTree(activeChild, signal, platform)
      } catch {
        // A close/error event or the bounded closure deadline remains authoritative.
      }
    }

    const beginTermination = (signal, { timeout = false } = {}) => {
      if (settled || timedOut || interruptedSignal) return
      if (timeout) timedOut = true
      else interruptedSignal = signal
      if (timeoutTimer !== undefined) {
        clock.clearTimeout(timeoutTimer)
        timeoutTimer = undefined
      }
      killActive(signal)
      graceTimer = clock.setTimeout(() => {
        if (settled) return
        sentSigkill = true
        killActive('SIGKILL')
        closureTimer = clock.setTimeout(() => {
          settle(new PhaseOneStepError(stepDefinition.name, terminationReason(true)))
        }, CLOSURE_DEADLINE_MS)
      }, TERMINATION_GRACE_MS)
    }

    function onSigint() {
      beginTermination('SIGINT')
    }

    function onSigterm() {
      beginTermination('SIGTERM')
    }

    const launchNext = () => {
      if (settled || timedOut || interruptedSignal) return
      if (commandIndex >= stepDefinition.commands.length) {
        settle()
        return
      }

      const commandDefinition = stepDefinition.commands[commandIndex]
      commandIndex += 1
      let capturedStdout = ''
      const stdio = commandDefinition.requireEmptyStdout
        ? ['inherit', 'pipe', 'inherit']
        : 'inherit'

      try {
        activeChild = spawnImpl(commandDefinition.command, [...commandDefinition.args], {
          cwd,
          env: childEnv,
          stdio,
          shell: false,
          windowsHide: true,
          detached: platform !== 'win32',
        })
      } catch {
        settle(new PhaseOneStepError(
          stepDefinition.name,
          `could not spawn ${commandDefinition.command}`,
        ))
        return
      }

      if (commandDefinition.requireEmptyStdout && activeChild.stdout) {
        activeChild.stdout.on('data', (chunk) => {
          capturedStdout += String(chunk)
        })
      }

      activeChild.once('error', () => {
        if (timedOut || interruptedSignal) return
        settle(new PhaseOneStepError(
          stepDefinition.name,
          `could not spawn ${commandDefinition.command}`,
        ))
      })
      activeChild.once('close', (code, signal) => {
        if (settled) return
        activeChild = undefined
        if (timedOut || interruptedSignal) {
          settle(new PhaseOneStepError(stepDefinition.name, terminationReason()))
          return
        }
        if (code !== 0) {
          const reason = signal
            ? `terminated by ${signal}`
            : `exited with code ${code ?? 'unknown'}`
          settle(new PhaseOneStepError(stepDefinition.name, reason))
          return
        }
        if (commandDefinition.requireEmptyStdout && capturedStdout.trim() !== '') {
          settle(new PhaseOneStepError(stepDefinition.name, 'working tree is not clean'))
          return
        }
        launchNext()
      })
    }

    signalSource.on('SIGINT', onSigint)
    signalSource.on('SIGTERM', onSigterm)
    timeoutTimer = clock.setTimeout(
      () => beginTermination('SIGTERM', { timeout: true }),
      stepDefinition.timeoutMs,
    )
    launchNext()
  })
}

export async function verifyPhaseOne({
  steps = createPhaseOneSteps(),
  nodeVersion = process.version,
  runStepImpl = runStep,
  cwd = PHASE_ONE_ROOT_DIR,
  env = createSafeVerificationEnv(process.env),
  stdout = process.stdout,
  now = Date.now,
} = {}) {
  assertNode26(nodeVersion)

  for (const [index, stepDefinition] of steps.entries()) {
    stdout.write(
      `[phase-one] START ${String(index + 1).padStart(2, '0')}/${String(steps.length).padStart(2, '0')} ${stepDefinition.name} (timeout ${formatSeconds(stepDefinition.timeoutMs)})\n`,
    )
    const startedAt = now()
    try {
      await runStepImpl(stepDefinition, { cwd, env })
    } catch (error) {
      if (error instanceof PhaseOneStepError) throw error
      throw new PhaseOneStepError(stepDefinition.name, 'failed')
    }
    stdout.write(`[phase-one] PASS ${stepDefinition.name} (${Math.max(0, now() - startedAt)}ms)\n`)
  }

  return { stepCount: steps.length }
}

function formatCliFailure(error) {
  if (error instanceof PhaseOneStepError) return error.message
  if (error instanceof Error && error.message.startsWith('Node 26 required;')) {
    return `preflight: ${error.message}`
  }
  return 'verification failed'
}

export async function runPhaseOneCli({
  verifyImpl = verifyPhaseOne,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  try {
    const result = await verifyImpl()
    const stepCount = result?.stepCount ?? createPhaseOneSteps().length
    stdout.write(`[phase-one] PASS all ${stepCount} steps\n`)
    return 0
  } catch (error) {
    stderr.write(`[phase-one] FAIL ${formatCliFailure(error)}\n`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runPhaseOneCli()
}
