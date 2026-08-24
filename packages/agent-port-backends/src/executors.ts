import type { SqlExecutor, SqlQuery, SqlRows } from './sql-executor.js'

/**
 * The drivers are described structurally rather than imported.
 *
 * `pg` and `@libsql/client` are both real dependencies of this repository, but naming them here
 * would put a native module in the dependency graph of a package whose tests do not need one, and
 * would drag `@types/pg` along with it. A `pg.Client` and a libSQL client each satisfy the
 * interface below as they are, with no adapter.
 */
export interface PostgresLikeClient {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: Record<string, unknown>[] }>
}

/** @deprecated PostgreSQL is the only server-side executor; desktop owns SQLite storage. */
export interface LibsqlLikeClient {
  execute(statement: { sql: string; args: readonly unknown[] }): Promise<{ rows: Record<string, unknown>[] }>
}

/**
 * Wraps one Postgres connection in a real transaction.
 *
 * This must be a single connection rather than a pool. `set_config('app.tenant_id', …, true)` is
 * transaction-local, and a pool is free to run the setting and the read on different connections —
 * leaving the read with no tenant, which under row-level security returns zero rows rather than an
 * error, and therefore looks precisely like an empty database.
 */
export function createPostgresExecutor(client: PostgresLikeClient): SqlExecutor {
  return {
    transaction: async <T>(body: (query: SqlQuery) => Promise<T>): Promise<T> => {
      const query: SqlQuery = async (sql, params) => (await client.query(sql, params)).rows as SqlRows
      await client.query('begin')
      try {
        const result = await body(query)
        // Committing a read-only transaction still matters: it releases the snapshot rather than
        // leaving the connection idle-in-transaction.
        await client.query('commit')
        return result
      } catch (error) {
        await client.query('rollback')
        throw error
      }
    },
  }
}

/**
 * SQLite needs no transaction for these reads.
 *
 * There is no per-session tenant setting to keep transaction-local here — the lead backend carries
 * its tenant in the WHERE clause — and each read is a single statement, which SQLite already runs
 * atomically. Opening an explicit transaction would add a write lock and buy nothing.
 */
/** @deprecated PostgreSQL transactions are required for server-side reads. */
export function createLibsqlExecutor(client: LibsqlLikeClient): SqlExecutor {
  return {
    transaction: <T>(body: (query: SqlQuery) => Promise<T>): Promise<T> => {
      const query: SqlQuery = async (sql, args) => (await client.execute({ sql, args })).rows as SqlRows
      return body(query)
    },
  }
}
