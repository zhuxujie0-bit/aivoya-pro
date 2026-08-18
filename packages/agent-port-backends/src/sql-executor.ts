/**
 * The entire database surface this package needs.
 *
 * Deliberately not a Prisma client. `@aivoya/agent-port-backends` owns the SQL and the tenant
 * handling; the caller owns the connection. That keeps this package buildable and testable with no
 * database dependency at all, and keeps the connection string — which lives in `.env` — out of
 * every file that would otherwise have to mention it.
 */
export type SqlRows = readonly Record<string, unknown>[]

/** Runs one parameterised statement. Positional parameters are `$1`, `$2`, … as in Postgres. */
export type SqlQuery = (sql: string, params: readonly unknown[]) => Promise<SqlRows>

export interface SqlExecutor {
  /**
   * Runs `body` inside a single transaction.
   *
   * A transaction is not an optimisation here. Row-level security is configured per session with
   * `set_config('app.tenant_id', …, true)`, and the `true` makes it transaction-local. Issuing the
   * tenant setting and the read on different connections — which a pool will happily do — would
   * leave the read with no tenant at all, and an RLS-filtered read with no tenant returns zero
   * rows rather than an error. That failure looks exactly like an empty database.
   */
  transaction<T>(body: (query: SqlQuery) => Promise<T>): Promise<T>
}
