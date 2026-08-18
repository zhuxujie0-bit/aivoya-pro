// Development data for the two real Port backends.
//
// EVERY ROW THIS SCRIPT WRITES IS INVENTED. Both stores were empty — the official
// `db:seed` creates a tenant, users, roles, plans and quota, and stops there, so
// there is no product, no knowledge evidence and no lead anywhere. Nothing here
// came from a customer, a crawl, or a provider.
//
// That distinction is the whole reason this file is separate from the backends it
// feeds. Saying "the backend reads real rows from Postgres" is true. Saying "the
// backend reads real business data" would not be, and an empty database is exactly
// the condition under which "connected" and "not connected" look identical from
// the outside.
//
// Idempotent: re-running changes nothing, so it is safe to run before every check.
//
//   node scripts/seed-d1-real-backend-dev-data.mjs
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

import { config as loadEnv } from 'dotenv'
import { Client } from 'pg'

// `URL.pathname` keeps percent-encoding, and this repository lives under a path with a space and
// non-ASCII characters in it, so the encoded form names no file that exists.
loadEnv({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true })
loadEnv({ path: fileURLToPath(new URL('../.env.example', import.meta.url)), quiet: true })

/** The tenant `packages/database/prisma/seed.ts` creates. Both stores use it, so one run context reaches both. */
export const DEV_TENANT_ID = '00000000-0000-4000-8000-000000000001'
const DEV_ACTOR_ID = '00000000-0000-4000-8000-000000000101'

export const DEV_PRODUCT_ID = '11111111-0000-4000-8000-000000000001'
const DEV_UPLOAD_ID = '11111111-0000-4000-8000-000000000002'
const DEV_PRODUCT_FILE_ID = '11111111-0000-4000-8000-000000000003'
const DEV_KNOWLEDGE_ENTRY_ID = '11111111-0000-4000-8000-000000000004'
export const DEV_KNOWLEDGE_VERSION_ID = '11111111-0000-4000-8000-000000000005'

export const DEV_LEAD_ID = 'lead-d1-000000000001'

/**
 * Four locator variants, so the port's discriminated union is exercised rather than assumed.
 *
 * Each row is shape-clean, and not by choice: `knowledge_evidence_locator_shape` is a CHECK
 * constraint that permits exactly the columns the declared `locator_type` owns and requires every
 * other coordinate column to be NULL. A row carrying leftovers from an earlier shape cannot be
 * written to this table at all. The port narrows the row anyway — a type that wide should not be
 * trusted at a boundary just because today's schema happens to be strict — but the narrowing
 * cannot be demonstrated with real rows, so the backend's own tests cover it with a fake source
 * instead.
 */
const EVIDENCE = [
  {
    id: '11111111-0000-4000-8000-00000000000a',
    locatorType: 'PAGE',
    pageNumber: 12,
    slideNumber: null,
    sheetName: null,
    cellRange: null,
    startOffset: null,
    endOffset: null,
    startMs: null,
    endMs: null,
    excerpt: 'Continuous operating range is -20 °C to 65 °C at up to 95% relative humidity, non-condensing.',
    confidence: 91,
    createdAt: '2026-08-01T02:15:00.000Z',
  },
  {
    id: '11111111-0000-4000-8000-00000000000b',
    locatorType: 'SHEET_CELL',
    pageNumber: null,
    slideNumber: null,
    sheetName: 'Certifications',
    cellRange: 'B7:D9',
    startOffset: null,
    endOffset: null,
    startMs: null,
    endMs: null,
    excerpt: 'IEC 62443-4-2 SL2 assessed by an accredited third-party laboratory; certificate valid through 2028-03.',
    confidence: 78,
    createdAt: '2026-08-01T02:15:01.000Z',
  },
  {
    id: '11111111-0000-4000-8000-00000000000c',
    locatorType: 'TEXT_RANGE',
    pageNumber: null,
    slideNumber: null,
    sheetName: null,
    cellRange: null,
    startOffset: 1024,
    endOffset: 1180,
    startMs: null,
    endMs: null,
    excerpt: 'Mean time between failures is 210,000 hours at 40 °C ambient, per the vendor reliability model.',
    confidence: 55,
    createdAt: '2026-08-01T02:15:02.000Z',
  },
  {
    id: '11111111-0000-4000-8000-00000000000d',
    locatorType: 'WHOLE_FILE',
    pageNumber: null,
    slideNumber: null,
    sheetName: null,
    cellRange: null,
    startOffset: null,
    endOffset: null,
    startMs: null,
    endMs: null,
    excerpt: 'Datasheet revision D supersedes revision C in full; revision C must not be quoted.',
    confidence: 64,
    createdAt: '2026-08-01T02:15:03.000Z',
  },
]

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

