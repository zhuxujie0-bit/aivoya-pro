import { createHash } from 'node:crypto'

import {
  PortError,
  invokePort,
  productReadEvidencePort,
  type PortCallContext,
} from '@aivoya/agent-ports'
import { describe, expect, it } from 'vitest'

import { createPostgresEvidenceBackend, POSTGRES_EVIDENCE_PROVIDER_KEY } from './postgres-evidence-backend.js'
import type { SqlExecutor, SqlRows } from './sql-executor.js'

const TENANT = '00000000-0000-4000-8000-000000000001'
const PRODUCT = '11111111-0000-4000-8000-000000000001'
const VERSION = '11111111-0000-4000-8000-000000000005'

function context(overrides: Partial<PortCallContext> = {}): PortCallContext {
  return {
    tenantId: TENANT,
    requestId: 'req-1',
    skillRunId: 'skill-run-1',
    workflowRunId: 'workflow-run-1',
    idempotencyKey: 'idem-1',
    asOf: '2026-08-18T00:00:00.000Z',
    signal: new AbortController().signal,
    allowExternalSideEffects: false,
    ...overrides,
  }
}

interface Issued {
  readonly sql: string
  readonly params: readonly unknown[]
}

/**
 * Records what was issued so a test can assert on the sequence, not only on the answer. Whether
 * the tenant was set before the read is invisible in the returned rows and is the one thing that
 * decides between "reads this tenant's evidence" and "reads nothing, ever".
 */
function fakeExecutor(
  respond: (sql: string, params: readonly unknown[]) => SqlRows,
): { executor: SqlExecutor; issued: Issued[] } {
  const issued: Issued[] = []
  return {
    issued,
    executor: {
      transaction: (body) =>
        body(async (sql, params) => {
          issued.push({ sql, params })
          return respond(sql, params)
        }),
    },
  }
}

function excerptRow(excerpt: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'evidence-1',
    productFileId: 'file-1',
    locatorType: 'PAGE',
    archiveEntryPath: null,
    pageNumber: 12,
    paragraphNumber: null,
    tableNumber: null,
    slideNumber: null,
    sheetName: null,
    cellRange: null,
    startOffset: null,
    endOffset: null,
    startMs: null,
    endMs: null,
    excerpt,
    excerptSha256: createHash('sha256').update(excerpt, 'utf8').digest('hex'),
    confidence: 91,
    createdAt: '2026-08-01T02:15:00.000Z',
    ...overrides,
  }
}

function respondWith(segments: SqlRows, versionFound = true) {
  return (sql: string): SqlRows => {
    if (sql.includes('set_config')) return []
    if (sql.includes('from knowledge_versions')) return versionFound ? [{ id: VERSION }] : []
    return segments
  }
}

