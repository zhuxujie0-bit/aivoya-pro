import { agentEvidenceRefSchema, type AgentEvidenceRef } from '@aivoya/contracts'

import type { SqlExecutor } from './sql-executor.js'

/**
 * Serves `PortableReadPorts.readEvidence` from Postgres instead of a portable case directory.
 *
 * This is the Agent-facing half of the same move the port backends make. An Agent reaches its
 * evidence through `readEvidence`, not through a Port envelope, so there is no `providerKey` to
 * report afterwards — `onResolved` exists to answer the same question for this path, and the
 * harness that installs this reader is expected to use it. A capability that cannot say who served
 * it is not usefully "connected".
 */
export const KNOWLEDGE_EVIDENCE_READER_KEY = 'postgres-knowledge'

export class KnowledgeEvidenceNotFoundError extends Error {
  constructor(evidenceId: string) {
    // The id and nothing else. A message from this layer can end up in a log.
    super(`evidence is not stored: ${evidenceId}`)
    this.name = 'KnowledgeEvidenceNotFoundError'
  }
}

export interface KnowledgeEvidenceReaderOptions {
  readonly tenantId: string
  readonly executor: SqlExecutor
  readonly onResolved?: (evidenceId: string, providerKey: string) => void
}

/**
 * `capturedAt` is rendered in SQL for the same reason the evidence backend does it: the agent
 * contracts require RFC 3339 with an offset and at most three fractional digits, and a driver's
 * idea of a `timestamptz` is not that.
 */
const EVIDENCE_SQL = `
  select
    ke.id              as "id",
    ke.tenant_id       as "tenantId",
    ke.product_file_id as "sourceId",
    ke.excerpt         as "claim",
    ke.confidence      as "confidence",
    to_char(ke.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "capturedAt"
  from knowledge_evidence ke
  where ke.id = $1
    and ke.tenant_id = $2
  limit 1
`

export function createKnowledgeEvidenceReader(
  options: KnowledgeEvidenceReaderOptions,
): { readEvidence(evidenceId: string): Promise<AgentEvidenceRef> } {
  const { tenantId, executor, onResolved } = options
  return {
    readEvidence: async (evidenceId: string): Promise<AgentEvidenceRef> => {
      const row = await executor.transaction(async (query) => {
        await query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
        const rows = await query(EVIDENCE_SQL, [evidenceId, tenantId])
        return rows[0]
      })
      // The case reader throws when evidence is undeclared, and an Agent that asks for evidence it
      // was not given should fail the same way whichever reader is installed.
      if (row === undefined) throw new KnowledgeEvidenceNotFoundError(evidenceId)

      const confidence = row.confidence
      if (typeof confidence !== 'number' || !Number.isInteger(confidence)) {
        throw new KnowledgeEvidenceNotFoundError(evidenceId)
      }

      const ref = agentEvidenceRefSchema.parse({
        id: row.id,
        tenantId: row.tenantId,
        // Both of these are properties of the table, not of the row. Every record in
        // `knowledge_evidence` is an excerpt of a tenant's own product file, which is exactly what
        // these two enum members name — so they are constants here rather than columns, and would
        // be wrong to invent a column for.
        referenceKind: 'knowledge_evidence',
        sourceType: 'tenant_document',
        sourceId: row.sourceId,
        claim: row.claim,
        capturedAt: row.capturedAt,
        // 0..100 in the store, 0..1 in the agent contracts.
        confidence: confidence / 100,
      })
      onResolved?.(evidenceId, KNOWLEDGE_EVIDENCE_READER_KEY)
      return ref
    },
  }
}