async function seedPostgres() {
  const url = process.env.DATABASE_DIRECT_URL
  if (!url) throw new Error('DATABASE_DIRECT_URL is required')
  const client = new Client({ connectionString: url })
  await client.connect()
  try {
    await client.query('begin')
    // Same preamble the official seed uses: the owner role owns these tables, and row-level
    // security still applies to it, so the tenant has to be set even for a write.
    await client.query('set local role aivoya_owner')
    await client.query(`select set_config('app.tenant_id', $1, true)`, [DEV_TENANT_ID])
    await client.query(`select set_config('app.actor_id', $1, true)`, [DEV_ACTOR_ID])

    // `updated_at` is maintained by Prisma's `@updatedAt` on the client side, not by a column
    // default, so raw SQL has to supply it. Fixed rather than `now()` so a re-run of this script
    // cannot change a value that a fingerprint is computed over.
    const stamp = '2026-08-01T02:10:00Z'

    await client.query(
      `insert into products (id, tenant_id, name, description, status, created_by_id, updated_by_id, created_at, updated_at)
       values ($1, $2, $3, $4, 'ACTIVE', $5, $5, $6, $6)
       on conflict (id) do nothing`,
      [DEV_PRODUCT_ID, DEV_TENANT_ID, 'D1 development product', 'Invented product used to exercise the real evidence backend.', DEV_ACTOR_ID, stamp],
    )

    // `file_uploads_completed_shape` requires a COMPLETED row to carry the verified facts as well
    // as the declared ones — completed_at, detected_mime_type, verified_size and sha256 together.
    // A half-filled "completed" upload is refused by the table, not merely discouraged.
    await client.query(
      `insert into file_uploads (
         id, tenant_id, provider_key, provider_upload_id, object_key, original_name,
         declared_mime_type, declared_size, declared_sha256,
         detected_mime_type, verified_size, sha256,
         status, part_size, part_count,
         expires_at, completed_at, created_by_id, created_at, updated_at
       ) values ($1, $2, 'local-dev', 'd1-dev-upload', $3, 'd1-datasheet.pdf',
         'application/pdf', 82944, $4,
         'application/pdf', 82944, $4,
         'COMPLETED', 5242880, 1,
         '2026-12-31T00:00:00Z', $6, $5, $6, $6)
       on conflict (id) do nothing`,
      [DEV_UPLOAD_ID, DEV_TENANT_ID, 'tenant/dev/d1-datasheet.pdf', sha256('d1-datasheet'), DEV_ACTOR_ID, stamp],
    )

    await client.query(
      `insert into product_files (
         id, tenant_id, product_id, upload_id, object_key, original_name, mime_type,
         size, sha256, kind, status, created_by_id, created_at, updated_at
       ) values ($1, $2, $3, $4, $5, 'd1-datasheet.pdf', 'application/pdf',
         82944, $6, 'DOCUMENT', 'PARSED', $7, $8, $8)
       on conflict (id) do nothing`,
      [DEV_PRODUCT_FILE_ID, DEV_TENANT_ID, DEV_PRODUCT_ID, DEV_UPLOAD_ID, 'tenant/dev/d1-datasheet.pdf', sha256('d1-datasheet'), DEV_ACTOR_ID, stamp],
    )

    await client.query(
      `insert into knowledge_entries (
         id, tenant_id, product_id, dimension, status, current_version_number,
         created_by_id, updated_by_id, created_at, updated_at
       ) values ($1, $2, $3, 'FACTS', 'ACTIVE', 1, $4, $4, $5, $5)
       on conflict (id) do nothing`,
      [DEV_KNOWLEDGE_ENTRY_ID, DEV_TENANT_ID, DEV_PRODUCT_ID, DEV_ACTOR_ID, stamp],
    )

    await client.query(
      `insert into knowledge_versions (
         id, tenant_id, entry_id, version_number, title, body, confidence, origin, created_by_id, created_at
       ) values ($1, $2, $3, 1, 'Environmental and certification facts',
         'Facts extracted from datasheet revision D.', 84, 'AI_EXTRACTED', $4, $5)
       on conflict (id) do nothing`,
      [DEV_KNOWLEDGE_VERSION_ID, DEV_TENANT_ID, DEV_KNOWLEDGE_ENTRY_ID, DEV_ACTOR_ID, stamp],
    )

    for (const row of EVIDENCE) {
      await client.query(
        `insert into knowledge_evidence (
           id, tenant_id, knowledge_version_id, product_file_id, locator_type,
           page_number, slide_number, sheet_name, cell_range,
           start_offset, end_offset, start_ms, end_ms,
           excerpt, excerpt_sha256, confidence, created_at
         ) values ($1, $2, $3, $4, $5::"EvidenceLocatorType",
           $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
         on conflict (id) do nothing`,
        [
          row.id, DEV_TENANT_ID, DEV_KNOWLEDGE_VERSION_ID, DEV_PRODUCT_FILE_ID, row.locatorType,
          row.pageNumber, row.slideNumber, row.sheetName, row.cellRange,
          row.startOffset, row.endOffset, row.startMs, row.endMs,
          row.excerpt, sha256(row.excerpt), row.confidence, row.createdAt,
        ],
      )
    }

    await client.query('commit')
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    await client.end()
  }
}

