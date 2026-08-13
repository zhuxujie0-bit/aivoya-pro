import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

import {
  computeAgentCanonicalFingerprint,
  agentEvidenceRefSchema,
  xiweiSkillInputSchema,
  xiweiSkillResultSchema,
  type AgentEvidenceRef,
  type AgentSkillInput,
  type XiweiPersistedEvidenceBundleArtifactRef,
  xiweiSourceLineageSchema,
  type XiweiSourceLineage,
} from '@aivoya/contracts'
import {
  buildProductQualificationProfileVersion,
  createXiweiPortableModule,
  XIWEI_EVIDENCE_BUNDLE_STORE_ADAPTER_ID,
  XIWEI_EXTRACTION_FIXTURE_ADAPTER_ID,
  XIWEI_PROFILE_STORE_ADAPTER_ID,
} from '@aivoya/buyer-qualification'
import {
  preparedAgentExecutionSchema,
  type PortableAgentModule,
  type PortableReadPorts,
  type PortableResolvedArtifact,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'
import type {
  ProductQualificationEvidenceDescriptor,
  StructuredProductQualificationProfileIngestionInput,
} from '@aivoya/buyer-qualification'

import type { DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'
import {
  KnowledgeStore,
  type ReadExtractionEvidenceResult,
} from '../knowledge/knowledge-store.js'
import { ProductQualificationProfileStore } from '../qualification/product-qualification-profile-store.js'
import { ProductQualificationProfileIngestionService } from '../qualification/product-qualification-profile-ingestion.service.js'
import {
  AgentRunStore,
  type AgentJobClaim,
} from './agent-run-store.js'

type Tx = Prisma.TransactionClient

// ---------------------------------------------------------------------------
// Error boundary
// ---------------------------------------------------------------------------

/**
 * Adapter integrity failures. These codes deliberately never match the Xiwei
 * module safe-failure pattern (`/^XIWEI_[A-Z0-9_]+/`): an integrity problem
 * must abort the claimed-worker transaction, never degrade into a persisted
 * business `failed` receipt.
 */
export const XIWEI_PROFILE_RUNTIME_ERROR_CODES = Object.freeze([
  'POSTGRES_XIWEI_RUN_MISMATCH',
  'POSTGRES_XIWEI_CLAIM_MISMATCH',
  'POSTGRES_XIWEI_INPUT_INVALID',
  'POSTGRES_XIWEI_SNAPSHOT_MISSING',
  'POSTGRES_XIWEI_SNAPSHOT_INVALID',
  'POSTGRES_XIWEI_BINDING_MISMATCH',
  'POSTGRES_XIWEI_ARTIFACT_NOT_FOUND',
  'POSTGRES_XIWEI_ARTIFACT_AMBIGUOUS',
  'POSTGRES_XIWEI_ARTIFACT_READ_UNSUPPORTED',
  'POSTGRES_XIWEI_PREDECESSOR_NOT_FOUND',
  'POSTGRES_XIWEI_EVIDENCE_NOT_FOUND',
  'POSTGRES_XIWEI_EVIDENCE_UNSUPPORTED',
  'POSTGRES_XIWEI_FIXTURE_NOT_FOUND',
  'POSTGRES_XIWEI_MUTATION_UNSUPPORTED',
  'POSTGRES_XIWEI_PREPARED_INVALID',
] as const)

export type XiweiProfileRuntimeErrorCode = (typeof XIWEI_PROFILE_RUNTIME_ERROR_CODES)[number]

export class XiweiProfileRuntimeError extends Error {
  readonly code: XiweiProfileRuntimeErrorCode

  constructor(code: XiweiProfileRuntimeErrorCode, message: string) {
    super(message)
    this.name = 'XiweiProfileRuntimeError'
    this.code = code
  }
}

function fail(code: XiweiProfileRuntimeErrorCode, message: string): never {
  throw new XiweiProfileRuntimeError(code, message)
}

function compareUtf16CodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

// ---------------------------------------------------------------------------
// Provider-neutral extraction snapshot (frozen read-port contract)
// ---------------------------------------------------------------------------

export const XIWEI_EXTRACTION_SNAPSHOT_SCHEMA_VERSION = 'xiwei-extraction-snapshot/1'

export type XiweiExtractionSnapshotObservation = Readonly<Record<string, unknown>> & {
  readonly segmentIds?: readonly string[]
}

export interface XiweiExtractionSnapshotSegment {
  readonly segmentId: string
  readonly evidenceId: string
  readonly knowledgeVersionId: string
}

/**
 * The immutable provider-neutral extraction record. `sourceBytes` carries the
 * exact UTF-8 source text; `sourceFileSha256` binds those bytes so the bytes
 * themselves stay out of the fingerprint. KnowledgeStore never reconstructs
 * these values — they only ever come from this snapshot.
 */
export interface XiweiExtractionSnapshotV1 {
  readonly schemaVersion: string
  readonly fingerprint: string
  readonly tenantId: string
  readonly productId: string
  readonly productFileId: string
  readonly parseJobId: string
  readonly sourceId: string
  readonly sourceBytes: string
  readonly sourceFileSha256: string
  readonly capturedAt: string
  readonly modelVersion: string
  readonly promptVersion: string
  readonly observations: readonly XiweiExtractionSnapshotObservation[]
  readonly segments: readonly XiweiExtractionSnapshotSegment[]
  readonly warnings?: readonly string[]
}

export type XiweiExtractionSnapshotFields =
  & Omit<XiweiExtractionSnapshotV1, 'schemaVersion' | 'sourceFileSha256' | 'fingerprint'>
  & { readonly fingerprint?: string }

function canonicalSnapshotPayload(snapshot: XiweiExtractionSnapshotV1) {
  return {
    schemaVersion: snapshot.schemaVersion,
    tenantId: snapshot.tenantId,
    productId: snapshot.productId,
    productFileId: snapshot.productFileId,
    parseJobId: snapshot.parseJobId,
    sourceId: snapshot.sourceId,
    sourceFileSha256: snapshot.sourceFileSha256,
    capturedAt: snapshot.capturedAt,
    modelVersion: snapshot.modelVersion,
    promptVersion: snapshot.promptVersion,
    observations: snapshot.observations.map((observation) => ({
      ...observation,
      ...(observation.segmentIds
        ? { segmentIds: [...observation.segmentIds].sort(compareUtf16CodeUnits) }
        : {}),
    })),
    segments: snapshot.segments,
    warnings: [...(snapshot.warnings ?? [])].sort(compareUtf16CodeUnits),
  }
}

/**
 * Lowercase SHA-256 of the canonical JSON for every snapshot field except
 * `fingerprint` and `sourceBytes`; `sourceFileSha256` binds the omitted bytes.
 * Set-like fields (observation segmentIds, warnings) use the accepted Xiwei
 * code-unit ordering before hashing; observation/segment list order stays
 * significant.
 */
export function computeXiweiExtractionSnapshotFingerprint(snapshot: XiweiExtractionSnapshotV1): string {
  return computeAgentCanonicalFingerprint(canonicalSnapshotPayload(snapshot))
}

/**
 * Assembles an immutable snapshot from provider-neutral fields, computing the
 * source digest and the replay fingerprint. A caller-supplied `fingerprint`
 * field is never trusted; it is always recomputed.
 */
export function createXiweiExtractionSnapshot(
  fields: XiweiExtractionSnapshotFields,
): XiweiExtractionSnapshotV1 {
  const base: XiweiExtractionSnapshotV1 = {
    schemaVersion: XIWEI_EXTRACTION_SNAPSHOT_SCHEMA_VERSION,
    fingerprint: '',
    tenantId: fields.tenantId,
    productId: fields.productId,
    productFileId: fields.productFileId,
    parseJobId: fields.parseJobId,
    sourceId: fields.sourceId,
    sourceBytes: fields.sourceBytes,
    sourceFileSha256: sha256Hex(fields.sourceBytes),
    capturedAt: fields.capturedAt,
    modelVersion: fields.modelVersion,
    promptVersion: fields.promptVersion,
    observations: fields.observations,
    segments: fields.segments,
    ...(fields.warnings ? { warnings: fields.warnings } : {}),
  }
  return { ...base, fingerprint: computeXiweiExtractionSnapshotFingerprint(base) }
}

/**
 * The frozen snapshot timestamp grammar: exact RFC 3339 UTC with millisecond
 * precision (`YYYY-MM-DDTHH:mm:ss.SSSZ`). Date-only values, offsets, missing
 * or extra fractional precision, and normalized impossible instants (e.g.
 * `2026-02-30T00:00:00.000Z`) are all rejected; the round-trip check pins the
 * string to one real instant.
 */
const STRICT_RFC3339_UTC_MILLIS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function parseStrictRfc3339UtcMillis(value: string): number {
  if (!STRICT_RFC3339_UTC_MILLIS.test(value)) return Number.NaN
  const time = new Date(value).getTime()
  return Number.isNaN(time) || new Date(time).toISOString() !== value ? Number.NaN : time
}

/**
 * The injected provider-neutral snapshot boundary. Implementations return the
 * immutable snapshot recorded for one parse job, or null when none exists.
 * Task 5B wires fixed synthetic in-memory snapshots only.
 */
export interface XiweiExtractionSnapshotPort {
  readExtractionSnapshot(parseJobId: string): Promise<XiweiExtractionSnapshotV1 | null>
}

// ---------------------------------------------------------------------------
// Evidence ref conversions (confidence: stored 0..100 integer / 100 only)
// ---------------------------------------------------------------------------

export interface KnowledgeEvidenceRefRow {
  readonly id: string
  readonly tenantId: string
  readonly productFileId: string
  readonly excerpt: string
  readonly confidence: number
  readonly createdAt: Date
}

/**
 * Converts a stored Knowledge evidence row into the shared evidence reference.
 * The only allowed confidence conversion is `storedConfidence / 100`.
 */
export function knowledgeEvidenceRowToAgentEvidenceRef(row: KnowledgeEvidenceRefRow): AgentEvidenceRef {
  return {
    id: row.id,
    tenantId: row.tenantId,
    referenceKind: 'knowledge_evidence',
    sourceType: 'tenant_document',
    sourceId: row.productFileId,
    claim: row.excerpt,
    capturedAt: row.createdAt.toISOString(),
    confidence: row.confidence / 100,
  }
}

export interface AgentArtifactEvidenceRefRow {
  readonly tenantId: string
  readonly evidenceId: string
  readonly referenceKind: string
  readonly sourceType: string
  readonly sourceId: string
  readonly claim: string
  readonly capturedAt: Date
  readonly observedAt: Date | null
  readonly expiresAt: Date | null
  readonly confidence: number
  readonly critical: boolean
}

/**
 * Rehydrates the exact evidence reference persisted beside an agent artifact.
 * `critical: false` and absent instants are omitted so refs round-trip
 * byte-identically to what the run originally projected.
 */
export function agentArtifactEvidenceRowToAgentEvidenceRef(row: AgentArtifactEvidenceRefRow): AgentEvidenceRef {
  return {
    id: row.evidenceId,
    tenantId: row.tenantId,
    referenceKind: row.referenceKind as AgentEvidenceRef['referenceKind'],
    sourceType: row.sourceType as AgentEvidenceRef['sourceType'],
    sourceId: row.sourceId,
    claim: row.claim,
    capturedAt: row.capturedAt.toISOString(),
    ...(row.observedAt ? { observedAt: row.observedAt.toISOString() } : {}),
    ...(row.expiresAt ? { expiresAt: row.expiresAt.toISOString() } : {}),
    confidence: row.confidence,
    ...(row.critical ? { critical: true } : {}),
  }
}

// ---------------------------------------------------------------------------
// Extraction read-model binding
// ---------------------------------------------------------------------------

export interface XiweiExtractionScope {
  readonly tenantId: string
  readonly productId: string
  readonly productFileId: string
  readonly parseJobId: string
}

export interface XiweiExtractionReadModel {
  readonly fixture: Record<string, unknown>
  readonly evidenceRefs: ReadonlyMap<string, AgentEvidenceRef>
}

/**
 * Exact-binds the injected extraction snapshot and the canonical KnowledgeStore
 * readback to the requested tenant/product/file/parse scope before `prepare`.
 * Any deviation fails closed; nothing is synthesized from KnowledgeStore
 * fields and no second normalization path is created.
 */
export function bindXiweiExtractionReadModel(input: {
  scope: XiweiExtractionScope
  asOf: string
  snapshot: XiweiExtractionSnapshotV1
  readback: ReadExtractionEvidenceResult
}): XiweiExtractionReadModel {
  const { scope, asOf, snapshot, readback } = input
  if (snapshot.schemaVersion !== XIWEI_EXTRACTION_SNAPSHOT_SCHEMA_VERSION) {
    fail('POSTGRES_XIWEI_SNAPSHOT_INVALID', 'unsupported extraction snapshot schema version')
  }
  if (snapshot.sourceFileSha256 !== sha256Hex(snapshot.sourceBytes)) {
    fail('POSTGRES_XIWEI_SNAPSHOT_INVALID', 'extraction snapshot source digest mismatch')
  }
  if (snapshot.fingerprint !== computeXiweiExtractionSnapshotFingerprint(snapshot)) {
    fail('POSTGRES_XIWEI_SNAPSHOT_INVALID', 'extraction snapshot fingerprint mismatch')
  }
  const capturedAt = parseStrictRfc3339UtcMillis(snapshot.capturedAt)
  const asOfInstant = new Date(asOf).getTime()
  if (Number.isNaN(capturedAt) || Number.isNaN(asOfInstant) || capturedAt > asOfInstant) {
    fail(
      'POSTGRES_XIWEI_SNAPSHOT_INVALID',
      'extraction snapshot capturedAt is not an exact RFC3339 UTC-millisecond instant within the run asOf',
    )
  }
  if (snapshot.tenantId !== scope.tenantId
    || snapshot.productId !== scope.productId
    || snapshot.productFileId !== scope.productFileId
    || snapshot.parseJobId !== scope.parseJobId) {
    fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'extraction snapshot scope disagrees with the requested scope')
  }
  if (snapshot.sourceId !== scope.productFileId) {
    fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'extraction snapshot source is not the requested product file')
  }
  if (readback.tenantId !== scope.tenantId
    || readback.productId !== scope.productId
    || readback.productFileId !== scope.productFileId
    || readback.parseJobId !== scope.parseJobId) {
    fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'knowledge readback scope disagrees with the requested scope')
  }
  if (readback.sourceFileSha256 !== snapshot.sourceFileSha256
    || readback.sourceFileSha256 !== sha256Hex(snapshot.sourceBytes)) {
    fail(
      'POSTGRES_XIWEI_BINDING_MISMATCH',
      'extraction snapshot source digest disagrees with the persisted ProductFile',
    )
  }

  const versionById = new Map(readback.versions.map((version) => [version.id, version]))
  for (const segment of snapshot.segments) {
    const version = versionById.get(segment.knowledgeVersionId)
    if (!version) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'extraction segment knowledge version is absent from the readback')
    }
    if (!version.evidence.some((evidence) => evidence.id === segment.evidenceId)) {
      fail('POSTGRES_XIWEI_EVIDENCE_NOT_FOUND', 'extraction segment evidence is absent from the readback')
    }
  }

  const evidenceRefs = new Map<string, AgentEvidenceRef>()
  for (const version of readback.versions) {
    for (const evidence of version.evidence) {
      if (evidence.productFileId !== scope.productFileId) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'knowledge evidence source is not the requested product file')
      }
      evidenceRefs.set(evidence.id, knowledgeEvidenceRowToAgentEvidenceRef({
        id: evidence.id,
        tenantId: readback.tenantId,
        productFileId: evidence.productFileId,
        excerpt: evidence.excerpt,
        confidence: evidence.confidence,
        createdAt: evidence.createdAt,
      }))
    }
  }

  return {
    fixture: {
      adapterId: XIWEI_EXTRACTION_FIXTURE_ADAPTER_ID,
      modelVersion: snapshot.modelVersion,
      promptVersion: snapshot.promptVersion,
      capturedAt: snapshot.capturedAt,
      sourceId: snapshot.sourceId,
      observations: structuredClone(snapshot.observations),
      segments: structuredClone(snapshot.segments),
      warnings: [...(snapshot.warnings ?? [])],
    },
    evidenceRefs,
  }
}

