import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

export const DIAGNOSTIC_SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'
export const MAX_DIAGNOSTIC_ROWS = 64

const UUID_RE = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/u
const SAFE_CODE_RE = /^[A-Z0-9_:-]+$/u
export class JobDiagnosticError extends Error {
  constructor(message = 'JOB_DIAGNOSTIC_FAILED') {
    super(message)
    this.name = 'JobDiagnosticError'
  }
}

export function parseDiagnosticInput(value) {
  let parsed = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      throw new JobDiagnosticError('DIAGNOSTIC_INPUT_INVALID')
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new JobDiagnosticError('DIAGNOSTIC_INPUT_INVALID')
  }
  const keys = Object.keys(parsed)
  if (keys.length !== 2 || !keys.includes('tenantId') || !keys.includes('jobId')) {
    throw new JobDiagnosticError('DIAGNOSTIC_INPUT_INVALID')
  }
  if (!isUuid(parsed.tenantId) || !isUuid(parsed.jobId)) {
    throw new JobDiagnosticError('DIAGNOSTIC_INPUT_INVALID')
  }
  return { tenantId: parsed.tenantId, jobId: parsed.jobId }
}

export function readDiagnosticInput({ argv = process.argv.slice(2), stdin } = {}) {
  if (argv.length !== 0) {
    if (argv.length !== 2) throw new JobDiagnosticError('DIAGNOSTIC_INPUT_INVALID')
    return parseDiagnosticInput({ tenantId: argv[0], jobId: argv[1] })
  }
  return parseDiagnosticInput(stdin ?? readStdin())
}

export async function diagnoseProductionJobWithPort(port, input, { requestId = randomUUID() } = {}) {
  const { tenantId, jobId } = parseDiagnosticInput(input)
  if (!isUuid(requestId)) throw new JobDiagnosticError('DIAGNOSTIC_INPUT_INVALID')

  await port.query(
    "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
    [tenantId, DIAGNOSTIC_SYSTEM_ACTOR_ID, requestId],
  )

  const jobs = await port.query(
    `SELECT status, generation, attempt_count, progress, error_code
     FROM public.background_jobs
     WHERE tenant_id = $1 AND id = $2
     LIMIT 1`,
    [tenantId, jobId],
  )
  if (jobs.rows.length !== 1) return emptyDiagnosis()

  const [outbox, attempts] = await Promise.all([
    port.query(
      `SELECT status, attempts, lease_owner, dispatched_at, last_error, created_at, id
       FROM public.outbox_events
       WHERE tenant_id = $1 AND background_job_id = $2
       ORDER BY created_at DESC, id DESC
       LIMIT ${MAX_DIAGNOSTIC_ROWS}`,
      [tenantId, jobId],
    ),
    port.query(
      `SELECT generation, attempt_number, outcome, error_code
       FROM public.job_attempts
       WHERE tenant_id = $1 AND background_job_id = $2
       ORDER BY generation ASC, attempt_number ASC
       LIMIT ${MAX_DIAGNOSTIC_ROWS}`,
      [tenantId, jobId],
    ),
  ])

  return buildDiagnosis(jobs.rows[0], outbox.rows, attempts.rows)
}

export async function diagnoseProductionJobWithClient(client, input, options = {}) {
  let transactionStarted = false
  try {
    await client.connect()
    await client.query('BEGIN READ ONLY')
    transactionStarted = true
    return await diagnoseProductionJobWithPort(client, input, options)
  } catch {
    throw new JobDiagnosticError()
  } finally {
    if (transactionStarted) await client.query('ROLLBACK').catch(() => undefined)
    await client.end().catch(() => undefined)
  }
}