async function seedSqliteLead() {
  // Written through Prisma rather than raw SQL on purpose: the lead store's DateTime and Json
  // columns are stored in whatever encoding Prisma chooses, and seeding by hand would produce a
  // row the application itself would never write — which would make the backend correct only
  // against this script.
  const { PrismaClient } = await import('@prisma/client')
  const { PrismaLibSql } = await import('@prisma/adapter-libsql')
  const url = process.env.WEB_DATABASE_URL ?? `file:${fileURLToPath(new URL('../apps/web/dev.db', import.meta.url))}`
  const prisma = new PrismaClient({ adapter: new PrismaLibSql({ url }) })
  try {
    await prisma.lead.upsert({
      where: { id: DEV_LEAD_ID },
      update: {},
      create: {
        id: DEV_LEAD_ID,
        tenantId: DEV_TENANT_ID,
        dedupKey: 'd1-dev-lead',
        companyId: 'company-d1-000000000001',
        contactId: 'contact-d1-000000000001',
        stage: 'qualified',
        sourceIds: ['source-d1-directory', 'source-d1-tradeshow'],
        evidenceIds: ['lead-evidence-d1-a', 'lead-evidence-d1-b'],
        scores: { credibility: 0.82, maturity: 0.64, priority: 0.9 },
        verificationStatus: 'verified',
        currentCredibilityScore: 0.82,
        currentMaturityScore: 0.64,
        currentPriorityScore: 0.9,
        conversionProbability: 0.37,
        conversionState: 'calibrated',
        scoreUpdatedAt: new Date('2026-08-02T09:30:00.000Z'),
        updatedAt: new Date('2026-08-02T09:30:00.000Z'),
      },
    })
  } finally {
    await prisma.$disconnect()
  }
}