// ---------------------------------------------------------------------------
// Skill input reconstruction from the persisted safe snapshot
// ---------------------------------------------------------------------------

/**
 * The placeholder idempotency key used to rehydrate a full skill input from
 * the persisted safe snapshot. The snapshot strips the plaintext key, so this
 * value never enters the prepared output or any fingerprint.
 */
export const XIWEI_POSTGRES_WORKER_IDEMPOTENCY_KEY = 'xiwei-postgres-worker/1'

/**
 * Rebuilds the exact Xiwei skill input persisted as the run's safe input
 * snapshot, rebinding only the retry-mutable run/skill identity. The safe
 * snapshot of the reconstructed input is identical to the stored one.
 */
export function reconstructXiweiSkillInput(
  snapshot: unknown,
  identity: { agentRunId: string, skillRunId: string },
): AgentSkillInput {
  const source = (typeof snapshot === 'object' && snapshot !== null ? snapshot : {}) as {
    context?: unknown
    data?: unknown
    evidenceRefs?: unknown
  }
  const context = (typeof source.context === 'object' && source.context !== null
    ? source.context
    : {}) as Record<string, unknown>
  const candidate = {
    context: {
      ...context,
      agentRunId: identity.agentRunId,
      skillRunId: identity.skillRunId,
      idempotencyKey: XIWEI_POSTGRES_WORKER_IDEMPOTENCY_KEY,
    },
    data: source.data,
    evidenceRefs: source.evidenceRefs,
  }
  const data = source.data as {
    evidenceBundle?: { producer?: unknown }
    evidenceBundles?: Array<{ producer?: unknown }>
  }
  const bundleInputs = [
    ...(data?.evidenceBundle ? [data.evidenceBundle] : []),
    ...(data?.evidenceBundles ?? []),
  ]
  if (bundleInputs.some((bundle) => bundle.producer === undefined)) {
    fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'persisted Xiwei bundle input lacks exact producer identity')
  }
  const parsed = xiweiSkillInputSchema.safeParse(candidate)
  if (!parsed.success) {
    fail('POSTGRES_XIWEI_INPUT_INVALID', 'persisted safe input snapshot cannot be reconstructed')
  }
  return parsed.data
}

// ---------------------------------------------------------------------------
// Deterministic artifact storage identity
// ---------------------------------------------------------------------------

/**
 * Maps a prepared artifact identity to one deterministic agent_artifacts row
 * UUID (SHA-256 over the length-prefixed canonical encoding, shaped as a v4
 * UUID). Length-prefixing keeps part boundaries unambiguous for every
 * alphabet, so (`ab`, `c`) and (`a`, `bc`) can never collapse onto one row.
 * Replay of the same run re-derives the same row id so
 * `AgentRunStore.appendArtifact` converges instead of duplicating.
 */
