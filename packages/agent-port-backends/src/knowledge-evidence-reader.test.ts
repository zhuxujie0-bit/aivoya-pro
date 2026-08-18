import { describe, expect, it } from 'vitest'

import {
  createKnowledgeEvidenceReader,
  KnowledgeEvidenceNotFoundError,
  KNOWLEDGE_EVIDENCE_READER_KEY,
} from './knowledge-evidence-reader.js'
import type { SqlExecutor, SqlRows } from './sql-executor.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const EVIDENCE_ID = 'e1000000-0000-4000-8000-000000000001'

function storedRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: EVIDENCE_ID,
    tenantId: TENANT,
    sourceId: '44444444-4444-4444-8444-444444444444',
    claim: 'The datasheet names the product Aurora 5000.',
    confidence: 95,
    capturedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  }
}

function fakeExecutor(rows: SqlRows): { executor: SqlExecutor; issued: { sql: string; params: readonly unknown[] }[] } {
  const issued: { sql: string; params: readonly unknown[] }[] = []
  return {
    issued,
    executor: {
      transaction: (body) =>
        body(async (sql, params) => {
          issued.push({ sql, params })
          return sql.includes('set_config') ? [] : rows
        }),
    },
  }
}

describe('createKnowledgeEvidenceReader', () => {
  it('returns an evidence ref shaped exactly as the agent contracts require', async () => {
    const { executor } = fakeExecutor([storedRow()])
    const reader = createKnowledgeEvidenceReader({ tenantId: TENANT, executor })

    await expect(reader.readEvidence(EVIDENCE_ID)).resolves.toEqual({
      id: EVIDENCE_ID,
      tenantId: TENANT,
      referenceKind: 'knowledge_evidence',
      sourceType: 'tenant_document',
      sourceId: '44444444-4444-4444-8444-444444444444',
      claim: 'The datasheet names the product Aurora 5000.',
      capturedAt: '2026-08-01T00:00:00.000Z',
      // 0..100 in the store, 0..1 in the contracts. The two units under one field name are what
      // would otherwise produce a silent hundredfold error.
      confidence: 0.95,
    })
  })

  it('sets the tenant before reading, and scopes the read to it', async () => {
    const { executor, issued } = fakeExecutor([storedRow()])
    const reader = createKnowledgeEvidenceReader({ tenantId: TENANT, executor })

    await reader.readEvidence(EVIDENCE_ID)

    expect(issued[0]?.sql).toContain('set_config')
    expect(issued[0]?.params).toEqual([TENANT])
    expect(issued[1]?.params).toEqual([EVIDENCE_ID, TENANT])
  })

  it('reports who served each resolution', async () => {
    const seen: [string, string][] = []
    const { executor } = fakeExecutor([storedRow()])
    const reader = createKnowledgeEvidenceReader({
      tenantId: TENANT,
      executor,
      onResolved: (id, providerKey) => seen.push([id, providerKey]),
    })

    await reader.readEvidence(EVIDENCE_ID)

    // There is no response envelope on this path, so this callback is the only way the run can
    // answer "which backend served that read" — and a capability that cannot answer it is not
    // usefully connected.
    expect(seen).toEqual([[EVIDENCE_ID, KNOWLEDGE_EVIDENCE_READER_KEY]])
  })

  it('fails closed when the evidence is not stored, rather than inventing a ref', async () => {
    const { executor } = fakeExecutor([])
    const reader = createKnowledgeEvidenceReader({ tenantId: TENANT, executor })

    await expect(reader.readEvidence(EVIDENCE_ID)).rejects.toBeInstanceOf(KnowledgeEvidenceNotFoundError)
  })

  it('does not report a resolution for a read that failed', async () => {
    const seen: string[] = []
    const { executor } = fakeExecutor([])
    const reader = createKnowledgeEvidenceReader({
      tenantId: TENANT,
      executor,
      onResolved: (id) => seen.push(id),
    })

    await expect(reader.readEvidence(EVIDENCE_ID)).rejects.toBeInstanceOf(KnowledgeEvidenceNotFoundError)
    expect(seen).toEqual([])
  })

  it('refuses a row whose confidence is not on the store’s integer scale', async () => {
    const { executor } = fakeExecutor([storedRow({ confidence: 0.95 })])
    const reader = createKnowledgeEvidenceReader({ tenantId: TENANT, executor })

    // 0.95 would divide to 0.0095 and still satisfy the 0..1 contract, so nothing downstream would
    // notice. Refusing here is the only place that catches it.
    await expect(reader.readEvidence(EVIDENCE_ID)).rejects.toBeInstanceOf(KnowledgeEvidenceNotFoundError)
  })
})
