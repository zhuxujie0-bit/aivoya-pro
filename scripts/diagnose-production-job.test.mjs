import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DIAGNOSTIC_SYSTEM_ACTOR_ID,
  MAX_DIAGNOSTIC_ROWS,
  diagnoseProductionJobWithClient,
  diagnoseProductionJobWithPort,
  parseDiagnosticInput,
  readDiagnosticInput,
} from './diagnose-production-job.mjs'

const TENANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const JOB_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const REQUEST_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

function validInput() {
  return { tenantId: TENANT_ID, jobId: JOB_ID }
}

test('diagnostic input accepts strict JSON stdin and exactly two argv UUIDs', () => {
  assert.deepEqual(parseDiagnosticInput(JSON.stringify(validInput())), validInput())
  assert.deepEqual(readDiagnosticInput({ argv: [TENANT_ID, JOB_ID], stdin: '' }), validInput())
  assert.deepEqual(readDiagnosticInput({ argv: [], stdin: `${JSON.stringify(validInput())}\n` }), validInput())
})

test('diagnostic input rejects malformed UUIDs, missing values, and extra fields without echoing values', () => {
  const cases = [
    { tenantId: 'not-a-tenant', jobId: JOB_ID },
    { tenantId: TENANT_ID, jobId: 'not-a-job' },
    { tenantId: TENANT_ID },
    { tenantId: TENANT_ID, jobId: JOB_ID, secret: 'do-not-echo' },
  ]
  for (const value of cases) {
    assert.throws(
      () => parseDiagnosticInput(value),
      (error) => error instanceof Error && error.message === 'DIAGNOSTIC_INPUT_INVALID'
        && !String(error).includes('do-not-echo'),
    )
  }
  assert.throws(
    () => readDiagnosticInput({ argv: [TENANT_ID], stdin: '' }),
    (error) => error instanceof Error && error.message === 'DIAGNOSTIC_INPUT_INVALID',
  )
})

test('diagnosis sets tenant system context before any exact-job query and binds both UUIDs', async () => {
  const calls = []
  const port = {
    async query(sql, values) {
      calls.push({ sql, values })
      if (sql.includes('FROM public.background_jobs')) {
        return { rows: [{ status: 'ACCEPTED', generation: 2, attempt_count: 1, progress: 37, error_code: null }] }
      }
      if (sql.includes('FROM public.outbox_events')) return { rows: [] }
      if (sql.includes('FROM public.job_attempts')) return { rows: [] }
      return { rows: [] }
    },
  }

  const report = await diagnoseProductionJobWithPort(port, validInput(), { requestId: REQUEST_ID })

  assert.equal(calls[0].sql, "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)")
  assert.deepEqual(calls[0].values, [TENANT_ID, DIAGNOSTIC_SYSTEM_ACTOR_ID, REQUEST_ID])
  assert.deepEqual(calls[1].values, [TENANT_ID, JOB_ID])
  assert.ok(calls[0].sql.indexOf('set_config') < calls[1].sql.indexOf('FROM'))
  assert.deepEqual(report, {
    jobFound: true,
    status: 'ACCEPTED',
    generation: 2,
    attemptCount: 1,
    progress: 37,
    errorCode: null,
    outbox: { count: 0, statuses: [], attemptsMax: null, claimed: false, dispatched: false, lastErrorClass: 'NONE' },
    attempts: { count: 0, outcomes: [], errorCodes: [] },
  })
  for (const { sql, values } of calls.slice(1)) {
    assert.match(sql, /\$1/u)
    assert.match(sql, /\$2/u)
    assert.deepEqual(values, [TENANT_ID, JOB_ID])
    assert.doesNotMatch(sql, /(?:input|result|internal_payload|public_payload|error_message)/iu)
  }
})

