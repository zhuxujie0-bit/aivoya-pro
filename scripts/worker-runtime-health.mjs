import { collectWorkerRuntimeDiagnosis } from './diagnose-worker-runtime.mjs'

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

export function evaluateWorkerRuntimeDiagnosis(diagnosis) {
  const failedChecks = REQUIRED_RUNTIME_CHECKS.filter((name) => {
    if (name.startsWith('roles.')) return diagnosis.roles?.[name.slice('roles.'.length)] !== true
    return diagnosis?.[name] !== true
  })
  for (const role of ['processors', 'outbox', 'reconciler']) {
    if (diagnosis?.roles?.[role] !== true) failedChecks.push(`roles.${role}`)
  }
  return { ready: failedChecks.length === 0, failedChecks }
}

export function main() {
  const diagnosis = collectWorkerRuntimeDiagnosis()
  const result = evaluateWorkerRuntimeDiagnosis(diagnosis)
  process.stdout.write(`${JSON.stringify(result)}\n`)
  if (!result.ready) process.exitCode = 1
}

if (process.argv[1]?.endsWith('/worker-runtime-health.mjs')) main()
