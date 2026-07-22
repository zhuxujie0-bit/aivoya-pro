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

test('postgres health check accepts only a PostgreSQL 16 server from DATABASE_URL', async () => {
  const calls = []
  const check = createPostgresHealthCheck({
    databaseUrl: 'postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya',
    createClient: (connectionString) => ({
      connect: async () => { calls.push(['connect', connectionString]) },
      query: async (query) => {
        calls.push(['query', query])
        return { rows: [{ server_version_num: '160003' }] }
      },
      end: async () => { calls.push(['end']) },
    }),
  })

  await check.run()

  assert.deepEqual(calls, [
    ['connect', 'postgresql://aivoya_app:dev-only-app@127.0.0.1:5432/aivoya'],
    ['query', 'SHOW server_version_num'],
    ['end'],
  ])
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