export function classifyLastError(value) {
  if (typeof value !== 'string' || value.trim() === '') return 'NONE'
  const normalized = value.toLowerCase()
  if (/(?:permission|forbidden|unauthori[sz]ed|access denied)/u.test(normalized)) return 'PERMISSION_DENIED'
  if (/(?:queue|bullmq|redis|broker|connection refused|econnrefused|timeout)/u.test(normalized)) return 'QUEUE_UNAVAILABLE'
  if (/(?:binding|tenant mismatch|cross[- ]tenant|ownership mismatch)/u.test(normalized)) return 'BINDING_MISMATCH'
  if (/(?:envelope|payload|schema|validation|invalid (?:job|event)|contract)/u.test(normalized)) return 'ENVELOPE_INVALID'
  if (/(?:database|postgres|sqlstate|deadlock|serialization|constraint|duplicate|conflict)/u.test(normalized)) return 'DATABASE_CONFLICT'
  return 'OTHER_ERROR'
}

function buildDiagnosis(job, outboxRows, attemptRows) {
  const outbox = Array.isArray(outboxRows) ? outboxRows : []
  const attempts = Array.isArray(attemptRows) ? attemptRows : []
  const statuses = boundedTokens(outbox.map((row) => row.status))
  const outcomes = boundedTokens(attempts.map((row) => row.outcome))
  const errorCodes = boundedCodes(attempts.map((row) => row.error_code))
  const attemptsMax = outbox.length === 0
    ? null
    : Math.max(...outbox.map((row) => toNonNegativeInteger(row.attempts)))
  const lastError = outbox.find((row) => typeof row.last_error === 'string' && row.last_error.trim() !== '')?.last_error

  return {
    jobFound: true,
    status: safeToken(job.status),
    generation: toNullableInteger(job.generation),
    attemptCount: toNullableInteger(job.attempt_count),
    progress: toNullableInteger(job.progress),
    errorCode: safeErrorCode(job.error_code),
    outbox: {
      count: outbox.length,
      statuses,
      attemptsMax,
      claimed: outbox.some((row) => safeToken(row.status) === 'CLAIMED' || hasText(row.lease_owner)),
      dispatched: outbox.some((row) => safeToken(row.status) === 'DISPATCHED' || row.dispatched_at != null),
      lastErrorClass: classifyLastError(lastError),
    },
    attempts: {
      count: attempts.length,
      outcomes,
      errorCodes,
    },
  }
}

function emptyDiagnosis() {
  return {
    jobFound: false,
    status: null,
    generation: null,
    attemptCount: null,
    progress: null,
    errorCode: null,
    outbox: { count: 0, statuses: [], attemptsMax: null, claimed: false, dispatched: false, lastErrorClass: 'NONE' },
    attempts: { count: 0, outcomes: [], errorCodes: [] },
  }
}

function boundedTokens(values) {
  return Array.from(new Set(values.map(safeToken))).sort().slice(0, MAX_DIAGNOSTIC_ROWS)
}

function boundedCodes(values) {
  return Array.from(new Set(values.map(safeErrorCode).filter((value) => value !== null)))
    .sort()
    .slice(0, MAX_DIAGNOSTIC_ROWS)
}

function safeToken(value) {
  if (typeof value !== 'string') return 'OTHER_ERROR'
  const token = value.trim()
  return SAFE_CODE_RE.test(token) ? token : 'OTHER_ERROR'
}

function safeErrorCode(value) {
  if (value == null) return null
  return typeof value === 'string' && SAFE_CODE_RE.test(value) ? value : 'OTHER_ERROR'
}

function toNullableInteger(value) {
  return Number.isInteger(value) ? value : null
}

function toNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0 ? value : 0
}

function hasText(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value)
}

function readStdin() {
  try {
    return readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

function createDatabaseClient(databaseUrl) {
  const require = createRequire(resolve(process.cwd(), 'package.json'))
  const { Client } = require('pg')
  return new Client({ connectionString: databaseUrl })
}

export async function main() {
  const input = readDiagnosticInput()
  const databaseUrl = process.env.DATABASE_URL
  if (typeof databaseUrl !== 'string' || databaseUrl.trim() === '') {
    throw new JobDiagnosticError('DATABASE_URL_REQUIRED')
  }
  const client = createDatabaseClient(databaseUrl)
  const report = await diagnoseProductionJobWithClient(client, input)
  process.stdout.write(`${JSON.stringify(report)}\n`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    process.stderr.write('job diagnostic failed\n')
    process.exitCode = 1
  })
}
