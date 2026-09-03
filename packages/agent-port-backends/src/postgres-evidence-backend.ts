import type { PortBackend, PortId } from '@aivoya/agent-ports'

import type { SqlExecutor, SqlQuery } from './sql-executor.js'

/**
 * Serves `product.read-evidence` from the tenant knowledge store in Postgres —
 * `knowledge_evidence`, joined up through `knowledge_versions` and `knowledge_entries`.
 *
 * This is the second implementation of `PortBackend`. The first, `createPortableCaseBackend`,
 * replays recorded responses out of a portable case. Both satisfy the same frozen contract, and
 * `PortResponseEnvelope.providerKey` is what tells the two apart after the fact.
 */
export const POSTGRES_EVIDENCE_PROVIDER_KEY = 'postgres-knowledge'

/**
 * Tenant comes in at construction rather than per call because `PortBackend.fetch` receives only
 * the request fingerprint, the port id and the request — never the `PortCallContext` that holds
 * `tenantId`. Binding the tenant to the backend instance is the honest way to close that gap: one
 * backend instance can only ever read one tenant's rows, and the assembly point, which does have
 * the context, decides which tenant that is.
 */
export interface PostgresEvidenceBackendOptions {
  readonly tenantId: string
  readonly executor: SqlExecutor
}

/**
 * Does the version exist, and does it belong to the product the caller named?
 *
 * Answering these together matters: `product.read-evidence` is keyed on a (productId,
 * knowledgeVersionId) pair, and a version that belongs to a different product must resolve to
 * nothing. Filtering the evidence read alone would return an empty segment list for that case,
 * which the Agent would read as "this product has no evidence" rather than "you asked the wrong
 * question".
 */
const VERSION_SQL = `
  select kv.id as "id"
  from knowledge_versions kv
  join knowledge_entries kn
    on kn.tenant_id = kv.tenant_id
   and kn.id = kv.entry_id
  where kv.id = $1
    and kn.product_id = $2
    and kv.tenant_id = $3
  limit 1
`

/**
 * `created_at` is rendered to an ISO-8601 string in SQL rather than handed back as a `Date`.
 *
 * The port's response contract types `capturedAt` as a string, and letting a driver decide how a
 * `timestamptz` becomes a JavaScript value is exactly the kind of detail that differs between
 * drivers and turns into a cross-environment fingerprint mismatch.
 *
 * The ordering is not cosmetic either. The segment list is fingerprinted downstream, so an
 * unordered read would produce a different fingerprint for identical data from one run to the
 * next. `id` breaks ties on identical timestamps.
 */
const EVIDENCE_SQL = `
  select
    ke.id                 as "id",
    ke.product_file_id    as "productFileId",
    ke.locator_type::text as "locatorType",
    ke.archive_entry_path as "archiveEntryPath",
    ke.page_number        as "pageNumber",
    ke.paragraph_number   as "paragraphNumber",
    ke.table_number       as "tableNumber",
    ke.slide_number       as "slideNumber",
    ke.sheet_name         as "sheetName",
    ke.cell_range         as "cellRange",
    ke.start_offset       as "startOffset",
    ke.end_offset         as "endOffset",
    ke.start_ms           as "startMs",
    ke.end_ms             as "endMs",
    ke.excerpt            as "excerpt",
    ke.excerpt_sha256     as "excerptSha256",
    ke.confidence         as "confidence",
    to_char(ke.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "createdAt"
  from knowledge_evidence ke
  where ke.knowledge_version_id = $1
    and ke.tenant_id = $2
  order by ke.created_at asc, ke.id asc
`

function isEvidenceRequest(value: unknown): value is { productId: string; knowledgeVersionId: string } {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.productId === 'string' && typeof record.knowledgeVersionId === 'string'
}

async function applyTenant(query: SqlQuery, tenantId: string): Promise<void> {
  // Transaction-local, so it cannot leak to the next borrower of a pooled connection.
  await query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
}

export function createPostgresEvidenceBackend(options: PostgresEvidenceBackendOptions): PortBackend {
  const { tenantId, executor } = options
  return {
    providerKey: POSTGRES_EVIDENCE_PROVIDER_KEY,
    fetch: async (_requestFingerprint: string, portId: PortId, request: unknown) => {
      // A backend registered against the wrong port would otherwise answer with evidence rows for
      // a question about something else entirely.
      if (portId !== 'product.read-evidence') return undefined
      if (!isEvidenceRequest(request)) return undefined

      return executor.transaction(async (query) => {
        await applyTenant(query, tenantId)

        const versions = await query(VERSION_SQL, [
          request.knowledgeVersionId,
          request.productId,
          tenantId,
        ])
        // Undefined rather than an empty response: `invokePort` turns it into
        // PORT_FIXTURE_NOT_FOUND, which is the truthful answer to "no such version for this
        // product". An empty segment list would claim the version exists and holds no evidence.
        if (versions.length === 0) return undefined

        const segments = await query(EVIDENCE_SQL, [request.knowledgeVersionId, tenantId])

        return {
          knowledge_version_id: request.knowledgeVersionId,
          // Carried so `invokePort`'s tenant check has something to check. Without it the check
          // passes for every payload, including one this backend scoped wrongly.
          tenant_id: tenantId,
          segments,
        }
      })
    },
  }
}