/**
 * The Xiwei `extract-completed` portable case, mirrored into Postgres.
 *
 * This exists so one Agent can be run twice over the same case — once reading evidence out of the
 * case directory, once reading it out of the database — and the two outputs compared. For that
 * comparison to mean anything the rows have to reproduce the case's evidence exactly, so the ids,
 * tenant, product file, claims, timestamps and confidences below are copied from
 * `packages/buyer-qualification/test/fixtures/xiwei-portable/extract-completed/evidence/`.
 *
 * Which means: the connection, the SQL, the row-level security and the read path are real; the
 * provenance of the data is the fixture. Both halves of that sentence matter.
 */
const XIWEI_CASE_TENANT_ID = '11111111-1111-4111-8111-111111111111'
const XIWEI_CASE_PRODUCT_FILE_ID = '44444444-4444-4444-8444-444444444444'
const XIWEI_CASE_PRODUCT_ID = '44444444-4444-4444-8444-000000000001'
const XIWEI_CASE_UPLOAD_ID = '44444444-4444-4444-8444-000000000002'
const XIWEI_CASE_ENTRY_ID = '44444444-4444-4444-8444-000000000003'
const XIWEI_CASE_VERSION_ID = '44444444-4444-4444-8444-000000000004'

const XIWEI_CASE_EVIDENCE = [
  {
    id: 'e1000000-0000-4000-8000-000000000001',
    claim: 'The datasheet names the product Aurora 5000.',
    capturedAt: '2026-08-01T00:00:00.000Z',
    confidence: 95,
  },
  {
    id: 'e1000000-0000-4000-8000-000000000002',
    claim: 'The datasheet states that OEM service is supported.',
    capturedAt: '2026-08-01T00:00:00.000Z',
    confidence: 90,
  },
]

