import assert from 'node:assert/strict'
import test from 'node:test'
import { createPostgresHealthCheck, waitUntilHealthy } from './wait-for-infra.mjs'

test('retries until every check succeeds', async () => {
  let attempts = 0

  await waitUntilHealthy([
    {
      name: 'flaky',
      run: async () => {
        attempts += 1
        if (attempts < 3) throw new Error('not ready')
      },
    },
  ], { timeoutMs: 100, intervalMs: 1 })

  assert.equal(attempts, 3)
})

test('reports failed dependency names at the deadline', async () => {
  await assert.rejects(
    waitUntilHealthy([
      { name: 'postgres', run: async () => { throw new Error('refused') } },
    ], { timeoutMs: 5, intervalMs: 1 }),
    /postgres/,
  )
})

test('rejects a never-settling check within the global timeout', async () => {
  const startedAt = performance.now()

  await assert.rejects(
    waitUntilHealthy([
      { name: 'stalled', run: () => new Promise(() => {}) },
    ], { timeoutMs: 20, intervalMs: 1 }),
    /stalled/,
  )

  assert.ok(performance.now() - startedAt < 100)
})

test('rejects invalid wait timeout and interval options', async () => {
  await assert.rejects(waitUntilHealthy([], { timeoutMs: 0 }), /timeoutMs/)
  await assert.rejects(waitUntilHealthy([], { timeoutMs: -1 }), /timeoutMs/)
  await assert.rejects(waitUntilHealthy([], { timeoutMs: Number.NaN }), /timeoutMs/)
  await assert.rejects(waitUntilHealthy([], { intervalMs: 0 }), /intervalMs/)
  await assert.rejects(waitUntilHealthy([], { intervalMs: -1 }), /intervalMs/)
  await assert.rejects(waitUntilHealthy([], { intervalMs: Number.NaN }), /intervalMs/)
})

test('postgres health check accepts only a PostgreSQL 16 server from DATABASE_URL', async () => {
  const calls = []
  const check = createPostgresHealthCheck({
    databaseUrl: 'postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya',
    createClient: (options) => ({
      connect: async () => { calls.push(['connect']) },
      query: async (query) => {
        calls.push(['query', query])
        return { rows: [{ server_version_num: '160003' }] }
      },
      end: async () => { calls.push(['end']) },
    }),
  })

  await check.run()

  assert.deepEqual(calls, [
    ['connect'],
    ['query', 'SHOW server_version_num'],
    ['end'],
  ])
})

test('postgres health check configures finite client timeouts', async () => {
  let receivedOptions
  const check = createPostgresHealthCheck({
    databaseUrl: 'postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya',
    createClient: (options) => {
      receivedOptions = options
      return {
        connect: async () => {},
        query: async () => ({ rows: [{ server_version_num: '160003' }] }),
        end: async () => {},
      }
    },
  })

  await check.run()

  assert.deepEqual(receivedOptions, {
    connectionString: 'postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya',
    connectionTimeoutMillis: 750,
    query_timeout: 750,
    statement_timeout: 750,
  })
})

test('postgres health check rejects a non-16 server', async () => {
  const check = createPostgresHealthCheck({
    databaseUrl: 'postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya',
    createClient: () => ({
      connect: async () => {},
      query: async () => ({ rows: [{ server_version_num: '180001' }] }),
      end: async () => {},
    }),
  })

  await assert.rejects(check.run(), /PostgreSQL 16/)
})

test('postgres health check preserves a connect error when cleanup fails', async () => {
  const check = createPostgresHealthCheck({
    databaseUrl: 'postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya',
    createClient: () => ({
      connect: async () => { throw new Error('connect refused') },
      query: async () => ({ rows: [] }),
      end: async () => { throw new Error('cleanup failed') },
    }),
  })

  await assert.rejects(check.run(), /connect refused/)
})

test('postgres health check bounds hanging cleanup without masking a query error', async () => {
  const check = createPostgresHealthCheck({
    databaseUrl: 'postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya',
    cleanupTimeoutMs: 10,
    createClient: () => ({
      connect: async () => {},
      query: async () => { throw new Error('query failed') },
      end: () => new Promise(() => {}),
    }),
  })
  const startedAt = performance.now()

  await assert.rejects(check.run(), /query failed/)

  assert.ok(performance.now() - startedAt < 100)
})
