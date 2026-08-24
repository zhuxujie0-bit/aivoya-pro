import type { PortBackend, PortId } from '@aivoya/agent-ports'

import type { SqlExecutor } from './sql-executor.js'

/**
 * Serves `lead.read` from the lead store — the `Lead` table in the web application's SQLite
 * database, the only place a lead actually exists. The platform's Postgres schema has 74 models
 * and none of them is a lead.
 *
 * Two real backends for two capabilities, over two unrelated databases with two different dialects
 * and two different tenant mechanisms, is the useful part: it is what shows the Port layer is a
 * boundary rather than a thin wrapper over one client.
 */
/** @deprecated Server-side lead persistence uses PostgreSQL; desktop SQLite is isolated to apps/desktop. */
export const SQLITE_LEAD_PROVIDER_KEY = 'sqlite-lead-store'

export interface SqliteLeadBackendOptions {
  readonly tenantId: string
  readonly executor: SqlExecutor
}

/**
 * Tenant scoping here is only this WHERE clause.
 *
 * Postgres enforces tenant isolation underneath the evidence backend with row-level security, so a
 * query that forgot its tenant would return nothing. SQLite has no such policy: drop `tenantId`
 * from this statement and it happily returns another tenant's lead. The clause is the boundary,
 * not a hint to the planner.
 *
 * Placeholders are `?` because this is SQLite; the Postgres backend next door uses `$1`. Each
 * backend owns its dialect rather than pretending one abstraction covers both.
 */
const LEAD_SQL = `
  select
    id,
    tenantId,
    companyId,
    contactId,
    stage,
    verificationStatus,
    sourceIds,
    evidenceIds,
    currentCredibilityScore,
    currentMaturityScore,
    currentPriorityScore,
    conversionProbability,
    conversionState,
    scoreUpdatedAt,
    updatedAt
  from "Lead"
  where id = ? and tenantId = ?
  limit 1
`

function isLeadRequest(value: unknown): value is { leadId: string } {
  if (typeof value !== 'object' || value === null) return false
  return typeof (value as Record<string, unknown>).leadId === 'string'
}

/**
 * The store keeps `sourceIds` and `evidenceIds` as JSON text, so the driver hands back a string.
 * An array is accepted too, because a driver that parses JSON columns for us is a legal thing to
 * swap in and should not change the answer.
 */
function jsonList(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    // Left as-is. The port's own parser refuses a non-array here, which is the right place for
    // that refusal — this function's job is decoding, not validation.
    return value
  }
}

/**
 * SQLite hands timestamps back as `2026-08-02T09:30:00.000+00:00`, while the Postgres evidence
 * backend emits `2026-08-02T09:30:00.000Z`. Both name the same instant and the port would accept
 * either, since it only requires a non-empty string. Leaving them different is still wrong: two
 * spellings of one instant, produced by two backends behind one contract, is the kind of drift
 * that surfaces much later as a fingerprint that will not reproduce.
 *
 * A numeric value is handled as epoch milliseconds because that is the other encoding SQLite
 * drivers use for this column type.
 */
function isoTimestamp(value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return new Date(value).toISOString()
  if (typeof value !== 'string') return value
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toISOString()
}

export function createSqliteLeadBackend(options: SqliteLeadBackendOptions): PortBackend {
  const { tenantId, executor } = options
  return {
    providerKey: SQLITE_LEAD_PROVIDER_KEY,
    fetch: async (_requestFingerprint: string, portId: PortId, request: unknown) => {
      if (portId !== 'lead.read') return undefined
      if (!isLeadRequest(request)) return undefined

      return executor.transaction(async (query) => {
        const rows = await query(LEAD_SQL, [request.leadId, tenantId])
        const row = rows[0]
        if (row === undefined) return undefined

        return {
          ...row,
          sourceIds: jsonList(row.sourceIds),
          evidenceIds: jsonList(row.evidenceIds),
          scoreUpdatedAt: isoTimestamp(row.scoreUpdatedAt),
          updatedAt: isoTimestamp(row.updatedAt),
        }
      })
    },
  }
}
