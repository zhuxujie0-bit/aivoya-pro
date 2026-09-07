import {
  agentRunRecentResponseSchema,
  agentRunSummaryResponseSchema,
  type AgentRunListQuery,
  type AgentRunRecentResponse,
  type AgentRunSummaryResponse,
} from '@aivoya/contracts'

import type { Prisma } from '../generated/prisma/client.js'

type SummaryRow = Readonly<{
  statusCounts: unknown
  completedLast24Hours: bigint | number
  lastUpdatedAt: Date | string | null
  today: unknown
  byKind: unknown
}>

type RecentRow = Readonly<{
  id: string
  kind: string
  status: string
  createdAt: Date | string
  updatedAt: Date | string
  summary: string | null
}>

export class AgentRunReadStore {
  async summary(tx: Prisma.TransactionClient, tenantId: string): Promise<AgentRunSummaryResponse> {
    const [row] = await tx.$queryRaw<SummaryRow[]>`
      SELECT * FROM app_private.agent_run_summary(${tenantId}::uuid)
    `
    if (!row) throw new Error('AGENT_RUN_SUMMARY_UNAVAILABLE')
    return agentRunSummaryResponseSchema.parse({
      statusCounts: row.statusCounts,
      completedLast24Hours: numericCount(row.completedLast24Hours),
      lastUpdatedAt: row.lastUpdatedAt === null ? null : instant(row.lastUpdatedAt),
      today: row.today,
      byKind: row.byKind,
    })
  }

  async recent(
    tx: Prisma.TransactionClient,
    tenantId: string,
    query: AgentRunListQuery,
  ): Promise<AgentRunRecentResponse['items']> {
    const status = query.status ?? null
    const rows = await tx.$queryRaw<RecentRow[]>`
      SELECT * FROM app_private.agent_run_recent(${tenantId}::uuid, ${query.limit}, ${status}::text)
    `
    return agentRunRecentResponseSchema.parse({
      items: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        status: row.status,
        createdAt: instant(row.createdAt),
        updatedAt: instant(row.updatedAt),
        summary: row.summary,
      })),
    }).items
  }
}

function numericCount(value: bigint | number): number {
  const count = Number(value)
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('AGENT_RUN_COUNT_INVALID')
  return count
}

function instant(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error('AGENT_RUN_TIMESTAMP_INVALID')
  return date.toISOString()
}
