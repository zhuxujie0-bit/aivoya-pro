import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const WORKER_ROLE_NAMES = ['processors', 'outbox', 'reconciler']

export function parseDatabaseRole(value) {
  if (typeof value !== 'string' || value.trim() === '') return false
  try {
    const url = new URL(value)
    if (url.protocol !== 'postgresql:') return false
    return decodeURIComponent(url.username) === 'aivoya_worker'
  } catch {
    return false
  }
}

export function parseWorkerRoles(value) {
  const selected = new Set(
    (typeof value === 'string' ? value : '')
      .split(',')
      .map((role) => role.trim())
      .filter(Boolean),
  )
  return Object.fromEntries(WORKER_ROLE_NAMES.map((role) => [role, selected.has(role)]))
}

export function buildWorkerRuntimeDiagnosis({ serviceActive, env = process.env }) {
  return {
    serviceActive: serviceActive === true,
    databaseRoleIsWorker: parseDatabaseRole(env.DATABASE_URL),
    workerPasswordConfigured: typeof env.AIVOYA_WORKER_PASSWORD === 'string'
      && env.AIVOYA_WORKER_PASSWORD.trim().length > 0,
    roles: parseWorkerRoles(env.WORKER_ROLES),
    bullmqPrefixConfigured: typeof env.BULLMQ_PREFIX === 'string'
      && env.BULLMQ_PREFIX.trim().length > 0,
  }
}

export function readWorkerServiceActive() {
  try {
    execFileSync('systemctl', ['is-active', '--quiet', 'aivoya-worker.service'], {
      stdio: 'ignore',
    })
    return true
  } catch {
    return false
  }
}

export function main() {
  process.stdout.write(`${JSON.stringify(buildWorkerRuntimeDiagnosis({
    serviceActive: readWorkerServiceActive(),
  }))}\n`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
