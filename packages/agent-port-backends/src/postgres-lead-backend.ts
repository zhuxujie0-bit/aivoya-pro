import type { PortBackend, PortId } from '@aivoya/agent-ports'

import type { SqlExecutor } from './sql-executor.js'

export const POSTGRES_LEAD_PROVIDER_KEY = 'postgres-lead-store'

export interface PostgresLeadBackendOptions {
  readonly tenantId: string
  readonly executor: SqlExecutor
}

const LEAD_SQL = `
  select
    "id",
    "tenantId",
    "companyId",
    "contactId",
    "stage",
    "verificationStatus",
    "sourceIds",
    "evidenceIds",
    "currentCredibilityScore",
    "currentMaturityScore",
    "currentPriorityScore",
    "conversionProbability",
    "conversionState",
    "scoreUpdatedAt",
    "updatedAt"
  from "Lead"
  where "id" = $1 and "tenantId" = $2
  limit 1
`

function isLeadRequest(value: unknown): value is { leadId: string } {
  if (typeof value !== 'object' || value === null) return false
  return typeof (value as Record<string, unknown>).leadId === 'string'
}

function jsonList(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return value }
}

function isoTimestamp(value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'number') return new Date(value).toISOString()
  if (typeof value !== 'string') return value
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString()
}

export function createPostgresLeadBackend(options: PostgresLeadBackendOptions): PortBackend {
  const { tenantId, executor } = options
  return {
    providerKey: POSTGRES_LEAD_PROVIDER_KEY,
    fetch: async (_requestFingerprint: string, portId: PortId, request: unknown) => {
      if (portId !== 'lead.read' || !isLeadRequest(request)) return undefined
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