test('diagnosis is fixed-shape, bounded, sorted, and redacts raw error and secret values', async () => {
  const secret = 'postgres://user:password@private.example/raw-secret'
  const rows = Array.from({ length: MAX_DIAGNOSTIC_ROWS + 10 }, (_, index) => ({
    status: index % 2 === 0 ? 'CLAIMED' : `status-${index}`,
    attempts: index,
    lease_owner: index === 0 ? 'worker-secret' : null,
    dispatched_at: index === 1 ? new Date() : null,
    last_error: index === 0 ? secret : 'permission denied for queue',
    created_at: new Date(Date.now() - index * 1000),
    id: `${String(index).padStart(2, '0')}`,
  }))
  const attemptRows = Array.from({ length: MAX_DIAGNOSTIC_ROWS + 10 }, (_, index) => ({
    outcome: index % 2 === 0 ? 'RETRY' : 'SUCCEEDED',
    error_code: index === 0 ? secret : index % 3 === 0 ? 'DATABASE_CONFLICT' : 'INVALID-RAW',
    generation: 0,
    attempt_number: index + 1,
  }))
  const port = {
    async query(sql) {
      if (sql.includes('FROM public.background_jobs')) {
        return {
          rows: [{
            status: 'RUNNING',
            generation: 3,
            attempt_count: 99,
            progress: 88,
            error_code: secret,
          }],
        }
      }
      if (sql.includes('FROM public.outbox_events')) return { rows }
      if (sql.includes('FROM public.job_attempts')) return { rows: attemptRows }
      return { rows: [] }
    },
  }

  const report = await diagnoseProductionJobWithPort(port, validInput(), { requestId: REQUEST_ID })
  assert.deepEqual(Object.keys(report), ['jobFound', 'status', 'generation', 'attemptCount', 'progress', 'errorCode', 'outbox', 'attempts'])
  assert.deepEqual(Object.keys(report.outbox), ['count', 'statuses', 'attemptsMax', 'claimed', 'dispatched', 'lastErrorClass'])
  assert.deepEqual(Object.keys(report.attempts), ['count', 'outcomes', 'errorCodes'])
  assert.equal(report.errorCode, 'OTHER_ERROR')
  assert.equal(report.outbox.count, MAX_DIAGNOSTIC_ROWS + 10)
  assert.ok(report.outbox.statuses.length <= MAX_DIAGNOSTIC_ROWS)
  assert.deepEqual(report.outbox.statuses, [...report.outbox.statuses].sort())
  assert.equal(report.outbox.attemptsMax, MAX_DIAGNOSTIC_ROWS + 9)
  assert.equal(report.outbox.claimed, true)
  assert.equal(report.outbox.dispatched, true)
  assert.equal(report.outbox.lastErrorClass, 'DATABASE_CONFLICT')
  assert.equal(report.attempts.count, MAX_DIAGNOSTIC_ROWS + 10)
  assert.equal(report.attempts.outcomes.length, 2)
  assert.deepEqual(report.attempts.outcomes, ['RETRY', 'SUCCEEDED'])
  assert.deepEqual(report.attempts.errorCodes, ['DATABASE_CONFLICT', 'INVALID-RAW', 'OTHER_ERROR'])
  assert.doesNotMatch(JSON.stringify(report), /postgres|password|private\.example|worker-secret|raw-secret/iu)
})

test('not-found is closed and does not query child records', async () => {
  const calls = []
  const port = {
    async query(sql, values) {
      calls.push({ sql, values })
      if (sql.includes('set_config')) return { rows: [] }
      if (sql.includes('FROM public.background_jobs')) return { rows: [] }
      throw new Error('child query must not run')
    },
  }
  await assert.doesNotReject(async () => {
    const report = await diagnoseProductionJobWithPort(port, validInput(), { requestId: REQUEST_ID })
    assert.deepEqual(report, {
      jobFound: false,
      status: null,
      generation: null,
      attemptCount: null,
      progress: null,
      errorCode: null,
      outbox: { count: 0, statuses: [], attemptsMax: null, claimed: false, dispatched: false, lastErrorClass: 'NONE' },
      attempts: { count: 0, outcomes: [], errorCodes: [] },
    })
  })
  assert.equal(calls.length, 2)
})

