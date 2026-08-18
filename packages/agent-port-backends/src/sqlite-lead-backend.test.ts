import { invokePort, leadReadPort, type PortCallContext } from '@aivoya/agent-ports'
import { describe, expect, it } from 'vitest'

import { createSqliteLeadBackend, SQLITE_LEAD_PROVIDER_KEY } from './sqlite-lead-backend.js'
import type { SqlExecutor, SqlRows } from './sql-executor.js'

const TENANT = '00000000-0000-4000-8000-000000000001'
const LEAD = 'lead-d1-000000000001'

function context(): PortCallContext {
  return {
    tenantId: TENANT,
    requestId: 'req-1',
    skillRunId: 'skill-run-1',
    workflowRunId: 'workflow-run-1',
    idempotencyKey: 'idem-1',
    asOf: '2026-08-18T00:00:00.000Z',
    signal: new AbortController().signal,
    allowExternalSideEffects: false,
  }
}

/** The row shape the driver actually returns — JSON columns as text, timestamps with an offset. */
function storedRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: LEAD,
    tenantId: TENANT,
    companyId: 'company-d1-000000000001',
    contactId: 'contact-d1-000000000001',
    stage: 'qualified',
    verificationStatus: 'verified',
    sourceIds: '["source-d1-directory","source-d1-tradeshow"]',
    evidenceIds: '["lead-evidence-d1-a"]',
    currentCredibilityScore: 0.82,
    currentMaturityScore: 0.64,
    currentPriorityScore: 0.9,
    conversionProbability: 0.37,
    conversionState: 'calibrated',
    scoreUpdatedAt: '2026-08-02T09:30:00.000+00:00',
    updatedAt: '2026-08-02T09:30:00.000+00:00',
    ...overrides,
  }
}

function fakeExecutor(rows: SqlRows): { executor: SqlExecutor; params: unknown[][] } {
  const params: unknown[][] = []
  return {
    params,
    executor: {
      transaction: (body) =>
        body(async (_sql, args) => {
          params.push([...args])
          return rows
        }),
    },
  }
}

describe('createSqliteLeadBackend', () => {
  it('scopes every read to the tenant it was built for', async () => {
    const { executor, params } = fakeExecutor([storedRow()])
    const backend = createSqliteLeadBackend({ tenantId: TENANT, executor })

    await backend.fetch('fingerprint', 'lead.read', { leadId: LEAD })

    // SQLite has no row-level security behind this query. Losing the tenant parameter would not
    // fail anywhere — it would quietly return another tenant's lead.
    expect(params[0]).toEqual([LEAD, TENANT])
  })

  it('decodes JSON text columns into the lists the port expects', async () => {
    const { executor } = fakeExecutor([storedRow()])
    const backend = createSqliteLeadBackend({ tenantId: TENANT, executor })

    const envelope = await invokePort(leadReadPort, context(), { leadId: LEAD }, backend)

    expect(envelope.response.sourceRefs).toEqual(['source-d1-directory', 'source-d1-tradeshow'])
    expect(envelope.response.evidenceRefs).toEqual(['lead-evidence-d1-a'])
  })

  it('normalizes timestamps to the same spelling the evidence backend emits', async () => {
    const { executor } = fakeExecutor([storedRow()])
    const backend = createSqliteLeadBackend({ tenantId: TENANT, executor })

    const envelope = await invokePort(leadReadPort, context(), { leadId: LEAD }, backend)

    // The store spells it `…+00:00`. Two backends behind one contract emitting two spellings of
    // the same instant is what later becomes a fingerprint that will not reproduce.
    expect(envelope.response.updatedAt).toBe('2026-08-02T09:30:00.000Z')
    expect(envelope.response.scoreUpdatedAt).toBe('2026-08-02T09:30:00.000Z')
  })

  it('accepts epoch milliseconds, which is the other encoding this column type takes', async () => {
    const { executor } = fakeExecutor([
      storedRow({ updatedAt: Date.parse('2026-08-02T09:30:00.000Z'), scoreUpdatedAt: null }),
    ])
    const backend = createSqliteLeadBackend({ tenantId: TENANT, executor })

    const envelope = await invokePort(leadReadPort, context(), { leadId: LEAD }, backend)

    expect(envelope.response.updatedAt).toBe('2026-08-02T09:30:00.000Z')
    expect(envelope.response.scoreUpdatedAt).toBeNull()
  })

  it('says which backend served the call', async () => {
    const { executor } = fakeExecutor([storedRow()])
    const backend = createSqliteLeadBackend({ tenantId: TENANT, executor })

    const envelope = await invokePort(leadReadPort, context(), { leadId: LEAD }, backend)

    expect(envelope.providerKey).toBe(SQLITE_LEAD_PROVIDER_KEY)
  })

  it('resolves nothing when the lead is absent', async () => {
    const { executor } = fakeExecutor([])
    const backend = createSqliteLeadBackend({ tenantId: TENANT, executor })

    expect(await backend.fetch('fingerprint', 'lead.read', { leadId: LEAD })).toBeUndefined()
  })

  it('refuses to answer for a port it does not implement', async () => {
    const { executor, params } = fakeExecutor([storedRow()])
    const backend = createSqliteLeadBackend({ tenantId: TENANT, executor })

    expect(
      await backend.fetch('fingerprint', 'product.read-evidence', {
        productId: 'p',
        knowledgeVersionId: 'v',
      }),
    ).toBeUndefined()
    expect(params).toHaveLength(0)
  })

  it('lets the port catch a row scoped to the wrong tenant', async () => {
    const { executor } = fakeExecutor([storedRow({ tenantId: 'someone-else' })])
    const backend = createSqliteLeadBackend({ tenantId: TENANT, executor })

    await expect(invokePort(leadReadPort, context(), { leadId: LEAD }, backend)).rejects.toMatchObject({
      code: 'PORT_TENANT_MISMATCH',
    })
  })
})