async function seedXiweiCaseTenant() {
  const url = process.env.DATABASE_DIRECT_URL
  if (!url) throw new Error('DATABASE_DIRECT_URL is required')
  const client = new Client({ connectionString: url })
  await client.connect()
  try {
    await client.query('begin')
    await client.query('set local role aivoya_owner')
    await client.query(`select set_config('app.tenant_id', $1, true)`, [XIWEI_CASE_TENANT_ID])
    await client.query(`select set_config('app.actor_id', $1, true)`, [DEV_ACTOR_ID])

    const stamp = '2026-08-01T00:00:00Z'

    // `tenants.created_by_id` is the one foreign key here that points at a user, so the tenant the
    // official seed created supplies the author. `products.created_by_id` has no such constraint.
    await client.query(
      `insert into tenants (id, slug, name, status, created_by_id, created_at, updated_at)
       values ($1, 'xiwei-portable-case', 'Xiwei portable case tenant', 'ACTIVE', $2, $3, $3)
       on conflict (id) do nothing`,
      [XIWEI_CASE_TENANT_ID, DEV_ACTOR_ID, stamp],
    )

    await client.query(
      `insert into products (id, tenant_id, name, status, created_by_id, updated_by_id, created_at, updated_at)
       values ($1, $2, 'Aurora 5000', 'ACTIVE', $3, $3, $4, $4)
       on conflict (id) do nothing`,
      [XIWEI_CASE_PRODUCT_ID, XIWEI_CASE_TENANT_ID, DEV_ACTOR_ID, stamp],
    )

    await client.query(
      `insert into file_uploads (
         id, tenant_id, provider_key, provider_upload_id, object_key, original_name,
         declared_mime_type, declared_size, declared_sha256,
         detected_mime_type, verified_size, sha256,
         status, part_size, part_count, expires_at, completed_at, created_by_id, created_at, updated_at
       ) values ($1, $2, 'local-dev', 'xiwei-case-upload', $3, 'product.txt',
         'text/plain', 4096, $4, 'text/plain', 4096, $4,
         'COMPLETED', 5242880, 1, '2026-12-31T00:00:00Z', $6, $5, $6, $6)
       on conflict (id) do nothing`,
      [XIWEI_CASE_UPLOAD_ID, XIWEI_CASE_TENANT_ID, 'tenant/xiwei-case/product.txt', sha256('xiwei-case-product'), DEV_ACTOR_ID, stamp],
    )

    await client.query(
      `insert into product_files (
         id, tenant_id, product_id, upload_id, object_key, original_name, mime_type,
         size, sha256, kind, status, created_by_id, created_at, updated_at
       ) values ($1, $2, $3, $4, $5, 'product.txt', 'text/plain', 4096, $6, 'DOCUMENT', 'PARSED', $7, $8, $8)
       on conflict (id) do nothing`,
      [XIWEI_CASE_PRODUCT_FILE_ID, XIWEI_CASE_TENANT_ID, XIWEI_CASE_PRODUCT_ID, XIWEI_CASE_UPLOAD_ID, 'tenant/xiwei-case/product.txt', sha256('xiwei-case-product'), DEV_ACTOR_ID, stamp],
    )

    await client.query(
      `insert into knowledge_entries (
         id, tenant_id, product_id, dimension, status, current_version_number, created_by_id, updated_by_id, created_at, updated_at
       ) values ($1, $2, $3, 'FACTS', 'ACTIVE', 1, $4, $4, $5, $5)
       on conflict (id) do nothing`,
      [XIWEI_CASE_ENTRY_ID, XIWEI_CASE_TENANT_ID, XIWEI_CASE_PRODUCT_ID, DEV_ACTOR_ID, stamp],
    )

    await client.query(
      `insert into knowledge_versions (
         id, tenant_id, entry_id, version_number, title, body, confidence, origin, created_by_id, created_at
       ) values ($1, $2, $3, 1, 'Aurora 5000 facts', 'Facts extracted from the product datasheet.', 92, 'AI_EXTRACTED', $4, $5)
       on conflict (id) do nothing`,
      [XIWEI_CASE_VERSION_ID, XIWEI_CASE_TENANT_ID, XIWEI_CASE_ENTRY_ID, DEV_ACTOR_ID, stamp],
    )

    for (const row of XIWEI_CASE_EVIDENCE) {
      await client.query(
        `insert into knowledge_evidence (
           id, tenant_id, knowledge_version_id, product_file_id, locator_type,
           excerpt, excerpt_sha256, confidence, created_at
         ) values ($1, $2, $3, $4, 'WHOLE_FILE', $5, $6, $7, $8)
         on conflict (id) do nothing`,
        [row.id, XIWEI_CASE_TENANT_ID, XIWEI_CASE_VERSION_ID, XIWEI_CASE_PRODUCT_FILE_ID, row.claim, sha256(row.claim), row.confidence, row.capturedAt],
      )
    }

    await client.query('commit')
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    await client.end()
  }
}

async function main() {
  await seedPostgres()
  await seedXiweiCaseTenant()
  await seedSqliteLead()
  // Ids only. The connection strings these were written through stay out of stdout.
  console.log(JSON.stringify({
    tenantId: DEV_TENANT_ID,
    productId: DEV_PRODUCT_ID,
    knowledgeVersionId: DEV_KNOWLEDGE_VERSION_ID,
    evidenceRows: EVIDENCE.length,
    leadId: DEV_LEAD_ID,
    xiweiCaseTenantId: XIWEI_CASE_TENANT_ID,
    xiweiCaseEvidenceRows: XIWEI_CASE_EVIDENCE.length,
    provenance: {
      evidenceAndLead: 'invented-development-data',
      xiweiCaseRows: 'copied from the xiwei extract-completed portable case, so the two runs are comparable',
    },
  }, null, 2))
}

await main()
