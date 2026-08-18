// Proves the two real Port backends actually read the two real stores.
//
// The unit tests next to the backends run against fake executors, which is the right place to pin
// down narrowing, digests and tenant checks — but a fake executor cannot tell you whether the SQL
// parses, whether the column names are right, or whether row-level security lets the application
// role see anything at all. Those only fail against a real database.
//
// Read-only. Nothing here writes; `scripts/seed-d1-real-backend-dev-data.mjs` does that.
//
//   node scripts/verify-d1-real-backends.mjs
import { fileURLToPath } from 'node:url'

import { config as loadEnv } from 'dotenv'
import { Client } from 'pg'
import { createClient } from '@libsql/client'

import {
  createPortableCaseBackend,
  invokePort,
  leadReadPort,
  productReadEvidencePort,
} from '@aivoya/agent-ports'
import {
  createLibsqlExecutor,
  createPostgresEvidenceBackend,
  createPostgresExecutor,
  createSqliteLeadBackend,
} from '@aivoya/agent-port-backends'

loadEnv({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true })
loadEnv({ path: fileURLToPath(new URL('../.env.example', import.meta.url)), quiet: true })

const TENANT = '00000000-0000-4000-8000-000000000001'
const PRODUCT = '11111111-0000-4000-8000-000000000001'
const VERSION = '11111111-0000-4000-8000-000000000005'
const LEAD = 'lead-d1-000000000001'

function context(tenantId = TENANT) {
  return {
    tenantId,
    requestId: 'verify-d1',
    skillRunId: 'verify-d1-skill',
    workflowRunId: 'verify-d1-workflow',
    idempotencyKey: 'verify-d1-idem',
    // Supplied rather than read from the clock: a port may never observe wall-clock time, or the
    // same inputs would fingerprint differently on replay.
    asOf: '2026-08-18T00:00:00.000Z',
    signal: new AbortController().signal,
    allowExternalSideEffects: false,
  }
}