describe('createPostgresEvidenceBackend', () => {
  it('sets the tenant inside the transaction before reading anything', async () => {
    const { executor, issued } = fakeExecutor(respondWith([excerptRow('a page of text')]))
    const backend = createPostgresEvidenceBackend({ tenantId: TENANT, executor })

    await backend.fetch('fingerprint', 'product.read-evidence', {
      productId: PRODUCT,
      knowledgeVersionId: VERSION,
    })

    expect(issued[0]?.sql).toContain('set_config')
    expect(issued[0]?.params).toEqual([TENANT])
    // Under row-level security a read issued before the tenant setting returns zero rows rather
    // than failing, so the order is the assertion.
    expect(issued.findIndex((entry) => entry.sql.includes('knowledge_evidence'))).toBeGreaterThan(0)
  })

  it('resolves nothing when the version belongs to a different product', async () => {
    const { executor } = fakeExecutor(respondWith([excerptRow('other product')], false))
    const backend = createPostgresEvidenceBackend({ tenantId: TENANT, executor })

    const raw = await backend.fetch('fingerprint', 'product.read-evidence', {
      productId: PRODUCT,
      knowledgeVersionId: VERSION,
    })

    // Not an empty segment list: that would assert the version exists and holds no evidence.
    expect(raw).toBeUndefined()
  })

  it('distinguishes a version with no evidence from a version that does not exist', async () => {
    const { executor } = fakeExecutor(respondWith([]))
    const backend = createPostgresEvidenceBackend({ tenantId: TENANT, executor })

    const raw = await backend.fetch('fingerprint', 'product.read-evidence', {
      productId: PRODUCT,
      knowledgeVersionId: VERSION,
    })

    expect(raw).toMatchObject({ knowledge_version_id: VERSION, segments: [] })
  })

  it('refuses to answer for a port it does not implement', async () => {
    const { executor, issued } = fakeExecutor(respondWith([excerptRow('unrelated')]))
    const backend = createPostgresEvidenceBackend({ tenantId: TENANT, executor })

    expect(await backend.fetch('fingerprint', 'lead.read', { leadId: 'lead-1' })).toBeUndefined()
    expect(issued).toHaveLength(0)
  })

  it('serves a normalized response through the port, and says which backend served it', async () => {
    const excerpt = 'Continuous operating range is -20 °C to 65 °C.'
    const { executor } = fakeExecutor(respondWith([excerptRow(excerpt)]))
    const backend = createPostgresEvidenceBackend({ tenantId: TENANT, executor })

    const envelope = await invokePort(
      productReadEvidencePort,
      context(),
      { productId: PRODUCT, knowledgeVersionId: VERSION },
      backend,
    )

    expect(envelope.providerKey).toBe(POSTGRES_EVIDENCE_PROVIDER_KEY)
    expect(envelope.response.segments).toEqual([
      {
        segmentId: 'evidence-1',
        productFileRef: 'file-1',
        locator: { type: 'PAGE', pageNumber: 12 },
        excerpt,
        excerptSha256: createHash('sha256').update(excerpt, 'utf8').digest('hex'),
        // The store keeps confidence on a 0..100 integer scale and the agent contracts use 0..1.
        confidence: 0.91,
        capturedAt: '2026-08-01T02:15:00.000Z',
      },
    ])
  })

  it('projects an archive member path so the port can reconstruct the nested locator', async () => {
    const excerpt = 'Archived sheet evidence.'
    const { executor, issued } = fakeExecutor(respondWith([excerptRow(excerpt, {
      locatorType: 'SHEET_CELL',
      archiveEntryPath: 'catalog/specs.xlsx',
      pageNumber: null,
      sheetName: 'Specs',
      cellRange: 'C7',
    })]))
    const backend = createPostgresEvidenceBackend({ tenantId: TENANT, executor })

    const envelope = await invokePort(
      productReadEvidencePort,
      context(),
      { productId: PRODUCT, knowledgeVersionId: VERSION },
      backend,
    )

    expect(envelope.response.segments[0]?.locator).toEqual({
      type: 'ARCHIVE_ENTRY',
      path: 'catalog/specs.xlsx',
      locator: { type: 'SHEET_CELL', sheetName: 'Specs', cellRange: 'C7' },
    })
    expect(issued.find((entry) => entry.sql.includes('knowledge_evidence'))?.sql)
      .toContain('archive_entry_path')
  })

  it.each([
    ['PARAGRAPH', { paragraphNumber: 3 }, { type: 'PARAGRAPH', paragraphNumber: 3 }],
    ['TABLE', { tableNumber: 2 }, { type: 'TABLE', tableNumber: 2 }],
  ])('projects an archived %s locator with its direct coordinate', async (locatorType, coordinates, locator) => {
    const excerpt = `Archived ${String(locatorType).toLowerCase()} evidence.`
    const { executor, issued } = fakeExecutor(respondWith([excerptRow(excerpt, {
      locatorType,
      archiveEntryPath: 'catalog/manual.docx',
      pageNumber: null,
      ...coordinates,
    })]))
    const backend = createPostgresEvidenceBackend({ tenantId: TENANT, executor })

    const envelope = await invokePort(
      productReadEvidencePort,
      context(),
      { productId: PRODUCT, knowledgeVersionId: VERSION },
      backend,
    )

    expect(envelope.response.segments[0]?.locator).toEqual({
      type: 'ARCHIVE_ENTRY',
      path: 'catalog/manual.docx',
      locator,
    })
    const sql = issued.find((entry) => entry.sql.includes('knowledge_evidence'))?.sql
    expect(sql).toContain('paragraph_number')
    expect(sql).toContain('table_number')
  })

  it('drops coordinates the declared locator variant does not own', async () => {
    // The live table forbids this row outright — `knowledge_evidence_locator_shape` requires every
    // column outside the declared variant to be NULL. The narrowing therefore cannot be shown
    // against real rows, which is exactly why it is shown here.
    const excerpt = 'a page with leftovers from an earlier shape'
    const { executor } = fakeExecutor(
      respondWith([excerptRow(excerpt, { startMs: 1500, endMs: 4200, sheetName: 'Sheet1' })]),
    )
    const backend = createPostgresEvidenceBackend({ tenantId: TENANT, executor })

    const envelope = await invokePort(
      productReadEvidencePort,
      context(),
      { productId: PRODUCT, knowledgeVersionId: VERSION },
      backend,
    )

    expect(envelope.response.segments[0]?.locator).toEqual({ type: 'PAGE', pageNumber: 12 })
  })

  it('refuses evidence whose digest does not describe its own excerpt', async () => {
    const row = excerptRow('the excerpt as captured')
    const { executor } = fakeExecutor(respondWith([{ ...row, excerpt: 'the excerpt after editing' }]))
    const backend = createPostgresEvidenceBackend({ tenantId: TENANT, executor })

    await expect(
      invokePort(productReadEvidencePort, context(), { productId: PRODUCT, knowledgeVersionId: VERSION }, backend),
    ).rejects.toMatchObject({ code: 'PORT_EVIDENCE_TAMPERED' })
  })

  it('lets the port catch a payload scoped to the wrong tenant', async () => {
    // The backend carries its tenant in the payload precisely so this check has something to
    // check. A backend that omitted it would pass the same check while scoped to anyone.
    const { executor } = fakeExecutor(respondWith([excerptRow('a page of text')]))
    const backend = createPostgresEvidenceBackend({ tenantId: 'a-different-tenant', executor })

    await expect(
      invokePort(productReadEvidencePort, context(), { productId: PRODUCT, knowledgeVersionId: VERSION }, backend),
    ).rejects.toMatchObject({ code: 'PORT_TENANT_MISMATCH' })
  })

  it('reports a missing version as a port failure rather than an empty answer', async () => {
    const { executor } = fakeExecutor(respondWith([], false))
    const backend = createPostgresEvidenceBackend({ tenantId: TENANT, executor })

    await expect(
      invokePort(productReadEvidencePort, context(), { productId: PRODUCT, knowledgeVersionId: VERSION }, backend),
    ).rejects.toBeInstanceOf(PortError)
  })
})
