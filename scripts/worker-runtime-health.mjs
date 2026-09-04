import { collectWorkerRuntimeDiagnosis } from './diagnose-worker-runtime.mjs'

export const WORKER_RESTART_STABILITY_WINDOW_MS = 6000

export const REQUIRED_RUNTIME_CHECKS = [
  'serviceActive',
  'databaseRoleIsWorker',
  'databaseTargetMatchesShared',
  'redisTargetMatchesShared',
  'bullmqPrefixMatchesShared',
  'processCwdMatchesCurrentRelease',
  'processReleaseMatchesCurrentRelease',
  'commandTargetsCanonicalWorker',
  'contentAssetRequireProvider',
  'openAiKeyConfigured',
  'llmBaseUrlConfigured',
  'llmKeyConfigured',
  'llmModelIsLuna',
]

function evaluateSystemdDiagnosis(systemd = {}) {
  const failedChecks = []
  if (systemd.restartPolicyEnabled !== true) failedChecks.push('systemdRestartPolicyEnabled')
  if (systemd.result !== 'success') failedChecks.push('systemdResult')
  if (systemd.execMainCode !== 0 || systemd.execMainStatus !== 0) {
    failedChecks.push('systemdExecMainStatus')
  }
  return failedChecks
}

export function evaluateWorkerRuntimeDiagnosis(diagnosis) {
  const failedChecks = REQUIRED_RUNTIME_CHECKS.filter((name) => {
    if (name.startsWith('roles.')) return diagnosis.roles?.[name.slice('roles.'.length)] !== true
    return diagnosis?.[name] !== true
  })
  for (const role of ['processors', 'outbox', 'reconciler']) {
    if (diagnosis?.roles?.[role] !== true) failedChecks.push(`roles.${role}`)
  }
  failedChecks.push(...evaluateSystemdDiagnosis(diagnosis?.systemd))
  return { ready: failedChecks.length === 0, failedChecks: [...new Set(failedChecks)] }
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

export async function checkStableWorkerRuntime({
  collectDiagnosis = collectWorkerRuntimeDiagnosis,
  wait = sleep,
} = {}) {
  let first
  try {
    first = await collectDiagnosis()
  } catch {
    first = {}
  }
  await wait(WORKER_RESTART_STABILITY_WINDOW_MS)
  let second
  try {
    second = await collectDiagnosis()
  } catch {
    second = {}
  }
  const firstResult = evaluateWorkerRuntimeDiagnosis(first)
  const secondResult = evaluateWorkerRuntimeDiagnosis(second)
  const failedChecks = [...new Set([...firstResult.failedChecks, ...secondResult.failedChecks])]
  if (!Number.isSafeInteger(first?.systemd?.nRestarts)
    || first.systemd.nRestarts < 0
    || !Number.isSafeInteger(second?.systemd?.nRestarts)
    || second.systemd.nRestarts < 0
    || first.systemd.nRestarts !== second?.systemd?.nRestarts) {
    failedChecks.push('systemdRestartCountStable')
  }
  return {
    ready: failedChecks.length === 0,
    failedChecks: [...new Set(failedChecks)],
    systemd: {
      nRestarts: Number.isSafeInteger(second?.systemd?.nRestarts)
        ? second.systemd.nRestarts
        : null,
      result: typeof second?.systemd?.result === 'string' ? second.systemd.result : 'UNKNOWN',
      execMainStatus: Number.isSafeInteger(second?.systemd?.execMainStatus)
        ? second.systemd.execMainStatus
        : null,
    },
  }
}

export async function main() {
  const result = await checkStableWorkerRuntime()
  process.stdout.write(`${JSON.stringify(result)}\n`)
  if (!result.ready) process.exitCode = 1
}

if (process.argv[1]?.endsWith('/worker-runtime-health.mjs')) await main()