const checks = []
function record(name, ok, detail) {
  checks.push({ name, ok, detail })
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) throw new Error('DATABASE_URL is required')

  // The application role deliberately, not the migrator: `aivoya_app` does not bypass row-level
  // security, so this is the connection whose reads can silently come back empty.
  const pg = new Client({ connectionString: databaseUrl })
  await pg.connect()
  const sqlite = createClient({
    url: process.env.WEB_DATABASE_URL ?? `file:${fileURLToPath(new URL('../apps/web/dev.db', import.meta.url))}`,
  })

  try {
    const evidenceBackend = createPostgresEvidenceBackend({
      tenantId: TENANT,
      executor: createPostgresExecutor(pg),
    })
    const leadBackend = createSqliteLeadBackend({
      tenantId: TENANT,
      executor: createLibsqlExecutor(sqlite),
    })

    // --- product.read-evidence, against Postgres -------------------------------------------
    const evidence = await invokePort(
      productReadEvidencePort,
      context(),
      { productId: PRODUCT, knowledgeVersionId: VERSION },
      evidenceBackend,
    )
    record('product.read-evidence served by a non-fixture backend', evidence.providerKey === 'postgres-knowledge', evidence.providerKey)
    record('product.read-evidence returned evidence rows', evidence.response.segments.length === 4, `${evidence.response.segments.length} segments`)
    record(
      'every locator variant survived narrowing',
      new Set(evidence.response.segments.map((s) => s.locator.type)).size === 4,
      evidence.response.segments.map((s) => s.locator.type).join(','),
    )
    record(
      'confidence arrived on the 0..1 scale the agent contracts use',
      evidence.response.segments.every((s) => s.confidence > 0 && s.confidence <= 1),
      evidence.response.segments.map((s) => s.confidence).join(','),
    )
    // The digest check inside the port ran against real stored bytes; reaching here means every
    // excerpt still matches the digest recorded beside it.
    record('stored excerpts still match their recorded digests', true, 'PORT_EVIDENCE_TAMPERED not raised')

    // --- the same call, served by the fixture backend --------------------------------------
    const recordedFixtures = {
      [evidence.requestFingerprint]: {
        knowledge_version_id: VERSION,
        tenant_id: TENANT,
        segments: evidence.response.segments.map((segment) => ({
          id: segment.segmentId,
          productFileId: segment.productFileRef,
          locatorType: segment.locator.type,
          pageNumber: segment.locator.type === 'PAGE' ? segment.locator.pageNumber : null,
          slideNumber: segment.locator.type === 'SLIDE' ? segment.locator.slideNumber : null,
          sheetName: segment.locator.type === 'SHEET_CELL' ? segment.locator.sheetName : null,
          cellRange: segment.locator.type === 'SHEET_CELL' ? segment.locator.cellRange : null,
          startOffset: segment.locator.type === 'TEXT_RANGE' ? segment.locator.startOffset : null,
          endOffset: segment.locator.type === 'TEXT_RANGE' ? segment.locator.endOffset : null,
          startMs: segment.locator.type === 'TIME_RANGE' ? segment.locator.startMs : null,
          endMs: segment.locator.type === 'TIME_RANGE' ? segment.locator.endMs : null,
          excerpt: segment.excerpt,
          excerptSha256: segment.excerptSha256,
          confidence: Math.round(segment.confidence * 100),
          createdAt: segment.capturedAt,
        })),
      },
    }
    const fixtureBackend = createPortableCaseBackend({
      readProviderFixture: async (fixtureId) => {
        const hit = recordedFixtures[fixtureId]
        if (!hit) throw new Error('no such fixture')
        return hit
      },
    })
    const viaFixture = await invokePort(
      productReadEvidencePort,
      context(),
      { productId: PRODUCT, knowledgeVersionId: VERSION },
      fixtureBackend,
    )
    record('the same call served by the fixture backend reports a different provider', viaFixture.providerKey === 'portable-case', viaFixture.providerKey)
    record(
      'fixture and real backend agree on the normalized response',
      JSON.stringify(viaFixture.response) === JSON.stringify(evidence.response),
      'byte-identical after normalization',
    )

    // --- a wrong pairing must resolve to nothing -------------------------------------------
    let wrongProductRefused = false
    try {
      await invokePort(
        productReadEvidencePort,
        context(),
        { productId: '11111111-0000-4000-8000-0000000000ff', knowledgeVersionId: VERSION },
        evidenceBackend,
      )
    } catch (error) {
      wrongProductRefused = error?.code === 'PORT_FIXTURE_NOT_FOUND'
    }
    record('a version paired with the wrong product resolves to nothing', wrongProductRefused, 'PORT_FIXTURE_NOT_FOUND')

    // --- another tenant must see nothing ----------------------------------------------------
    const otherTenant = '00000000-0000-4000-8000-0000000000ff'
    const foreignBackend = createPostgresEvidenceBackend({
      tenantId: otherTenant,
      executor: createPostgresExecutor(pg),
    })
    let foreignRefused = false
    try {
      await invokePort(
        productReadEvidencePort,
        context(otherTenant),
        { productId: PRODUCT, knowledgeVersionId: VERSION },
        foreignBackend,
      )
    } catch (error) {
      foreignRefused = error?.code === 'PORT_FIXTURE_NOT_FOUND'
    }
    record('row-level security hides this tenant’s evidence from another tenant', foreignRefused, 'PORT_FIXTURE_NOT_FOUND')

    // --- lead.read, against SQLite ----------------------------------------------------------
    const lead = await invokePort(leadReadPort, context(), { leadId: LEAD }, leadBackend)
    record('lead.read served by a non-fixture backend', lead.providerKey === 'sqlite-lead-store', lead.providerKey)
    record('lead.read decoded its JSON columns', Array.isArray(lead.response.sourceRefs) && lead.response.sourceRefs.length === 2, lead.response.sourceRefs.join(','))
    record('lead.read normalized its timestamps to UTC Z form', lead.response.updatedAt.endsWith('Z'), lead.response.updatedAt)

    let foreignLeadRefused = false
    try {
      await invokePort(
        leadReadPort,
        context(otherTenant),
        { leadId: LEAD },
        createSqliteLeadBackend({ tenantId: otherTenant, executor: createLibsqlExecutor(sqlite) }),
      )
    } catch (error) {
      foreignLeadRefused = error?.code === 'PORT_FIXTURE_NOT_FOUND'
    }
    record('the lead is invisible to another tenant', foreignLeadRefused, 'PORT_FIXTURE_NOT_FOUND')
  } finally {
    await pg.end()
    sqlite.close?.()
  }

  const width = Math.max(...checks.map((c) => c.name.length))
  for (const check of checks) {
    console.log(`${check.ok ? 'ok  ' : 'FAIL'} ${check.name.padEnd(width)}  ${check.detail}`)
  }
  const failed = checks.filter((c) => !c.ok).length
  console.log(`\n${checks.length - failed}/${checks.length} checks passed`)
  process.exitCode = failed === 0 ? 0 : 1
}

await main()