export function xiweiArtifactStorageId(
  tenantId: string,
  agentRunId: string,
  artifactKey: string,
  artifactVersion: string,
): string {
  const encoded = ['xiwei-postgres-artifact', tenantId, agentRunId, artifactKey, artifactVersion]
    .map((part) => `${part.length}:${part}`)
    .join('|')
  const hex = createHash('sha256').update(encoded, 'utf8').digest('hex')
  const variant = '89ab'.charAt(Number.parseInt(hex.charAt(16), 16) % 4)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

// ---------------------------------------------------------------------------
// Read ports over canonical PostgreSQL state
// ---------------------------------------------------------------------------

export interface XiweiPostgresExtractionBinding {
  readonly parseJobId: string
  readonly snapshot: XiweiExtractionSnapshotV1
  readonly fixture: Record<string, unknown>
  readonly evidenceRefs: ReadonlyMap<string, AgentEvidenceRef>
}

export interface XiweiPostgresFixtureBinding {
  readonly fixture: Record<string, unknown>
  readonly evidenceRefs: readonly AgentEvidenceRef[]
}

export interface XiweiPostgresPredecessorBinding extends XiweiPostgresFixtureBinding {
  readonly profileVersionId: string
}

/**
 * The narrow composition boundary the adapter serves to the accepted Xiwei
 * portable module. Provider fixtures are dispatched by declared identity only
 * (parse job id, artifact key, profile version id); evidence resolves across
 * the exact-bound closures; source bytes come only from the bound snapshot.
 * Generic artifact reads are never served — PostgreSQL bundle/predecessor
 * state enters exclusively through the fixture channels above.
 */
export class XiweiPostgresReadPorts implements PortableReadPorts {
  private readonly extraction: XiweiPostgresExtractionBinding | undefined
  private readonly bundles: ReadonlyMap<string, XiweiPostgresFixtureBinding>
  private readonly predecessor: XiweiPostgresPredecessorBinding | undefined

  constructor(bindings: {
    extraction?: XiweiPostgresExtractionBinding
    bundles?: ReadonlyMap<string, XiweiPostgresFixtureBinding>
    predecessor?: XiweiPostgresPredecessorBinding
  }) {
    this.extraction = bindings.extraction
    this.bundles = bindings.bundles ?? new Map()
    this.predecessor = bindings.predecessor
  }

  async readProviderFixture(fixtureId: string): Promise<Record<string, unknown>> {
    if (this.extraction && fixtureId === this.extraction.parseJobId) {
      return structuredClone(this.extraction.fixture)
    }
    const bundle = this.bundles.get(fixtureId)
    if (bundle) return structuredClone(bundle.fixture)
    if (this.predecessor && fixtureId === this.predecessor.profileVersionId) {
      return structuredClone(this.predecessor.fixture)
    }
    fail('POSTGRES_XIWEI_FIXTURE_NOT_FOUND', 'provider fixture is not bound to this execution')
  }

  async readEvidence(evidenceId: string): Promise<AgentEvidenceRef> {
    const extracted = this.extraction?.evidenceRefs.get(evidenceId)
    if (extracted) return structuredClone(extracted)
    for (const bundle of this.bundles.values()) {
      const ref = bundle.evidenceRefs.find((entry) => entry.id === evidenceId)
      if (ref) return structuredClone(ref)
    }
    const inherited = this.predecessor?.evidenceRefs.find((entry) => entry.id === evidenceId)
    if (inherited) return structuredClone(inherited)
    fail('POSTGRES_XIWEI_EVIDENCE_NOT_FOUND', 'evidence is not bound to this execution')
  }

  async readSource(sourceId: string): Promise<Uint8Array> {
    if (this.extraction && sourceId === this.extraction.snapshot.sourceId) {
      return new TextEncoder().encode(this.extraction.snapshot.sourceBytes)
    }
    fail('POSTGRES_XIWEI_FIXTURE_NOT_FOUND', 'source is not bound to this execution')
  }

  async readArtifact(): Promise<PortableResolvedArtifact> {
    fail('POSTGRES_XIWEI_ARTIFACT_READ_UNSUPPORTED', 'generic artifact reads are not served by this adapter')
  }
}

/**
 * Re-parses the module output at the database adapter boundary. The accepted
 * default module already validates its prepared value; this second parse keeps
 * injected modules honest and aborts the claimed-worker transaction on any
 * invalid closure instead of persisting a partial execution.
 */
function parsePreparedExecutionAtBoundary(value: unknown): PreparedAgentExecution {
  try {
    const prepared = preparedAgentExecutionSchema.parse(value)
    xiweiSkillResultSchema.parse(prepared.result)
    return prepared
  } catch {
    return fail(
      'POSTGRES_XIWEI_PREPARED_INVALID',
      'prepared execution violates the portable execution contract',
    )
  }
}

// ---------------------------------------------------------------------------
// Claimed-worker runtime
// ---------------------------------------------------------------------------

const SKILL_ID_BY_OPERATION = {
  'extract-product-evidence': 'xiwei/extract-product-evidence',
  'build-product-profile': 'xiwei/build-product-profile',
  'refresh-product-profile': 'xiwei/refresh-product-profile',
} as const

type XiweiOperation = keyof typeof SKILL_ID_BY_OPERATION

const TERMINAL_AGENT_RUN_STATUSES = new Set(['completed', 'needs_review', 'stopped', 'failed'])

function isTerminalAgentRunStatus(status: string): boolean {
  return TERMINAL_AGENT_RUN_STATUSES.has(status)
}

type PreparedArtifactIdentity = Pick<
  PreparedAgentExecution['artifacts'][number],
  'artifactId' | 'artifactType' | 'schemaVersion' | 'version' | 'fingerprint'
>

function sortedSet(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16CodeUnits)
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  const a = sortedSet(left)
  const b = sortedSet(right)
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function sameEvidenceRefSet(left: readonly AgentEvidenceRef[], right: readonly AgentEvidenceRef[]): boolean {
  if (!sameStringSet(left.map((ref) => ref.id), right.map((ref) => ref.id))) return false
  const rightById = new Map(right.map((ref) => [ref.id, ref]))
  return left.every((ref) => isDeepStrictEqual(ref, rightById.get(ref.id)))
}

function isPreparedArtifactIdentity(value: unknown): value is PreparedArtifactIdentity {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return typeof candidate.artifactId === 'string'
    && typeof candidate.artifactType === 'string'
    && typeof candidate.schemaVersion === 'string'
    && typeof candidate.version === 'string'
    && typeof candidate.fingerprint === 'string'
}

function sameArtifactIdentity(
  value: PreparedArtifactIdentity,
  artifact: PreparedAgentExecution['artifacts'][number],
): boolean {
  return value.artifactId === artifact.artifactId
    && value.artifactType === artifact.artifactType
    && value.schemaVersion === artifact.schemaVersion
    && value.version === artifact.version
    && value.fingerprint === artifact.fingerprint
}

/** The exact predecessor identity a refresh declares, prepares, and commits against. */
interface XiweiDeclaredPredecessor {
  readonly profileVersionId: string
  readonly profileVersion: string
  readonly profileFingerprint: string
  readonly semanticFingerprint: string
}

export interface XiweiClaimedRunExecution {
  readonly claim: AgentJobClaim
  readonly agentRunId: string
  readonly skillRunId: string
  readonly attempt: number
  readonly startedAt: string
  readonly completedAt: string
}

export interface XiweiProfileRunStorage {
  readonly skillRunReplayed: boolean
  readonly primaryArtifactId: string
  readonly artifactRowIds: Readonly<Record<string, string>>
  readonly artifactsReplayed: boolean
  readonly profileVersionId?: string
  readonly profileReplayed?: boolean
}

export interface XiweiProfileRunOutcome {
  readonly prepared: PreparedAgentExecution
  readonly storage: XiweiProfileRunStorage
}

export interface XiweiProfileRuntimeOptions {
  readonly prisma: DatabaseClient
  readonly snapshots: XiweiExtractionSnapshotPort
  readonly module?: PortableAgentModule
  readonly runs?: AgentRunStore
  readonly knowledge?: KnowledgeStore
  readonly profiles?: ProductQualificationProfileStore
  readonly ingestion?: ProductQualificationProfileIngestionService
}

/**
 * Runs the accepted Xiwei portable `prepare` against canonical PostgreSQL
 * inputs inside one claimed-worker transaction: trusted job context derivation,
 * GUC-scoped exact reads, skill start/replay, canonical profile append for
 * `completed` build/refresh only, prepared artifact/evidence persistence, and
 * terminal skill/run finish. Any integrity failure or write error aborts the
 * whole transaction; the app-created AgentRun remains `running` for the
 * accepted recovery mechanism. `nextHandoffs` are never dispatched.
 */
export class XiweiProfileRuntime {
  private readonly prisma: DatabaseClient
  private readonly snapshots: XiweiExtractionSnapshotPort
  private readonly module: PortableAgentModule
  private readonly runs: AgentRunStore
  private readonly knowledge: KnowledgeStore
  private readonly profiles: ProductQualificationProfileStore
  private readonly ingestion: ProductQualificationProfileIngestionService

  constructor(options: XiweiProfileRuntimeOptions) {
    this.prisma = options.prisma
    this.snapshots = options.snapshots
    this.module = options.module ?? createXiweiPortableModule()
    this.runs = options.runs ?? new AgentRunStore()
    this.knowledge = options.knowledge ?? new KnowledgeStore()
    this.profiles = options.profiles ?? new ProductQualificationProfileStore()
    this.ingestion = options.ingestion ?? new ProductQualificationProfileIngestionService()
  }

  async executeClaimedRun(execution: XiweiClaimedRunExecution): Promise<XiweiProfileRunOutcome> {
    // The requested skill attempt must be exactly the trusted persisted claim
    // attempt; reject before any transaction, skill start, or write.
    if (execution.attempt !== execution.claim.attemptNumber) {
      fail('POSTGRES_XIWEI_CLAIM_MISMATCH', 'execution attempt disagrees with the trusted claim attempt')
    }
    return this.prisma.$transaction(async (tx) => {
      const trusted = await this.runs.jobExecutionContext(tx, execution.claim)
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${trusted.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.actor_id', ${trusted.actorId}, true)`
      await tx.$queryRaw`SELECT set_config('app.request_id', ${trusted.requestId}, true)`
      const context: TenantTransactionContext = {
        tenantId: trusted.tenantId,
        actorId: trusted.actorId,
        requestId: trusted.requestId,
      }

      const run = await this.runs.getRun(tx, execution.agentRunId)
      if (!run || run.backgroundJobId !== execution.claim.jobId || run.agentId !== this.module.agentId) {
        fail('POSTGRES_XIWEI_RUN_MISMATCH', 'agent run is not bound to the claimed job for this agent')
      }

      const input = reconstructXiweiSkillInput(run.safeInputSnapshot, {
        agentRunId: execution.agentRunId,
        skillRunId: execution.skillRunId,
      })
      const operation = input.data.operation as XiweiOperation
      const skillId = SKILL_ID_BY_OPERATION[operation]

      const ports = await this.buildReadPorts(tx, context.tenantId, input)
      // M1: parse the prepared value again at the adapter boundary and abort
      // on any invalid closure, even though the accepted default module
      // already parses it.
      const prepared = parsePreparedExecutionAtBoundary(await this.module.prepare(
        structuredClone(input.context),
        structuredClone(input),
        ports,
      ))
      this.assertPreparedExecutionClosure(trusted.tenantId, input, prepared)

      // Preparation and exact reads can outlive the initial claim check; the
      // trusted claim must still resolve to the same execution context before
      // any domain mutation, artifact, or terminal write.
      const revalidated = await this.runs.jobExecutionContext(tx, execution.claim)
      if (revalidated.tenantId !== trusted.tenantId
        || revalidated.actorId !== trusted.actorId
        || revalidated.requestId !== trusted.requestId
        || (revalidated.correlationId ?? null) !== (trusted.correlationId ?? null)) {
        fail('POSTGRES_XIWEI_CLAIM_MISMATCH', 'claimed job execution context changed during preparation')
      }

      // The read-only revalidation above closes provenance drift before the
      // fence, while this locked lookup closes the reclaim race itself. The
      // exact BackgroundJob and unfinished JobAttempt row locks are retained
      // by this transaction through every domain/artifact/terminal write and
      // the final commit.
      const fenced = await this.runs.fenceJobExecutionContext(tx, execution.claim)
      if (fenced.tenantId !== trusted.tenantId
        || fenced.actorId !== trusted.actorId
        || fenced.requestId !== trusted.requestId
        || (fenced.correlationId ?? null) !== (trusted.correlationId ?? null)) {
        fail('POSTGRES_XIWEI_CLAIM_MISMATCH', 'locked claimed job execution context changed')
      }

      // Do not create a SkillRun until the complete prepared closure has
      // passed the adapter checks above. This keeps profile tampering from
      // reaching any Skill/artifact/domain/terminal write path.
      const started = await this.runs.startSkillRun(tx, context, {
        agentRunId: execution.agentRunId,
        skillRunId: execution.skillRunId,
        skillId,
        skillVersion: this.module.moduleVersion,
        attempt: execution.attempt,
        input,
        startedAt: execution.startedAt,
      })

      const profileStorage = await this.commitDomainMutations(tx, context, input, prepared)
      const artifactStorage = await this.appendPreparedArtifacts(tx, context, execution, prepared)

      const finishedSkill = await this.runs.finishSkillRun(tx, context, {
        agentRunId: execution.agentRunId,
        skillRunId: execution.skillRunId,
        result: prepared.result,
        completedAt: execution.completedAt,
      })
      await this.runs.finishRun(tx, context, {
        agentRunId: execution.agentRunId,
        status: prepared.result.status,
        completedAt: execution.completedAt,
        ...(prepared.result.error ? { error: prepared.result.error } : {}),
      })

      return {
        prepared,
        storage: {
          skillRunReplayed: started.replayed,
          primaryArtifactId: finishedSkill.primaryArtifactId,
          artifactRowIds: artifactStorage.rowIds,
          artifactsReplayed: artifactStorage.allReplayed,
          ...(profileStorage
            ? { profileVersionId: profileStorage.versionId, profileReplayed: profileStorage.replayed }
            : {}),
        },
      }
    })
  }

  private async buildReadPorts(
    tx: Tx,
    tenantId: string,
    input: AgentSkillInput,
  ): Promise<XiweiPostgresReadPorts> {
    const data = input.data as AgentSkillInput['data'] & { operation: XiweiOperation }
    switch (data.operation) {
      case 'extract-product-evidence': {
        const scope: XiweiExtractionScope = {
          tenantId,
          productId: data.productId as string,
          productFileId: data.productFileId as string,
          parseJobId: data.parseJobId as string,
        }
        const readback = await this.knowledge.readExtractionEvidence(tx, {
          parseJobId: scope.parseJobId,
          productId: scope.productId,
          productFileId: scope.productFileId,
        })
        const snapshot = await this.snapshots.readExtractionSnapshot(scope.parseJobId)
        if (!snapshot) {
          fail('POSTGRES_XIWEI_SNAPSHOT_MISSING', 'no immutable extraction snapshot for the requested parse job')
        }
        const bound = bindXiweiExtractionReadModel({
          scope,
          asOf: input.context.asOf,
          snapshot,
          readback,
        })
        return new XiweiPostgresReadPorts({
          extraction: {
            parseJobId: scope.parseJobId,
            snapshot,
            fixture: bound.fixture,
            evidenceRefs: bound.evidenceRefs,
          },
        })
      }
      case 'build-product-profile': {
        const build = data as unknown as {
          productId: string
          evidenceBundle: XiweiPersistedEvidenceBundleArtifactRef
        }
        return new XiweiPostgresReadPorts({
          bundles: await this.loadBundleFixtures(tx, tenantId, build.productId, [build.evidenceBundle]),
        })
      }
      case 'refresh-product-profile': {
        const refresh = data as unknown as {
          productId: string
          predecessor: XiweiDeclaredPredecessor
          evidenceBundles: XiweiPersistedEvidenceBundleArtifactRef[]
        }
        const [bundles, predecessor] = await Promise.all([
          this.loadBundleFixtures(tx, tenantId, refresh.productId, refresh.evidenceBundles),
          this.loadPredecessorFixture(tx, tenantId, refresh.productId, refresh.predecessor),
        ])
        return new XiweiPostgresReadPorts({ bundles, predecessor })
      }
    }
  }

  private async loadBundleFixtures(
    tx: Tx,
    tenantId: string,
    productId: string,
    references: readonly XiweiPersistedEvidenceBundleArtifactRef[],
  ): Promise<Map<string, XiweiPostgresFixtureBinding>> {
    const bundles = new Map<string, XiweiPostgresFixtureBinding>()
    for (const reference of references) {
      const producer = reference.producer
      if (!producer) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'evidence bundle input must declare exact producer identity')
      }
      // Lock the exact declared producer row before reading its payload. This
      // fence is deliberately scoped to that row; it does not claim to make a
      // logical-tuple query globally unique or prevent unrelated phantoms.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM app_private.agent_artifact_read_fence(
          ${producer.artifactRowId}::uuid,
          ${tenantId}::uuid
        )
      `
      if (locked.length !== 1) {
        fail('POSTGRES_XIWEI_ARTIFACT_NOT_FOUND', 'exact evidence bundle producer row is not persisted for this tenant')
      }
      const artifact = await tx.agentArtifact.findFirst({
        where: {
          id: producer.artifactRowId,
          tenantId,
        },
        include: {
          evidence: { orderBy: { evidenceId: 'asc' } },
          agentRun: { select: { id: true, tenantId: true, agentId: true, status: true } },
          agentSkillRun: {
            select: { id: true, tenantId: true, agentRunId: true, skillId: true, status: true },
          },
        },
      })
      if (!artifact) {
        fail('POSTGRES_XIWEI_ARTIFACT_NOT_FOUND', 'evidence bundle artifact is not persisted for this tenant')
      }
      if (artifact.artifactKey !== reference.artifactId
        || artifact.artifactType !== reference.artifactType
        || artifact.schemaVersion !== reference.schemaVersion
        || artifact.artifactVersion !== reference.version
        || artifact.nativeFingerprint !== reference.fingerprint
        || artifact.contentFingerprint !== producer.contentFingerprint
        || artifact.agentRunId !== producer.agentRunId
        || artifact.agentSkillRunId !== producer.agentSkillRunId) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'exact producer identity disagrees with the persisted artifact row')
      }
      if (artifact.agentRun.tenantId !== tenantId
        || artifact.agentRun.agentId !== 'xiwei'
        || !isTerminalAgentRunStatus(artifact.agentRun.status)) {
        fail(
          'POSTGRES_XIWEI_BINDING_MISMATCH',
          'evidence bundle producer must be a terminal Xiwei agent run',
        )
      }
      if (!artifact.agentSkillRun
        || artifact.agentSkillRun.tenantId !== tenantId
        || artifact.agentSkillRun.agentRunId !== artifact.agentRun.id
        || !isTerminalAgentRunStatus(artifact.agentSkillRun.status)
        || artifact.agentSkillRun.skillId !== 'xiwei/extract-product-evidence') {
        fail(
          'POSTGRES_XIWEI_BINDING_MISMATCH',
          'evidence bundle producer skill must be a terminal Xiwei extraction skill',
        )
      }
      await this.assertBundleKnowledgeClosure(tx, tenantId, productId, artifact)
      bundles.set(reference.artifactId, {
        fixture: {
          adapterId: XIWEI_EVIDENCE_BUNDLE_STORE_ADAPTER_ID,
          bundle: artifact.canonicalJson,
        },
        evidenceRefs: artifact.evidence.map(agentArtifactEvidenceRowToAgentEvidenceRef),
      })
    }
    return bundles
  }

  /**
   * Exact-binds one persisted bundle to the trusted tenant and requested
   * product before it may enter preparation: the canonical closure declares
   * the same tenant/product, the persisted artifact evidence rows equal the
   * canonical evidence refs, and every knowledge-evidence row still exists in
   * the knowledge store for this tenant, belongs to the requested product,
   * and keeps the exact declared file identity and content. No same-tenant
   * foreign-product/file evidence may cross into another product profile.
   */
  private async assertBundleKnowledgeClosure(
    tx: Tx,
    tenantId: string,
    productId: string,
    artifact: {
      canonicalJson: unknown
      evidence: readonly AgentArtifactEvidenceRefRow[]
    },
  ): Promise<void> {
    const canonical = artifact.canonicalJson as {
      tenantId?: unknown
      productId?: unknown
      productFileId?: unknown
      parseJobId?: unknown
      sourceFileSha256?: unknown
      knowledgeVersionIds?: unknown
      evidenceRefs?: AgentEvidenceRef[]
    }
    if (canonical.tenantId !== tenantId || canonical.productId !== productId) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'evidence bundle scope disagrees with the trusted run')
    }
    if (typeof canonical.productFileId !== 'string'
      || typeof canonical.parseJobId !== 'string'
      || typeof canonical.sourceFileSha256 !== 'string'
      || !Array.isArray(canonical.knowledgeVersionIds)
      || !canonical.knowledgeVersionIds.every((id): id is string => typeof id === 'string')) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'evidence bundle knowledge lineage is incomplete')
    }
    const declaredKnowledgeVersionIds = canonical.knowledgeVersionIds
    const declaredKnowledgeVersionSet = new Set(declaredKnowledgeVersionIds)
    if (declaredKnowledgeVersionSet.size !== declaredKnowledgeVersionIds.length) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'evidence bundle knowledge version lineage contains duplicates')
    }
    const canonicalRefs = canonical.evidenceRefs ?? []
    for (const ref of canonicalRefs) {
      if (ref.referenceKind !== 'knowledge_evidence' || ref.sourceId !== canonical.productFileId) {
        fail(
          'POSTGRES_XIWEI_BINDING_MISMATCH',
          'bundle evidence refs must be knowledge evidence sourced by the canonical ProductFile',
        )
      }
    }
    const canonicalById = new Map(canonicalRefs.map((ref) => [ref.id, ref]))
    if (canonicalById.size !== canonicalRefs.length
      || canonicalById.size !== artifact.evidence.length
      || !artifact.evidence.every((row) => canonicalById.has(row.evidenceId))) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'evidence bundle rows disagree with the canonical evidence closure')
    }
    for (const row of artifact.evidence) {
      const ref = canonicalById.get(row.evidenceId)!
      if (ref.tenantId !== row.tenantId
        || ref.referenceKind !== row.referenceKind
        || ref.sourceType !== row.sourceType
        || ref.sourceId !== row.sourceId
        || ref.claim !== row.claim
        || ref.confidence !== row.confidence
        || new Date(ref.capturedAt).getTime() !== row.capturedAt.getTime()
        || (ref.observedAt ? new Date(ref.observedAt).getTime() : null) !== (row.observedAt?.getTime() ?? null)
        || (ref.expiresAt ? new Date(ref.expiresAt).getTime() : null) !== (row.expiresAt?.getTime() ?? null)
        || (ref.critical ?? false) !== row.critical) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'evidence bundle rows drifted from the canonical evidence refs')
      }
    }

    const productFile = await tx.productFile.findFirst({
      where: { tenantId, id: canonical.productFileId, productId },
      select: { id: true, sha256: true },
    })
    if (!productFile || canonical.sourceFileSha256 !== productFile.sha256) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'bundle source digest disagrees with the persisted ProductFile')
    }

    const knowledgeRefs = artifact.evidence.filter((row) => row.referenceKind === 'knowledge_evidence')
    if (knowledgeRefs.length === 0) {
      if (declaredKnowledgeVersionIds.length > 0) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'knowledge version lineage has no persisted evidence closure')
      }
      return
    }
    const stored = await tx.knowledgeEvidence.findMany({
      where: { tenantId, id: { in: knowledgeRefs.map((row) => row.evidenceId) } },
      select: {
        id: true,
        tenantId: true,
        knowledgeVersionId: true,
        productFileId: true,
        excerpt: true,
        confidence: true,
        createdAt: true,
        productFile: { select: { id: true, tenantId: true, productId: true, sha256: true } },
        knowledgeVersion: {
          select: {
            id: true,
            tenantId: true,
            sourceParseJobId: true,
            entry: { select: { tenantId: true, productId: true } },
            sourceParseJob: {
              select: {
                id: true,
                tenantId: true,
                productId: true,
                productFileId: true,
              },
            },
          },
        },
      },
    })
    const storedById = new Map(stored.map((row) => [row.id, row]))
    for (const ref of knowledgeRefs) {
      const row = storedById.get(ref.evidenceId)
      if (!row) {
        fail('POSTGRES_XIWEI_EVIDENCE_NOT_FOUND', 'bundle knowledge evidence is absent from the knowledge store')
      }
      if (row.tenantId !== tenantId
        || row.productFile.tenantId !== tenantId
        || row.productFile.productId !== productId
        || row.productFile.id !== canonical.productFileId
        || row.productFile.sha256 !== canonical.sourceFileSha256
        || row.productFileId !== canonical.productFileId) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'bundle knowledge evidence belongs to a foreign product file')
      }
      if (row.productFileId !== ref.sourceId) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'bundle knowledge evidence file disagrees with the declared source')
      }
      if (row.excerpt !== ref.claim
        || row.confidence / 100 !== ref.confidence
        || row.createdAt.getTime() !== ref.capturedAt.getTime()) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'bundle knowledge evidence content drifted from the declared reference')
      }
      const version = row.knowledgeVersion
      const parseJob = version.sourceParseJob
      if (!version
        || version.id !== row.knowledgeVersionId
        || version.tenantId !== tenantId
        || version.entry.tenantId !== tenantId
        || version.entry.productId !== productId
        || version.sourceParseJobId !== canonical.parseJobId
        || !parseJob
        || parseJob.id !== canonical.parseJobId
        || parseJob.tenantId !== tenantId
        || parseJob.productId !== productId
        || parseJob.productFileId !== canonical.productFileId) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'bundle knowledge evidence has a non-canonical version/parse lineage')
      }
    }
    const persistedVersionIds = [...new Set(stored.map((row) => row.knowledgeVersionId))]
    if (persistedVersionIds.length !== declaredKnowledgeVersionSet.size
      || persistedVersionIds.some((id) => !declaredKnowledgeVersionSet.has(id))) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'bundle knowledge version ids disagree with the persisted evidence graph')
    }
  }

  private async loadPredecessorFixture(
    tx: Tx,
    tenantId: string,
    productId: string,
    reference: {
      profileVersionId: string
      profileVersion: string
      profileFingerprint: string
      semanticFingerprint: string
    },
  ): Promise<XiweiPostgresPredecessorBinding> {
    const hydrated = await this.profiles.getExact(tx, {
      productId,
      profileVersion: reference.profileVersion,
    })
    if (!hydrated || hydrated.id !== reference.profileVersionId) {
      fail('POSTGRES_XIWEI_PREDECESSOR_NOT_FOUND', 'predecessor profile version is not persisted for this tenant')
    }
    if (hydrated.tenantId !== tenantId
      || hydrated.productId !== productId
      || hydrated.profile.profileFingerprint !== reference.profileFingerprint
      || hydrated.semanticFingerprint !== reference.semanticFingerprint) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'predecessor profile identity disagrees with the input reference')
    }
    let sourceLineage: XiweiSourceLineage
    try {
      const metadata = hydrated.canonicalMetadata as { sourceLineage?: unknown }
      sourceLineage = xiweiSourceLineageSchema.parse(metadata?.sourceLineage)
    } catch {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'predecessor profile source lineage metadata is missing or invalid')
    }
    const predecessorFile = await tx.productFile.findFirst({
      where: { tenantId, id: sourceLineage.productFileId, productId },
      select: { id: true, sha256: true },
    })
    if (!predecessorFile || predecessorFile.sha256 !== sourceLineage.sourceFileSha256) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'predecessor source digest disagrees with the persisted ProductFile')
    }
    const predecessorParseJob = await tx.parseJob.findFirst({
      where: {
        tenantId,
        id: sourceLineage.parseJobId,
        productId,
        productFileId: sourceLineage.productFileId,
      },
      select: { id: true },
    })
    if (!predecessorParseJob) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'predecessor parse lineage is not bound to the source file')
    }

    const assertions = await tx.productQualificationProfileAssertion.findMany({
      where: { tenantId, profileVersionId: hydrated.id },
      select: { evidenceLinks: { select: { evidenceRef: true, referenceKind: true } } },
    })
    const descriptors = new Map<string, ProductQualificationEvidenceDescriptor>()
    for (const assertion of assertions) {
      for (const link of assertion.evidenceLinks) {
        const existing = descriptors.get(link.evidenceRef)
        if (existing) {
          if (existing.referenceKind !== link.referenceKind) {
            fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'predecessor evidence descriptor kinds are inconsistent')
          }
          continue
        }
        descriptors.set(link.evidenceRef, {
          id: link.evidenceRef,
          tenantId,
          referenceKind: link.referenceKind,
        })
      }
    }
    const evidence = [...descriptors.values()].sort((left, right) => compareUtf16CodeUnits(left.id, right.id))

    if (evidence.some((descriptor) => descriptor.referenceKind !== 'KNOWLEDGE_EVIDENCE')) {
      fail('POSTGRES_XIWEI_EVIDENCE_UNSUPPORTED', 'predecessor evidence kind is outside the knowledge boundary')
    }
    const rows = evidence.length === 0
      ? []
      : await tx.knowledgeEvidence.findMany({
        where: { tenantId, id: { in: evidence.map((descriptor) => descriptor.id) } },
        include: {
          productFile: { select: { id: true, tenantId: true, productId: true, sha256: true } },
          knowledgeVersion: {
            select: {
              id: true,
              tenantId: true,
              sourceParseJobId: true,
              entry: { select: { tenantId: true, productId: true } },
              sourceParseJob: {
                select: {
                  id: true,
                  tenantId: true,
                  productId: true,
                  productFileId: true,
                },
              },
            },
          },
        },
      })
    if (rows.length !== evidence.length) {
      fail('POSTGRES_XIWEI_EVIDENCE_NOT_FOUND', 'predecessor knowledge evidence is absent from the knowledge store')
    }
    let predecessorProductFileId: string | undefined
    let predecessorParseJobId: string | undefined
    for (const row of rows) {
      const version = row.knowledgeVersion
      const parseJob = version.sourceParseJob
      if (row.tenantId !== tenantId
        || row.productFile.tenantId !== tenantId
        || row.productFile.productId !== productId
        || row.productFile.id !== sourceLineage.productFileId
        || row.productFile.sha256 !== sourceLineage.sourceFileSha256
        || version.tenantId !== tenantId
        || version.entry.tenantId !== tenantId
        || version.entry.productId !== productId
        || !version.sourceParseJobId
        || !parseJob
        || parseJob.id !== version.sourceParseJobId
        || parseJob.tenantId !== tenantId
        || parseJob.productId !== productId
        || parseJob.productFileId !== sourceLineage.productFileId
        || parseJob.id !== sourceLineage.parseJobId) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'predecessor evidence has a non-canonical version/parse lineage')
      }
      if (predecessorProductFileId === undefined) predecessorProductFileId = row.productFileId
      if (predecessorParseJobId === undefined) predecessorParseJobId = version.sourceParseJobId
      if (predecessorProductFileId !== row.productFileId
        || predecessorParseJobId !== version.sourceParseJobId) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'predecessor evidence spans multiple product files or parse jobs')
      }
    }
    const rowById = new Map(rows.map((row) => [row.id, row]))
    const persistedPredecessorVersionIds = [...new Set(rows.map((row) => row.knowledgeVersionId))]
    if (!sameStringSet(persistedPredecessorVersionIds, sourceLineage.knowledgeVersionIds)) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'predecessor knowledge-version lineage is incomplete')
    }
    const evidenceRefs = evidence.map((descriptor) => {
      const row = rowById.get(descriptor.id)
      if (!row) {
        fail('POSTGRES_XIWEI_EVIDENCE_NOT_FOUND', 'predecessor evidence is absent from the knowledge store')
      }
      return knowledgeEvidenceRowToAgentEvidenceRef(row)
    })

    return {
      profileVersionId: hydrated.id,
      fixture: {
        adapterId: XIWEI_PROFILE_STORE_ADAPTER_ID,
        tenantId,
        productId,
        profileVersionId: hydrated.id,
        profileVersion: reference.profileVersion,
        profileFingerprint: hydrated.profile.profileFingerprint,
        semanticFingerprint: hydrated.semanticFingerprint,
        effectiveAt: hydrated.effectiveAt,
        profile: hydrated.profile,
        evidence,
        evidenceRefs,
        sourceLineage,
      },
      evidenceRefs,
    }
  }

  /**
   * The portable schema closes projection ids, but it intentionally does not
   * know about Xiwei's duplicated receipt shapes. This adapter boundary binds
   * the trusted tenant, result artifact refs, profile-ref artifact, domain
   * mutation and evidence sets before any PostgreSQL write. The same semantic
   * receipt is therefore never allowed to disagree across its copies.
   */
  private assertPreparedExecutionClosure(
    tenantId: string,
    input: AgentSkillInput,
    prepared: PreparedAgentExecution,
  ): void {
    if (prepared.tenantId !== tenantId || input.context.tenantId !== tenantId) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'prepared execution tenant disagrees with the trusted run')
    }

    const artifactsById = new Map(prepared.artifacts.map((artifact) => [artifact.artifactId, artifact]))
    const resultData = prepared.result.data as Record<string, unknown>
    const inputOperation = (input.data as { operation?: unknown }).operation
    if (inputOperation !== 'extract-product-evidence'
      && inputOperation !== 'build-product-profile'
      && inputOperation !== 'refresh-product-profile') {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'prepared execution operation is outside the Xiwei boundary')
    }
    const profileArtifacts = prepared.artifacts.filter(
      (artifact) => artifact.artifactType === 'product_qualification_profile_ref',
    )
    const profileMutations = prepared.domainMutations.filter(
      (mutation) => mutation.domainType === 'product-qualification-profile',
    )
    const expectedArtifactTypes = (() => {
      if (prepared.result.status === 'completed') {
        if (inputOperation === 'extract-product-evidence') return ['product_evidence_bundle']
        if (inputOperation === 'build-product-profile') return ['product_qualification_profile_ref']
        return ['product_qualification_profile_ref', 'product_profile_diff']
      }
      if (prepared.result.status === 'needs_review') {
        if (inputOperation === 'refresh-product-profile') {
          return ['product_profile_proposal', 'product_profile_diff']
        }
        return ['product_profile_proposal']
      }
      return []
    })()
    const expectedProfileMutationCount = prepared.result.status === 'completed'
      && inputOperation !== 'extract-product-evidence'
      ? 1
      : 0
    const actualArtifactTypes = prepared.artifacts
      .map((artifact) => artifact.artifactType)
      .sort(compareUtf16CodeUnits)
    const sortedExpectedArtifactTypes = [...expectedArtifactTypes].sort(compareUtf16CodeUnits)
    if (prepared.artifacts.length !== expectedArtifactTypes.length
      || actualArtifactTypes.some((artifactType, index) => artifactType !== sortedExpectedArtifactTypes[index])
      || prepared.domainMutations.length !== expectedProfileMutationCount
      || profileMutations.length !== expectedProfileMutationCount
      || (expectedProfileMutationCount === 1 && profileArtifacts.length !== 1)
      || (expectedProfileMutationCount === 0 && profileArtifacts.length !== 0)) {
      fail(
        'POSTGRES_XIWEI_PREPARED_INVALID',
        'Xiwei operation/status artifact and mutation cardinality is not exact',
      )
    }
    // Completed and review Xiwei receipts carry one or two artifact refs under
    // stable keys. Validate every declared ref; unknown scalar data is still
    // governed by the shared result contract and is not silently interpreted.
    for (const key of ['artifact', 'proposal', 'diff']) {
      const candidate = resultData[key]
      if (candidate === undefined) continue
      if (!isPreparedArtifactIdentity(candidate)) {
        fail('POSTGRES_XIWEI_PREPARED_INVALID', `result.${key} is not a complete artifact identity`)
      }
      const artifact = artifactsById.get(candidate.artifactId)
      if (!artifact || !sameArtifactIdentity(candidate, artifact)) {
        fail('POSTGRES_XIWEI_PREPARED_INVALID', `result.${key} disagrees with the prepared artifact`)
      }
      const canonical = artifact.canonicalJson as Record<string, unknown>
      if (typeof canonical.tenantId === 'string' && canonical.tenantId !== tenantId) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', `prepared ${key} artifact carries a foreign tenant`)
      }
    }

    for (const artifact of prepared.artifacts) {
      const canonical = artifact.canonicalJson as Record<string, unknown>
      if (typeof canonical.tenantId === 'string' && canonical.tenantId !== tenantId) {
        fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'prepared artifact canonical tenant disagrees with the trusted run')
      }
    }

    if (profileMutations.length === 0) return
    if (profileMutations.length !== 1 || profileArtifacts.length !== 1) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'Xiwei profile receipt must have one profile artifact and mutation')
    }
    const profileArtifact = profileArtifacts[0]!
    const mutation = profileMutations[0]!
    const artifactCanonical = profileArtifact.canonicalJson as Record<string, unknown>
    const mutationCanonical = mutation.canonicalJson as Record<string, unknown>
    const artifactProfileVersionId = artifactCanonical.profileVersionId
    const mutationProfileVersionId = mutationCanonical.profileVersionId
    if (typeof artifactProfileVersionId !== 'string'
      || typeof mutationProfileVersionId !== 'string'
      || artifactProfileVersionId !== mutationProfileVersionId) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'profileVersionId is not identical across profile receipt copies')
    }
    if (profileArtifact.entityId !== mutationCanonical.productId
      || profileArtifact.version !== mutation.version
      || profileArtifact.fingerprint !== mutation.fingerprint
      || profileArtifact.schemaVersion !== mutation.schemaVersion) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'profile artifact and mutation identity disagree')
    }
    if (artifactCanonical.tenantId !== tenantId
      || artifactCanonical.productId !== mutationCanonical.productId
      || artifactCanonical.profileVersion !== profileArtifact.version
      || artifactCanonical.profileFingerprint !== profileArtifact.fingerprint) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'profile artifact canonical identity disagrees with the trusted receipt')
    }
    if (!isDeepStrictEqual(artifactCanonical.profile, mutationCanonical.profile)) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'profile artifact and mutation profile bodies are not identical')
    }
    if (mutation.identity !== `${mutationCanonical.productId}:${mutationCanonical.profileVersion}`) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'profile mutation identity disagrees with its canonical product/version')
    }
    let artifactSourceLineage: XiweiSourceLineage
    let mutationSourceLineage: XiweiSourceLineage
    try {
      artifactSourceLineage = xiweiSourceLineageSchema.parse(artifactCanonical.sourceLineage)
      mutationSourceLineage = xiweiSourceLineageSchema.parse(mutationCanonical.sourceLineage)
    } catch {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'profile source lineage is incomplete')
    }
    if (!isDeepStrictEqual(artifactSourceLineage, mutationSourceLineage)) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'profile source lineage disagrees across artifact and mutation')
    }
    const artifactEvidenceIds = profileArtifact.evidenceIds
    const mutationEvidenceIds = mutation.evidenceIds
    const resultEvidenceIds = prepared.result.evidenceRefs.map((ref) => ref.id)
    const canonicalArtifactEvidenceIds = Array.isArray(artifactCanonical.evidenceRefs)
      ? artifactCanonical.evidenceRefs.flatMap((entry) => (
        typeof entry === 'object' && entry !== null && typeof (entry as Record<string, unknown>).id === 'string'
          ? [(entry as Record<string, unknown>).id as string]
          : []
      ))
      : []
    const canonicalMutationEvidenceIds = Array.isArray(mutationCanonical.evidenceIds)
      ? mutationCanonical.evidenceIds.filter((id): id is string => typeof id === 'string')
      : []
    const canonicalMutationEvidence = Array.isArray(mutationCanonical.evidence)
      ? mutationCanonical.evidence.flatMap((entry) => (
        typeof entry === 'object' && entry !== null && typeof (entry as Record<string, unknown>).id === 'string'
          ? [(entry as Record<string, unknown>).id as string]
          : []
      ))
      : []
    if (!sameStringSet(artifactEvidenceIds, mutationEvidenceIds)
      || !sameStringSet(artifactEvidenceIds, resultEvidenceIds)
      || !sameStringSet(artifactEvidenceIds, canonicalArtifactEvidenceIds)
      || !sameStringSet(artifactEvidenceIds, canonicalMutationEvidenceIds)
      || !sameStringSet(artifactEvidenceIds, canonicalMutationEvidence)) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'profile artifact/mutation evidence sets disagree')
    }
    const resultRefs = prepared.result.evidenceRefs
    const projectionRefs = prepared.evidenceProjections
    const artifactRefs = Array.isArray(artifactCanonical.evidenceRefs)
      ? artifactCanonical.evidenceRefs.filter((entry): entry is AgentEvidenceRef => {
        try { agentEvidenceRefSchema.parse(entry); return true } catch { return false }
      })
      : []
    if (!sameEvidenceRefSet(resultRefs, projectionRefs)
      || !sameEvidenceRefSet(resultRefs, artifactRefs)) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'canonical/result evidence refs are not byte-identical')
    }
    const mutationEvidenceRefs = Array.isArray(mutationCanonical.evidenceRefs)
      ? mutationCanonical.evidenceRefs.filter((entry): entry is AgentEvidenceRef => {
        try { agentEvidenceRefSchema.parse(entry); return true } catch { return false }
      })
      : []
    if (!sameEvidenceRefSet(resultRefs, mutationEvidenceRefs)) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'mutation full evidence refs drifted from the canonical result')
    }
    const mutationEvidenceEntries = Array.isArray(mutationCanonical.evidence)
      ? mutationCanonical.evidence
      : []
    const mutationById = new Map(mutationEvidenceEntries.flatMap((entry) => {
      if (typeof entry !== 'object' || entry === null) return []
      const value = entry as Record<string, unknown>
      if (typeof value.id !== 'string' || typeof value.tenantId !== 'string'
        || typeof value.referenceKind !== 'string') return []
      return [[value.id, value] as const]
    }))
    const mutationKindByRefKind: Record<string, string> = {
      knowledge_evidence: 'KNOWLEDGE_EVIDENCE',
      canonical_external: 'CANONICAL_EXTERNAL',
      legacy_scoped: 'LEGACY_SCOPED',
    }
    if (mutationById.size !== mutationEvidenceEntries.length
      || resultRefs.some((ref) => {
        const descriptor = mutationById.get(ref.id)
        return !descriptor
          || descriptor.tenantId !== ref.tenantId
          || descriptor.referenceKind !== mutationKindByRefKind[ref.referenceKind]
      })) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'mutation evidence descriptors drifted from full evidence refs')
    }
    const resultArtifact = resultData.artifact
    if (isPreparedArtifactIdentity(resultArtifact)) {
      const resultProfileVersionId = (resultArtifact as Record<string, unknown>).profileVersionId
      if (typeof resultProfileVersionId !== 'string' || resultProfileVersionId !== artifactProfileVersionId) {
        fail('POSTGRES_XIWEI_PREPARED_INVALID', 'result profileVersionId disagrees with the profile receipt')
      }
    }
    if (inputOperation === 'refresh-product-profile') {
      if (!isDeepStrictEqual(artifactCanonical.predecessor, mutationCanonical.predecessor)) {
        fail('POSTGRES_XIWEI_PREPARED_INVALID', 'profile artifact and mutation predecessor identities disagree')
      }
    }
    this.assertAuthoritativeProfileFingerprintClosure(mutationCanonical, prepared, mutation)
  }

  private async commitDomainMutations(
    tx: Tx,
    context: TenantTransactionContext,
    input: AgentSkillInput,
    prepared: PreparedAgentExecution,
  ): Promise<{ versionId: string, replayed: boolean } | undefined> {
    if (prepared.result.status !== 'completed' || prepared.domainMutations.length === 0) {
      return undefined
    }
    const [mutation, ...rest] = prepared.domainMutations
    if (!mutation || rest.length > 0 || mutation.domainType !== 'product-qualification-profile') {
      fail('POSTGRES_XIWEI_MUTATION_UNSUPPORTED', 'prepared domain mutations are outside the profile boundary')
    }
    const payload = mutation.canonicalJson as {
      tenantId?: unknown
      productId?: unknown
      profileVersionId?: unknown
      profileVersion?: unknown
      profileFingerprint?: unknown
      semanticFingerprint?: unknown
      profile?: unknown
      evidence?: unknown
      effectiveAt?: unknown
      sourceLineage?: unknown
    }
    const productId = (input.data as { productId?: unknown }).productId
    if (payload.tenantId !== context.tenantId || payload.productId !== productId) {
      fail('POSTGRES_XIWEI_BINDING_MISMATCH', 'prepared profile mutation scope disagrees with the trusted run')
    }
    this.assertPreparedProfileMutationClosure(input, prepared, mutation)
    if ((input.data as { operation?: unknown }).operation === 'refresh-product-profile') {
      // C1 expected-head fence: lock the product head and require the locked
      // latest version to be exactly the declared/prepared predecessor before
      // any refresh commit; drift aborts the transaction, it never silently
      // rebuilds lineage against a newer head.
      await this.profiles.assertExpectedPredecessor(tx, context, {
        productId: payload.productId as string,
        predecessor: (input.data as { predecessor: XiweiDeclaredPredecessor }).predecessor,
      })
    }
    const ingested = await this.ingestion.ingest(tx, context, {
      profile: payload.profile as StructuredProductQualificationProfileIngestionInput['profile'],
      evidence: payload.evidence as StructuredProductQualificationProfileIngestionInput['evidence'],
      effectiveAt: payload.effectiveAt as string,
      profileVersionId: payload.profileVersionId as string,
      canonicalMetadata: { sourceLineage: xiweiSourceLineageSchema.parse(payload.sourceLineage) },
    })
    if (ingested.version.id !== payload.profileVersionId) {
      fail(
        'POSTGRES_XIWEI_PREPARED_INVALID',
        'persisted profile version id disagrees with the emitted prepared receipt',
      )
    }
    const profileArtifact = prepared.artifacts.find(
      (artifact) => artifact.artifactType === 'product_qualification_profile_ref',
    )
    const artifactCanonical = profileArtifact?.canonicalJson as Record<string, unknown> | undefined
    const resultArtifact = (prepared.result.data as Record<string, unknown>).artifact as Record<string, unknown> | undefined
    const persistedProfile = ingested.version.profile as unknown
    const persistedEvidence = ingested.evidence
    if (!profileArtifact || !artifactCanonical
      || !isDeepStrictEqual(persistedProfile, payload.profile)
      || !isDeepStrictEqual(persistedProfile, artifactCanonical.profile)
      || ingested.version.profile.profileFingerprint !== payload.profileFingerprint
      || ingested.version.profile.profileFingerprint !== mutation.fingerprint
      || ingested.version.profile.profileFingerprint !== profileArtifact.fingerprint
      || ingested.version.semanticFingerprint !== payload.semanticFingerprint
      || ingested.version.semanticFingerprint !== artifactCanonical.semanticFingerprint
      || ingested.version.semanticFingerprint !== mutation.canonicalJson.semanticFingerprint
      || !isDeepStrictEqual(persistedEvidence, payload.evidence)
      || !isDeepStrictEqual(persistedEvidence, artifactCanonical.evidence)
      || !isDeepStrictEqual(persistedEvidence, mutation.canonicalJson.evidence)
      || ingested.version.profile.profileVersion !== payload.profileVersion
      || ingested.version.effectiveAt !== payload.effectiveAt
      || resultArtifact?.profileVersionId !== ingested.version.id
      || resultArtifact?.fingerprint !== ingested.version.profile.profileFingerprint) {
      fail(
        'POSTGRES_XIWEI_PREPARED_INVALID',
        'persisted profile body, evidence, and fingerprints disagree with the prepared receipt',
      )
    }
    return { versionId: ingested.version.id, replayed: ingested.replayed }
  }

  /**
   * Rebuilds the submitted profile through the buyer-qualification authority
   * before any profile/head/assertion/evidence write. This deliberately calls
   * the shared builder instead of reproducing its canonicalization or hashing
   * algorithm in the PostgreSQL adapter.
   */
  private assertAuthoritativeProfileFingerprintClosure(
    payload: {
      profile?: unknown
      evidence?: unknown
      profileVersion?: unknown
      profileFingerprint?: unknown
      semanticFingerprint?: unknown
      effectiveAt?: unknown
    },
    prepared: PreparedAgentExecution,
    mutation: PreparedAgentExecution['domainMutations'][number],
  ): void {
    if (typeof payload.profile !== 'object' || payload.profile === null || Array.isArray(payload.profile)
      || !Array.isArray(payload.evidence)
      || typeof payload.effectiveAt !== 'string'
      || typeof payload.profileVersion !== 'string'
      || typeof payload.profileFingerprint !== 'string'
      || typeof payload.semanticFingerprint !== 'string') {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'prepared profile payload is not rebuildable')
    }
    const profileDraft = structuredClone(payload.profile) as Record<string, unknown>
    delete profileDraft.profileFingerprint
    let rebuilt: ReturnType<typeof buildProductQualificationProfileVersion>
    try {
      rebuilt = buildProductQualificationProfileVersion({
        draft: profileDraft as never,
        effectiveAt: payload.effectiveAt,
        evidence: payload.evidence as ProductQualificationEvidenceDescriptor[],
      })
    } catch {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'prepared profile cannot be rebuilt by the authoritative builder')
    }
    const profileArtifact = prepared.artifacts.find(
      (artifact) => artifact.artifactType === 'product_qualification_profile_ref',
    )
    const artifactCanonical = profileArtifact?.canonicalJson as Record<string, unknown> | undefined
    const resultArtifact = (prepared.result.data as Record<string, unknown>).artifact as Record<string, unknown> | undefined
    const rebuiltProfile = rebuilt.profile as unknown
    if (!profileArtifact || !artifactCanonical
      || !isDeepStrictEqual(rebuiltProfile, payload.profile)
      || rebuilt.profile.profileVersion !== payload.profileVersion
      || rebuilt.profile.profileFingerprint !== payload.profileFingerprint
      || rebuilt.profile.profileFingerprint !== mutation.fingerprint
      || rebuilt.profile.profileFingerprint !== artifactCanonical.profileFingerprint
      || rebuilt.profile.profileFingerprint !== profileArtifact.fingerprint
      || rebuilt.profile.profileFingerprint !== resultArtifact?.fingerprint
      || rebuilt.semanticFingerprint !== payload.semanticFingerprint
      || rebuilt.semanticFingerprint !== artifactCanonical.semanticFingerprint
      || rebuilt.semanticFingerprint !== mutation.canonicalJson.semanticFingerprint
      || rebuilt.semanticFingerprint !== (artifactCanonical.semanticFingerprint as string)) {
      fail(
        'POSTGRES_XIWEI_PREPARED_INVALID',
        'authoritative profile fingerprints disagree with the prepared receipt',
      )
    }
  }

  /**
   * Validates the prepared profile mutation against the prepared result and
   * artifacts before ingestion: exactly one profile-ref artifact, agreeing
   * version/fingerprint/schema and canonical identity, and — for refresh —
   * a predecessor triple (declared input, mutation canonical, artifact
   * canonical) that is byte-identical. A build mutation must not declare a
   * predecessor at all. Any drift aborts; nothing is rebuilt silently.
   */
  private assertPreparedProfileMutationClosure(
    input: AgentSkillInput,
    prepared: PreparedAgentExecution,
    mutation: PreparedAgentExecution['domainMutations'][number],
  ): void {
    const canonical = mutation.canonicalJson as Record<string, unknown>
    if (typeof canonical.tenantId !== 'string'
      || typeof canonical.productId !== 'string'
      || typeof canonical.profileVersionId !== 'string'
      || typeof canonical.profileVersion !== 'string'
      || typeof canonical.profileFingerprint !== 'string'
      || typeof canonical.semanticFingerprint !== 'string'
      || typeof canonical.effectiveAt !== 'string'
      || typeof canonical.sourceLineage !== 'object'
      || canonical.sourceLineage === null) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'prepared profile mutation identity is incomplete')
    }
    if (mutation.identity !== `${canonical.productId}:${canonical.profileVersion}`) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'prepared profile mutation identity is not product/version bound')
    }
    const refs = prepared.artifacts.filter((artifact) => artifact.artifactType === 'product_qualification_profile_ref')
    if (refs.length !== 1) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'prepared profile mutation must carry exactly one profile-ref artifact')
    }
    const [ref] = refs as [PreparedAgentExecution['artifacts'][number]]
    const refCanonical = ref.canonicalJson as Record<string, unknown>
    const canonicalEvidenceRefs = Array.isArray(canonical.evidenceRefs)
      ? canonical.evidenceRefs.filter((entry): entry is AgentEvidenceRef => {
        try { agentEvidenceRefSchema.parse(entry); return true } catch { return false }
      })
      : []
    const refEvidenceRefs = Array.isArray(refCanonical.evidenceRefs)
      ? refCanonical.evidenceRefs.filter((entry): entry is AgentEvidenceRef => {
        try { agentEvidenceRefSchema.parse(entry); return true } catch { return false }
      })
      : []
    if (!sameEvidenceRefSet(canonicalEvidenceRefs, refEvidenceRefs)) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'prepared mutation and profile artifact evidence refs disagree')
    }
    if (mutation.fingerprint !== canonical.profileFingerprint
      || mutation.version !== canonical.profileVersion
      || ref.entityId !== canonical.productId
      || ref.version !== mutation.version
      || ref.fingerprint !== mutation.fingerprint
      || ref.schemaVersion !== mutation.schemaVersion
      || refCanonical.profileVersionId !== canonical.profileVersionId
      || refCanonical.profileVersion !== canonical.profileVersion
      || refCanonical.profileFingerprint !== canonical.profileFingerprint
      || refCanonical.semanticFingerprint !== canonical.semanticFingerprint
      || refCanonical.effectiveAt !== canonical.effectiveAt) {
      fail(
        'POSTGRES_XIWEI_PREPARED_INVALID',
        'prepared profile mutation identity disagrees with the profile-ref artifact',
      )
    }
    try {
      if (!isDeepStrictEqual(
        xiweiSourceLineageSchema.parse(refCanonical.sourceLineage),
        xiweiSourceLineageSchema.parse(canonical.sourceLineage),
      )) {
        fail('POSTGRES_XIWEI_PREPARED_INVALID', 'prepared profile source lineage disagrees with the profile-ref artifact')
      }
    } catch (error) {
      if (error instanceof XiweiProfileRuntimeError) throw error
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'prepared profile source lineage is invalid')
    }
    const operation = (input.data as { operation?: unknown }).operation
    if (operation === 'refresh-product-profile') {
      const declared = (input.data as { predecessor?: unknown }).predecessor
      if (!declared
        || !isDeepStrictEqual(canonical.predecessor, declared)
        || !isDeepStrictEqual(refCanonical.predecessor, declared)) {
        fail('POSTGRES_XIWEI_PREPARED_INVALID', 'prepared refresh predecessor disagrees with the declared binding')
      }
    } else if (canonical.predecessor !== undefined || refCanonical.predecessor !== undefined) {
      fail('POSTGRES_XIWEI_PREPARED_INVALID', 'prepared build mutation must not declare a predecessor')
    }
  }

  private async appendPreparedArtifacts(
    tx: Tx,
    context: TenantTransactionContext,
    execution: XiweiClaimedRunExecution,
    prepared: PreparedAgentExecution,
  ): Promise<{ rowIds: Record<string, string>, allReplayed: boolean }> {
    const rowIds: Record<string, string> = {}
    let allReplayed = true
    for (const artifact of prepared.artifacts) {
      const closedIds = new Set(artifact.evidenceIds)
      // Never silently filter away a missing projection: the boundary parse
      // already rejects unclosed ids, and this keeps the invariant explicit.
      const evidenceRefs = prepared.evidenceProjections.filter((ref) => closedIds.has(ref.id))
      if (evidenceRefs.length !== closedIds.size) {
        fail(
          'POSTGRES_XIWEI_PREPARED_INVALID',
          'artifact evidence projection is missing from the prepared closure',
        )
      }
      const appended = await this.runs.appendArtifact(tx, context, {
        artifactId: xiweiArtifactStorageId(
          context.tenantId,
          execution.agentRunId,
          artifact.artifactId,
          artifact.version,
        ),
        agentRunId: execution.agentRunId,
        skillRunId: execution.skillRunId,
        artifactKey: artifact.artifactId,
        artifactType: artifact.artifactType,
        artifactVersion: artifact.version,
        schemaVersion: artifact.schemaVersion,
        status: 'final',
        canonicalJson: artifact.canonicalJson,
        nativeFingerprint: artifact.fingerprint,
        evidenceRefs,
      })
      rowIds[artifact.artifactId] = appended.artifactId
      allReplayed = allReplayed && appended.replayed
    }
    return { rowIds, allReplayed }
  }
}