test('client wrapper begins READ ONLY, rolls back, and closes on success', async () => {
  const calls = []
  let connected = false
  const client = {
    async query(sql, values) {
      if (!connected) throw new Error('NOT_CONNECTED')
      calls.push({ sql, values })
      if (sql === 'BEGIN READ ONLY') return { rows: [] }
      if (sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes('FROM public.background_jobs')) return { rows: [{ status: 'SUCCEEDED', generation: 0, attempt_count: 1, progress: 100, error_code: 'OK' }] }
      return { rows: [] }
    },
    async connect() { calls.push({ sql: 'CONNECT' }); connected = true },
    async end() { calls.push({ sql: 'END' }) },
  }
  const report = await diagnoseProductionJobWithClient(client, validInput(), { requestId: REQUEST_ID })
  assert.equal(report.status, 'SUCCEEDED')
  assert.equal(calls[0].sql, 'CONNECT')
  assert.equal(calls[1].sql, 'BEGIN READ ONLY')
  assert.equal(calls.at(-1).sql, 'END')
  assert.equal(calls.at(-2).sql, 'ROLLBACK')
})

test('client wrapper fails closed, rolls back, closes, and does not expose a database error', async () => {
  const calls = []
  let connected = false
  const secret = 'password=do-not-echo'
  const client = {
    async query(sql) {
      if (!connected) throw new Error('NOT_CONNECTED')
      calls.push(sql)
      if (sql === 'BEGIN READ ONLY') return { rows: [] }
      if (sql === 'ROLLBACK') return { rows: [] }
      throw new Error(secret)
    },
    async connect() { calls.push('CONNECT'); connected = true },
    async end() { calls.push('END') },
  }
  await assert.rejects(
    () => diagnoseProductionJobWithClient(client, validInput(), { requestId: REQUEST_ID }),
    (error) => error instanceof Error && error.message === 'JOB_DIAGNOSTIC_FAILED' && !String(error).includes(secret),
  )
  assert.equal(calls[0], 'CONNECT')
  assert.equal(calls[1], 'BEGIN READ ONLY')
  assert.equal(calls.at(-2), 'ROLLBACK')
  assert.equal(calls.at(-1), 'END')
})

test('client wrapper closes after connect failure without attempting rollback or exposing the connection error', async () => {
  const calls = []
  const secret = 'postgres://user:password@private.example/unreachable'
  const client = {
    async connect() {
      calls.push('CONNECT')
      throw new Error(secret)
    },
    async query(sql) {
      calls.push(sql)
      throw new Error('query must not run')
    },
    async end() { calls.push('END') },
  }
  await assert.rejects(
    () => diagnoseProductionJobWithClient(client, validInput(), { requestId: REQUEST_ID }),
    (error) => error instanceof Error && error.message === 'JOB_DIAGNOSTIC_FAILED'
      && !String(error).includes(secret),
  )
  assert.deepEqual(calls, ['CONNECT', 'END'])
})

test('client wrapper does not rollback when BEGIN READ ONLY fails, but always closes', async () => {
  const calls = []
  const client = {
    async connect() { calls.push('CONNECT') },
    async query(sql) {
      calls.push(sql)
      if (sql === 'BEGIN READ ONLY') throw new Error('BEGIN failed')
      throw new Error('unexpected query')
    },
    async end() { calls.push('END') },
  }
  await assert.rejects(
    () => diagnoseProductionJobWithClient(client, validInput(), { requestId: REQUEST_ID }),
    (error) => error instanceof Error && error.message === 'JOB_DIAGNOSTIC_FAILED',
  )
  assert.deepEqual(calls, ['CONNECT', 'BEGIN READ ONLY', 'END'])
})
