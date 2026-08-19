import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

import { ZodError, z } from 'zod'

import {
  XIWEI_EVIDENCE_BUNDLE_SCHEMA_VERSION,
  XIWEI_PROFILE_DIFF_SCHEMA_VERSION,
  XIWEI_PROFILE_PROPOSAL_SCHEMA_VERSION,
  XIWEI_PROFILE_REF_SCHEMA_VERSION,
  XIWEI_SKILL_IDS,
  agentEvidenceRefSchema,
  agentRunContextSchema,
  computeAgentCanonicalFingerprint,
  sanitizeAgentErrorMessage,
  xiweiEvidenceDescriptorSchema,
  xiweiProductEvidenceBundleSchema,
  xiweiProfileDraftSchema,
  xiweiSkillDataSchema,
  xiweiSkillInputSchema,
  xiweiSkillResultSchema,
  xiweiSourceLineageSchema,
  type AgentEvidenceRef,
  type AgentSkillResult,
  type XiweiArtifactRef,
  type XiweiBuildData,
  type XiweiExtractData,
  type XiweiProfileVersionRef,
  type XiweiRefreshData,
  type XiweiSourceLineage,
} from '@aivoya/contracts'
import {
  preparedAgentExecutionSchema,
  type PortableAgentModule,
  type PortableExecutionContext,
  type PortableReadPorts,
  type PreparedAgentArtifact,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'

import {
  normalizeXiweiObservations,
  type XiweiProductEvidenceBundleDraft,
  type XiweiSegmentEvidence,
} from './xiwei-product-evidence.js'
import {
  assembleXiweiProfile,
  assembleXiweiRefresh,
  diffXiweiProfiles,
  type XiweiProfileAssemblyDecision,
} from './xiwei-profile-assembly.js'
import {
  computeProductQualificationProfileSemanticFingerprint,
  createProductQualificationProfile,
  type ProductQualificationEvidenceDescriptor,
  type ProductQualificationProfile,
  type ProductQualificationProfileDraft,
} from './product-qualification-profile.js'

export const XIWEI_PORTABLE_MODULE_VERSION = 'xiwei-portable-module/1'

/**
 * Deterministic read boundaries for file-mode execution. In PostgreSQL mode
 * these reads are served by the extraction providers, the artifact store, and
 * the profile store; portable cases replace them with fingerprint-bound
 * fixtures declared in the case manifest. Fixture identities come from the
 * validated Xiwei input references (parse job, artifact ID, profile-version
 * ID), never from the environment or from executable paths.
 */
export const XIWEI_EXTRACTION_FIXTURE_ADAPTER_ID = 'xiwei.extraction/1'
export const XIWEI_EVIDENCE_BUNDLE_STORE_ADAPTER_ID = 'xiwei.evidence-bundle-store/1'
export const XIWEI_PROFILE_STORE_ADAPTER_ID = 'xiwei.profile-store/1'
export const XIWEI_RECALIBRATION_STORE_ADAPTER_ID = 'xiwei.recalibration-store/1'

const DETERMINISTIC_TELEMETRY = {
  durationMs: 0,
  toolCalls: 0,
  modelVersion: 'xiwei-deterministic/1',
  promptVersion: 'none/1',
} as const

const dateTimeSchema = agentRunContextSchema.shape.asOf
const opaqueVersionSchema = z.string().trim().min(1).max(128)
const portableIdSchema = z.string().trim().min(1).max(256).regex(/^[a-z0-9][a-z0-9._:-]*$/i)
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/)

const extractionFixtureSchema = z.object({
  adapterId: z.literal(XIWEI_EXTRACTION_FIXTURE_ADAPTER_ID),
  modelVersion: opaqueVersionSchema,
  promptVersion: opaqueVersionSchema,
  capturedAt: dateTimeSchema,
  sourceId: portableIdSchema,
  observations: z.array(z.unknown()).max(1_000),
  segments: z.array(z.object({
    segmentId: z.string().trim().min(1).max(256),
    evidenceId: z.string().trim().min(1).max(256),
    knowledgeVersionId: z.string().uuid(),
  }).strict()).max(1_000),
  warnings: z.array(z.string().trim().min(1).max(1_000)).max(200).optional(),
}).strict()

const bundleStoreFixtureSchema = z.object({
  adapterId: z.literal(XIWEI_EVIDENCE_BUNDLE_STORE_ADAPTER_ID),
  bundle: z.unknown(),
}).strict()

/**
 * The persisted approved-recalibration entity as served by the artifact store.
 * The module never interprets the recalibration payload; it only binds the
 * entity's tenant/product scope and recomputes the content fingerprint before
 * the refresh assembler sees the producer-neutral reference.
 */
const recalibrationStoreFixtureSchema = z.object({
  adapterId: z.literal(XIWEI_RECALIBRATION_STORE_ADAPTER_ID),
  tenantId: z.string().uuid(),
  productId: z.string().uuid(),
  artifactId: portableIdSchema,
  version: opaqueVersionSchema,
  fingerprint: sha256Schema,
  recalibration: z.unknown(),
}).strict()

const profileStoreFixtureSchema = z.object({
  adapterId: z.literal(XIWEI_PROFILE_STORE_ADAPTER_ID),
  tenantId: z.string().uuid(),
  productId: z.string().uuid(),
  profileVersionId: z.string().uuid(),
  profileVersion: opaqueVersionSchema,
  profileFingerprint: sha256Schema,
  semanticFingerprint: sha256Schema,
  effectiveAt: dateTimeSchema,
  profile: z.unknown(),
  evidence: z.array(xiweiEvidenceDescriptorSchema).min(1).max(1_000),
  evidenceRefs: z.array(agentEvidenceRefSchema).max(1_000),
  sourceLineage: xiweiSourceLineageSchema,
}).strict()

type XiweiSkillId = (typeof XIWEI_SKILL_IDS)[number]

const SKILL_ID_BY_OPERATION = {
  'extract-product-evidence': 'xiwei/extract-product-evidence',
  'build-product-profile': 'xiwei/build-product-profile',
  'refresh-product-profile': 'xiwei/refresh-product-profile',
} as const satisfies Record<string, XiweiSkillId>

interface SafeFailure {
  code: string
  message: string
}

const SAFE_ERROR_CODE_PATTERN = /^XIWEI_[A-Z0-9_]+/

/**
 * Maps deterministic, non-retryable domain failures to a sanitized `failed`
 * receipt. Case-integrity problems (undeclared reads) and unexpected errors
 * are rethrown so the shared runner rejects the run instead of persisting a
 * business result.
 */
function toSafeFailure(error: unknown): SafeFailure | undefined {
  if (error instanceof ZodError) {
    const issue = error.issues[0]
    return {
      code: 'XIWEI_PORTABLE_FIXTURE_INVALID',
      message: issue ? `${issue.path.join('.') || 'value'}: ${issue.message}` : 'invalid fixture',
    }
  }
  if (error instanceof Error) {
    const code = error.message.match(SAFE_ERROR_CODE_PATTERN)?.[0]
    if (code && code.length <= 64) return { code, message: error.message }
  }
  return undefined
}

/**
 * Deterministic UTF-16 code-unit comparator. `localeCompare` depends on the
 * host ICU locale and is forbidden in fingerprint-relevant ordering paths.
 */
function compareUtf16CodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function portableArtifactRef(reference: XiweiArtifactRef): XiweiArtifactRef {
  // Producer identity is an input-only PostgreSQL binding. Keep it out of
  // provider-neutral proposal/profile artifacts so file and database replay
  // remain byte-identical while the adapter still verifies the exact row.
  return {
    artifactId: reference.artifactId,
    artifactType: reference.artifactType,
    schemaVersion: reference.schemaVersion,
    version: reference.version,
    fingerprint: reference.fingerprint,
  }
}

function sourceLineageFromBundle(bundle: XiweiProductEvidenceBundleDraft): XiweiSourceLineage {
  return xiweiSourceLineageSchema.parse({
    productFileId: bundle.productFileId,
    parseJobId: bundle.parseJobId,
    sourceFileSha256: bundle.sourceFileSha256,
    knowledgeVersionIds: [...bundle.knowledgeVersionIds].sort(compareUtf16CodeUnits),
  })
}

function mergeSourceLineages(lineages: readonly XiweiSourceLineage[]): XiweiSourceLineage {
  const first = lineages[0]
  if (!first) throw new Error('XIWEI_SOURCE_LINEAGE_MISSING')
  const parsed = lineages.map((lineage) => xiweiSourceLineageSchema.parse(lineage))
  for (const lineage of parsed.slice(1)) {
    if (lineage.productFileId !== first.productFileId
      || lineage.parseJobId !== first.parseJobId
      || lineage.sourceFileSha256 !== first.sourceFileSha256) {
      throw new Error('XIWEI_SOURCE_LINEAGE_CONFLICT')
    }
  }
  return xiweiSourceLineageSchema.parse({
    ...first,
    knowledgeVersionIds: [...new Set(parsed.flatMap((lineage) => lineage.knowledgeVersionIds))]
      .sort(compareUtf16CodeUnits),
  })
}

/**
 * Merges evidence references from several bounded sources into one sorted,
 * deduplicated list. Duplicate identities are allowed only with byte-identical
 * validated content; the same id carrying different normalized content fails
 * closed — selected evidence content must never depend on input order (no
 * last-write-wins). Every ref is re-validated through the shared
 * AgentEvidenceRef contract and compared with exact deep equality.
 */
export function mergeXiweiEvidenceRefs(refs: readonly AgentEvidenceRef[]): AgentEvidenceRef[] {
  const byId = new Map<string, AgentEvidenceRef>()
  for (const raw of refs) {
    const ref = agentEvidenceRefSchema.parse(raw)
    const existing = byId.get(ref.id)
    if (existing) {
      if (!isDeepStrictEqual(existing, ref)) {
        throw new Error(`XIWEI_EVIDENCE_IDENTITY_CONFLICT:${ref.id}`)
      }
      continue
    }
    byId.set(ref.id, ref)
  }
  return [...byId.values()].sort((left, right) => compareUtf16CodeUnits(left.id, right.id))
}

/**
 * Closes the runtime scope boundary the pure assemblers cannot see: fixture
 * content must be bound to the exact run context tenant and input product.
 * Identity is never silently rewritten; any mismatch fails closed with a
 * stable sanitized code that echoes no tenant/product values.
 */
function assertScopeBinding(
  subject: string,
  expected: { tenantId: string; productId: string },
  actual: { tenantId: string; productId: string },
): void {
  if (actual.tenantId !== expected.tenantId || actual.productId !== expected.productId) {
    throw new Error(`XIWEI_SCOPE_BINDING_MISMATCH:${subject}`)
  }
}

/**
 * The outer predecessor store fixture must carry the exact identity declared
 * by the input predecessor reference and the run context, independent of
 * whether the nested profile payload happens to be internally valid. Fingerprint
 * recomputation against the profile content stays with the pure assembler.
 */
function assertPredecessorBinding(
  context: PortableExecutionContext,
  data: XiweiRefreshData,
  fixture: {
    tenantId: string
    productId: string
    profileVersionId: string
    profileVersion: string
    profileFingerprint: string
    semanticFingerprint: string
  },
): void {
  assertScopeBinding('predecessor scope', { tenantId: context.tenantId, productId: data.productId }, fixture)
  if (fixture.profileVersionId !== data.predecessor.profileVersionId) {
    throw new Error('XIWEI_SCOPE_BINDING_MISMATCH:predecessor profileVersionId')
  }
  if (fixture.profileVersion !== data.predecessor.profileVersion) {
    throw new Error('XIWEI_SCOPE_BINDING_MISMATCH:predecessor profileVersion')
  }
  if (fixture.profileFingerprint !== data.predecessor.profileFingerprint) {
    throw new Error('XIWEI_SCOPE_BINDING_MISMATCH:predecessor profileFingerprint')
  }
  if (fixture.semanticFingerprint !== data.predecessor.semanticFingerprint) {
    throw new Error('XIWEI_SCOPE_BINDING_MISMATCH:predecessor semanticFingerprint')
  }
}

/**
 * The approved-recalibration reference gets the same closed scope boundary as
 * the predecessor and the evidence bundles: the module reads the persisted
 * entity at the boundary, binds it to the exact run context tenant and input
 * product, binds the declared artifact identity, and recomputes the content
 * fingerprint (the pure assembler only ever sees the producer-neutral
 * reference, so the recomputation must happen here). Identity is never
 * silently rewritten; any mismatch fails closed with a stable sanitized code.
 */
function assertRecalibrationBinding(
  context: PortableExecutionContext,
  data: XiweiRefreshData,
  fixture: {
    tenantId: string
    productId: string
    artifactId: string
    version: string
    fingerprint: string
    recalibration: unknown
  },
): void {
  const reference = data.approvedRecalibration
  if (!reference) throw new Error('XIWEI_SCOPE_BINDING_MISMATCH:recalibration reference')
  assertScopeBinding('recalibration scope', { tenantId: context.tenantId, productId: data.productId }, fixture)
  if (fixture.artifactId !== reference.artifactId) {
    throw new Error('XIWEI_SCOPE_BINDING_MISMATCH:recalibration artifactId')
  }
  if (fixture.version !== reference.version) {
    throw new Error('XIWEI_SCOPE_BINDING_MISMATCH:recalibration version')
  }
  if (fixture.fingerprint !== reference.fingerprint) {
    throw new Error('XIWEI_SCOPE_BINDING_MISMATCH:recalibration fingerprint')
  }
  if (computeAgentCanonicalFingerprint(fixture.recalibration) !== reference.fingerprint) {
    throw new Error('XIWEI_SCOPE_BINDING_MISMATCH:recalibration content fingerprint')
  }
}

// Mirrors the assembler's supported-kind mapping; full ref kinds outside this
// map cannot be preserved by the profile store and fail the closure check.
const DESCRIPTOR_KIND_BY_REF_KIND: Partial<Record<
  AgentEvidenceRef['referenceKind'],
  ProductQualificationEvidenceDescriptor['referenceKind']
>> = {
  knowledge_evidence: 'KNOWLEDGE_EVIDENCE',
  canonical_external: 'CANONICAL_EXTERNAL',
  legacy_scoped: 'LEGACY_SCOPED',
}

const PROFILE_FACT_GROUPS = [
  'identity',
  'capabilities',
  'commercial',
  'markets',
  'buyerTargeting',
  'disqualifiers',
] as const

/**
 * The predecessor profile's complete evidence dependency set: profile-level
 * and unstructured refs plus every fact, derivation, and contradiction ref,
 * mirroring the existing ProductQualificationProfile closure semantics — never
 * a reduced subset.
 */
function collectProfileEvidenceDependencyIds(profile: ProductQualificationProfile): Set<string> {
  const ids = new Set<string>([...profile.evidenceRefs, ...profile.unstructuredEvidenceRefs])
  for (const group of PROFILE_FACT_GROUPS) {
    for (const fact of Object.values(profile[group])) {
      for (const id of fact.evidenceRefs) ids.add(id)
      for (const id of fact.derivation?.inputEvidenceRefs ?? []) ids.add(id)
      for (const id of fact.contradiction?.evidenceRefs ?? []) ids.add(id)
    }
  }
  return ids
}

function sameIdSet(left: Set<string>, right: Set<string>): boolean {
  return left.size === right.size && [...left].every((id) => right.has(id))
}

/**
 * Binds the predecessor fixture's three evidence identity representations into
 * one exact closure before the pure refresh assembler runs: the profile
 * dependency ids, the descriptor ids, and the full AgentEvidenceRef ids must
 * be exactly equal; every descriptor and every full ref must belong to the run
 * tenant, and each descriptor referenceKind must map exactly to the kind of
 * the full ref sharing its id. The opaque profile payload is shape-validated
 * through the shared profile draft contract first, so a malformed store
 * fixture safe-fails here instead of throwing through the runner. Nothing is
 * synthesized, mapped over, or rewritten — any deviation fails closed.
 */
function assertPredecessorEvidenceClosure(
  context: PortableExecutionContext,
  fixture: {
    profile: unknown
    evidence: ProductQualificationEvidenceDescriptor[]
    evidenceRefs: AgentEvidenceRef[]
  },
): void {
  const profile = xiweiProfileDraftSchema.strip().parse(fixture.profile) as unknown as ProductQualificationProfile
  const dependencyIds = collectProfileEvidenceDependencyIds(profile)
  const descriptorIds = new Set(fixture.evidence.map((descriptor) => descriptor.id))
  const fullRefIds = new Set(fixture.evidenceRefs.map((ref) => ref.id))
  if (descriptorIds.size !== fixture.evidence.length || fullRefIds.size !== fixture.evidenceRefs.length) {
    throw new Error('XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED:duplicate evidence identity')
  }
  if (!sameIdSet(dependencyIds, descriptorIds) || !sameIdSet(dependencyIds, fullRefIds)) {
    throw new Error('XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED:identity sets differ')
  }
  const refById = new Map(fixture.evidenceRefs.map((ref) => [ref.id, ref]))
  for (const descriptor of fixture.evidence) {
    if (descriptor.tenantId !== context.tenantId) {
      throw new Error('XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED:descriptor tenant mismatch')
    }
    const ref = refById.get(descriptor.id)
    if (!ref || descriptor.referenceKind !== DESCRIPTOR_KIND_BY_REF_KIND[ref.referenceKind]) {
      throw new Error('XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED:descriptor referenceKind mismatch')
    }
  }
  for (const ref of fixture.evidenceRefs) {
    if (ref.tenantId !== context.tenantId) {
      throw new Error('XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED:full ref tenant mismatch')
    }
  }
}

/**
 * Every evidence reference embedded in fixture content must be declared by
 * the case with byte-identical normalized content; the declared evidence
 * files are the fingerprint-bound authority for evidence provenance.
 */
async function assertEvidenceDeclared(
  ports: PortableReadPorts,
  refs: readonly AgentEvidenceRef[],
): Promise<void> {
  for (const ref of refs) {
    const declared = await ports.readEvidence(ref.id)
    if (!isDeepStrictEqual(declared, ref)) {
      throw new Error(`XIWEI_EVIDENCE_CONTENT_MISMATCH:${ref.id}`)
    }
  }
}

function deriveProfileVersionId(parts: readonly string[]): string {
  const hex = createHash('sha256')
    .update(['xiwei-profile-version', ...parts].join('\u0000'))
    .digest('hex')
  const variant = '89ab'.charAt(Number.parseInt(hex.charAt(16), 16) % 4)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function shortId(prefix: string, fingerprint: string): string {
  return `${prefix}-${fingerprint.slice(0, 16)}`
}

function telemetry(modelVersion: string, promptVersion: string, toolCalls: number) {
  return { durationMs: 0, toolCalls, modelVersion, promptVersion }
}

function finalize(
  tenantId: string,
  result: AgentSkillResult,
  artifacts: PreparedAgentArtifact[],
  domainMutations: PreparedAgentExecution['domainMutations'],
  evidenceRefs: readonly AgentEvidenceRef[],
): PreparedAgentExecution {
  const validatedResult = xiweiSkillResultSchema.parse(result)
  const projections = mergeXiweiEvidenceRefs(evidenceRefs)
  // The prepared graph must be reference-free JSON: payloads derived from the
  // same domain objects would otherwise appear as shared references (a JSON
  // round-trip breaks them; structuredClone would preserve them).
  return preparedAgentExecutionSchema.parse(JSON.parse(JSON.stringify({
    tenantId,
    result: validatedResult,
    artifacts,
    domainMutations,
    evidenceProjections: projections,
  })))
}

function failedExecution(
  context: PortableExecutionContext,
  skillId: XiweiSkillId,
  failure: SafeFailure,
  modelVersion: string,
  promptVersion: string,
): PreparedAgentExecution {
  const result = {
    status: 'failed',
    skillId,
    data: {},
    evidenceRefs: [],
    telemetry: telemetry(modelVersion, promptVersion, 0),
    nextHandoffs: [],
    error: {
      code: failure.code,
      message: sanitizeAgentErrorMessage(failure.message).slice(0, 2_000),
      retryable: false,
    },
  } as AgentSkillResult
  return finalize(context.tenantId, result, [], [], [])
}

function stoppedExecution(
  context: PortableExecutionContext,
  skillId: XiweiSkillId,
  reasonCode: string,
  summary: string,
): PreparedAgentExecution {
  const result = {
    status: 'stopped',
    skillId,
    data: { reasonCode, summary },
    evidenceRefs: [],
    telemetry: { ...DETERMINISTIC_TELEMETRY },
    nextHandoffs: [],
  } as AgentSkillResult
  return finalize(context.tenantId, result, [], [], [])
}

// --- extract-product-evidence ---

async function prepareExtraction(
  context: PortableExecutionContext,
  data: XiweiExtractData,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const skillId = SKILL_ID_BY_OPERATION[data.operation]
  let modelVersion = 'xiwei-portable-extraction/1'
  let promptVersion = 'xiwei-portable-extraction/1'
  try {
    const fixture = extractionFixtureSchema.parse(await ports.readProviderFixture(data.parseJobId))
    modelVersion = fixture.modelVersion
    promptVersion = fixture.promptVersion

    // The extraction source must be the exact ProductFile the run was
    // dispatched for. Identity is never remapped to the fixture's pointer.
    if (fixture.sourceId !== data.productFileId) {
      throw new Error('XIWEI_SCOPE_BINDING_MISMATCH:extraction source')
    }

    const sourceBytes = await ports.readSource(fixture.sourceId)
    const sourceFileSha256 = createHash('sha256').update(sourceBytes).digest('hex')

    const segments: XiweiSegmentEvidence[] = []
    for (const segment of fixture.segments) {
      const ref = await ports.readEvidence(segment.evidenceId)
      segments.push({
        segmentId: segment.segmentId,
        evidenceId: ref.id,
        tenantId: ref.tenantId,
        productId: data.productId,
        knowledgeVersionId: segment.knowledgeVersionId,
        sourceType: ref.sourceType,
        sourceId: ref.sourceId,
        claim: ref.claim,
        capturedAt: ref.capturedAt,
        ...(ref.observedAt ? { observedAt: ref.observedAt } : {}),
        ...(ref.expiresAt ? { expiresAt: ref.expiresAt } : {}),
        confidence: ref.confidence,
        ...(ref.critical === undefined ? {} : { critical: ref.critical }),
      })
    }

    const bundle = normalizeXiweiObservations({
      tenantId: context.tenantId,
      productId: data.productId,
      productFileId: data.productFileId,
      parseJobId: data.parseJobId,
      bundleVersion: data.bundleVersion,
      sourceFileSha256,
      capturedAt: fixture.capturedAt,
      asOf: context.asOf,
      observations: fixture.observations,
      segments,
      ...(fixture.warnings ? { warnings: fixture.warnings } : {}),
    })

    if (bundle.evidenceRefs.length === 0) {
      return stoppedExecution(
        context,
        skillId,
        'NO_CITABLE_OBSERVATIONS',
        'The extraction produced no citable observations; no domain state was written.',
      )
    }

    const artifactRef: XiweiArtifactRef = {
      artifactId: shortId('xiwei-evidence-bundle', bundle.fingerprint),
      artifactType: 'product_evidence_bundle',
      schemaVersion: XIWEI_EVIDENCE_BUNDLE_SCHEMA_VERSION,
      version: bundle.bundleVersion,
      fingerprint: bundle.fingerprint,
    }
    const evidenceRefs = mergeXiweiEvidenceRefs(bundle.evidenceRefs)
    const artifacts: PreparedAgentArtifact[] = [{
      artifactId: artifactRef.artifactId,
      entityId: data.productId,
      artifactType: artifactRef.artifactType,
      schemaVersion: artifactRef.schemaVersion,
      version: artifactRef.version,
      fingerprint: artifactRef.fingerprint,
      canonicalJson: bundle as unknown as Record<string, unknown>,
      evidenceIds: evidenceRefs.map((ref) => ref.id),
    }]
    const result = {
      status: 'completed',
      skillId,
      data: {
        artifact: artifactRef,
        summary: `Extracted product evidence bundle ${bundle.bundleVersion} with ${evidenceRefs.length} cited evidence references.`,
      },
      evidenceRefs,
      telemetry: telemetry(modelVersion, promptVersion, 1),
      nextHandoffs: ['xiwei/build-product-profile'],
    } as AgentSkillResult
    return finalize(context.tenantId, result, artifacts, [], evidenceRefs)
  } catch (error) {
    const failure = toSafeFailure(error)
    if (!failure) throw error
    return failedExecution(context, skillId, failure, modelVersion, promptVersion)
  }
}

// --- shared build/refresh outcome mapping ---

interface ProfileStorePayload {
  adapterId: typeof XIWEI_PROFILE_STORE_ADAPTER_ID
  tenantId: string
  productId: string
  profileVersionId: string
  profileVersion: string
  profileFingerprint: string
  semanticFingerprint: string
  effectiveAt: string
  profile: ProductQualificationProfile
  evidence: ProductQualificationEvidenceDescriptor[]
  evidenceRefs: AgentEvidenceRef[]
  sourceBundles: XiweiArtifactRef[]
  sourceLineage: XiweiSourceLineage
  predecessor?: XiweiProfileVersionRef
}

interface AssemblyOutcomeInput {
  context: PortableExecutionContext
  skillId: XiweiSkillId
  productId: string
  targetProfileVersion: string
  effectiveAt: string
  decision: XiweiProfileAssemblyDecision
  evidenceRefs: readonly AgentEvidenceRef[]
  sourceBundles: XiweiArtifactRef[]
  sourceLineage?: XiweiSourceLineage
  predecessor?: { ref: XiweiProfileVersionRef; profile: ProductQualificationProfile; evidence: ProductQualificationEvidenceDescriptor[] }
}

function committableOutcome(input: AssemblyOutcomeInput & {
  decision: Extract<XiweiProfileAssemblyDecision, { status: 'COMMITTABLE' }>
  sourceLineage: XiweiSourceLineage
}): PreparedAgentExecution {
  const profile = createProductQualificationProfile(input.decision.draft)
  const semanticFingerprint = computeProductQualificationProfileSemanticFingerprint(profile, input.decision.evidence)
  const profileVersionId = deriveProfileVersionId([
    input.context.tenantId,
    input.productId,
    input.targetProfileVersion,
    profile.profileFingerprint,
  ])
  const evidenceRefs = mergeXiweiEvidenceRefs(input.evidenceRefs)
  const evidenceIds = evidenceRefs.map((ref) => ref.id)

  const storePayload: ProfileStorePayload = {
    adapterId: XIWEI_PROFILE_STORE_ADAPTER_ID,
    tenantId: input.context.tenantId,
    productId: input.productId,
    profileVersionId,
    profileVersion: input.targetProfileVersion,
    profileFingerprint: profile.profileFingerprint,
    semanticFingerprint,
    effectiveAt: input.effectiveAt,
    profile,
    evidence: input.decision.evidence,
    evidenceRefs,
    sourceBundles: input.sourceBundles,
    sourceLineage: xiweiSourceLineageSchema.parse(input.sourceLineage),
    ...(input.predecessor ? { predecessor: input.predecessor.ref } : {}),
  }

  const profileRefArtifact: PreparedAgentArtifact = {
    artifactId: shortId('xiwei-profile-ref', profile.profileFingerprint),
    entityId: input.productId,
    artifactType: 'product_qualification_profile_ref',
    schemaVersion: XIWEI_PROFILE_REF_SCHEMA_VERSION,
    version: input.targetProfileVersion,
    fingerprint: profile.profileFingerprint,
    canonicalJson: storePayload as unknown as Record<string, unknown>,
    evidenceIds,
  }
  const artifacts: PreparedAgentArtifact[] = [profileRefArtifact]

  const resultData: Record<string, unknown> = {
    artifact: {
      artifactId: profileRefArtifact.artifactId,
      artifactType: profileRefArtifact.artifactType,
      schemaVersion: profileRefArtifact.schemaVersion,
      version: profileRefArtifact.version,
      fingerprint: profileRefArtifact.fingerprint,
      profileVersionId,
    },
    summary: `Committed product qualification profile ${input.targetProfileVersion}.`,
  }

  if (input.predecessor) {
    const diff = diffXiweiProfiles(input.predecessor, { profile: input.decision.draft })
    const diffFingerprint = computeAgentCanonicalFingerprint(diff)
    artifacts.push({
      artifactId: shortId('xiwei-profile-diff', diffFingerprint),
      entityId: input.productId,
      artifactType: 'product_profile_diff',
      schemaVersion: XIWEI_PROFILE_DIFF_SCHEMA_VERSION,
      version: input.targetProfileVersion,
      fingerprint: diffFingerprint,
      canonicalJson: diff as unknown as Record<string, unknown>,
      evidenceIds: diffEvidenceIds(diff, evidenceIds),
    })
    resultData.diff = {
      artifactId: artifacts[1]!.artifactId,
      artifactType: 'product_profile_diff',
      schemaVersion: XIWEI_PROFILE_DIFF_SCHEMA_VERSION,
      version: input.targetProfileVersion,
      fingerprint: diffFingerprint,
    }
  }

  const domainMutations: PreparedAgentExecution['domainMutations'] = [{
    domainType: 'product-qualification-profile',
    identity: `${input.productId}:${input.targetProfileVersion}`,
    schemaVersion: XIWEI_PROFILE_REF_SCHEMA_VERSION,
    version: input.targetProfileVersion,
    fingerprint: profile.profileFingerprint,
    canonicalJson: {
      tenantId: input.context.tenantId,
      productId: input.productId,
      profileVersionId,
      profileVersion: input.targetProfileVersion,
      profileFingerprint: profile.profileFingerprint,
      semanticFingerprint,
      effectiveAt: input.effectiveAt,
      profile: profile as unknown as Record<string, unknown>,
      evidence: input.decision.evidence,
      evidenceRefs,
      evidenceIds,
      sourceBundles: input.sourceBundles,
      sourceLineage: xiweiSourceLineageSchema.parse(input.sourceLineage),
      ...(input.predecessor ? { predecessor: input.predecessor.ref } : {}),
    },
    evidenceIds,
  }]

  const result = {
    status: 'completed',
    skillId: input.skillId,
    data: resultData,
    evidenceRefs,
    telemetry: { ...DETERMINISTIC_TELEMETRY },
    nextHandoffs: input.skillId === 'xiwei/build-product-profile'
      ? ['guanlan/research-target-market']
      : ['xiwei/build-product-profile'],
  } as AgentSkillResult
  return finalize(input.context.tenantId, result, artifacts, domainMutations, evidenceRefs)
}

function diffEvidenceIds(
  diff: ReturnType<typeof diffXiweiProfiles>,
  closedIds: readonly string[],
): string[] {
  const closed = new Set(closedIds)
  const ids = new Set<string>()
  for (const entry of diff.entries) {
    for (const fact of [entry.previous, entry.next]) {
      const candidate = fact as {
        evidenceRefs?: string[]
        derivation?: { inputEvidenceRefs: string[] }
        contradiction?: { evidenceRefs: string[] }
      } | undefined
      if (!candidate) continue
      for (const id of [
        ...(candidate.evidenceRefs ?? []),
        ...(candidate.derivation?.inputEvidenceRefs ?? []),
        ...(candidate.contradiction?.evidenceRefs ?? []),
      ]) {
        if (closed.has(id)) ids.add(id)
      }
    }
  }
  return [...ids].sort(compareUtf16CodeUnits)
}

function reviewOutcome(input: AssemblyOutcomeInput & {
  decision: Extract<XiweiProfileAssemblyDecision, { status: 'REVIEW_REQUIRED' }>
}): PreparedAgentExecution {
  const proposal = input.decision.proposal
  const proposalFingerprint = computeAgentCanonicalFingerprint(proposal)
  const evidenceRefs = mergeXiweiEvidenceRefs(input.evidenceRefs)

  const proposalArtifact: PreparedAgentArtifact = {
    artifactId: shortId('xiwei-profile-proposal', proposalFingerprint),
    entityId: input.productId,
    artifactType: 'product_profile_proposal',
    schemaVersion: XIWEI_PROFILE_PROPOSAL_SCHEMA_VERSION,
    version: input.targetProfileVersion,
    fingerprint: proposalFingerprint,
    canonicalJson: proposal as unknown as Record<string, unknown>,
    evidenceIds: proposal.evidenceDescriptors.map((descriptor) => descriptor.id),
  }
  const artifacts: PreparedAgentArtifact[] = [proposalArtifact]

  const resultData: Record<string, unknown> = {
    proposal: {
      artifactId: proposalArtifact.artifactId,
      artifactType: proposalArtifact.artifactType,
      schemaVersion: proposalArtifact.schemaVersion,
      version: proposalArtifact.version,
      fingerprint: proposalArtifact.fingerprint,
    },
    reviewReasons: input.decision.reasons,
    summary: `Profile assembly for ${input.targetProfileVersion} requires review: ${input.decision.reasons.join(' | ')}.`,
  }

  if (input.predecessor) {
    const diff = diffXiweiProfiles(input.predecessor, {
      profile: proposal.draft as unknown as ProductQualificationProfileDraft,
    })
    const diffFingerprint = computeAgentCanonicalFingerprint(diff)
    artifacts.push({
      artifactId: shortId('xiwei-profile-diff', diffFingerprint),
      entityId: input.productId,
      artifactType: 'product_profile_diff',
      schemaVersion: XIWEI_PROFILE_DIFF_SCHEMA_VERSION,
      version: input.targetProfileVersion,
      fingerprint: diffFingerprint,
      canonicalJson: diff as unknown as Record<string, unknown>,
      evidenceIds: diffEvidenceIds(diff, evidenceRefs.map((ref) => ref.id)),
    })
    resultData.diff = {
      artifactId: artifacts[1]!.artifactId,
      artifactType: 'product_profile_diff',
      schemaVersion: XIWEI_PROFILE_DIFF_SCHEMA_VERSION,
      version: input.targetProfileVersion,
      fingerprint: diffFingerprint,
    }
  }

  const result = {
    status: 'needs_review',
    skillId: input.skillId,
    data: resultData,
    evidenceRefs,
    telemetry: { ...DETERMINISTIC_TELEMETRY },
    nextHandoffs: [],
  } as AgentSkillResult
  return finalize(input.context.tenantId, result, artifacts, [], evidenceRefs)
}

function mapDecision(input: AssemblyOutcomeInput): PreparedAgentExecution {
  if (input.decision.status === 'STOPPED') {
    return stoppedExecution(input.context, input.skillId, input.decision.reasonCode, input.decision.summary)
  }
  if (input.decision.status === 'REVIEW_REQUIRED') {
    return reviewOutcome({ ...input, decision: input.decision })
  }
  if (!input.sourceLineage) {
    throw new Error('XIWEI_SOURCE_LINEAGE_MISSING')
  }
  return committableOutcome({ ...input, decision: input.decision, sourceLineage: input.sourceLineage })
}

// --- build-product-profile ---

async function readBundleFixture(
  ports: PortableReadPorts,
  reference: XiweiArtifactRef,
  scope: { tenantId: string; productId: string },
): Promise<{ raw: unknown; typed: XiweiProductEvidenceBundleDraft; evidenceRefs: AgentEvidenceRef[] }> {
  const fixture = bundleStoreFixtureSchema.parse(await ports.readProviderFixture(reference.artifactId))
  const parsedBundle = xiweiProductEvidenceBundleSchema.safeParse(fixture.bundle)
  if (parsedBundle.success) {
    assertScopeBinding('bundle scope', scope, parsedBundle.data)
    await assertEvidenceDeclared(ports, parsedBundle.data.evidenceRefs)
  }
  // The pure assemblers re-validate the bundle and fail closed to STOPPED on
  // any contract or fingerprint violation; the typed view is only a cast.
  return {
    raw: fixture.bundle,
    typed: fixture.bundle as XiweiProductEvidenceBundleDraft,
    evidenceRefs: parsedBundle.success ? parsedBundle.data.evidenceRefs : [],
  }
}

async function prepareBuild(
  context: PortableExecutionContext,
  data: XiweiBuildData,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const skillId = SKILL_ID_BY_OPERATION[data.operation]
  try {
    const scope = { tenantId: context.tenantId, productId: data.productId }
    const bundle = await readBundleFixture(ports, data.evidenceBundle, scope)
    const decision = assembleXiweiProfile({
      bundle: bundle.typed,
      targetProfileVersion: data.targetProfileVersion,
      effectiveAt: data.effectiveAt,
      reviewPolicy: data.reviewPolicy,
      sourceBundle: portableArtifactRef(data.evidenceBundle),
    })
    return mapDecision({
      context,
      skillId,
      productId: data.productId,
      targetProfileVersion: data.targetProfileVersion,
      effectiveAt: data.effectiveAt,
      decision,
      evidenceRefs: bundle.evidenceRefs,
      sourceBundles: [portableArtifactRef(data.evidenceBundle)],
      sourceLineage: sourceLineageFromBundle(bundle.typed),
    })
  } catch (error) {
    const failure = toSafeFailure(error)
    if (!failure) throw error
    return failedExecution(context, skillId, failure, 'xiwei-portable-build/1', 'xiwei-portable-build/1')
  }
}

// --- refresh-product-profile ---

async function prepareRefresh(
  context: PortableExecutionContext,
  data: XiweiRefreshData,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const skillId = SKILL_ID_BY_OPERATION[data.operation]
  try {
    const predecessorFixture = profileStoreFixtureSchema.parse(
      await ports.readProviderFixture(data.predecessor.profileVersionId),
    )
    assertPredecessorBinding(context, data, predecessorFixture)
    assertPredecessorEvidenceClosure(context, predecessorFixture)
    await assertEvidenceDeclared(ports, predecessorFixture.evidenceRefs)
    const predecessor = {
      ref: data.predecessor,
      profile: predecessorFixture.profile as ProductQualificationProfile,
      evidence: predecessorFixture.evidence,
    }

    const bundles: Array<{ bundle: XiweiProductEvidenceBundleDraft; sourceBundle: XiweiArtifactRef }> = []
    const bundleEvidenceRefs: AgentEvidenceRef[] = []
    const scope = { tenantId: context.tenantId, productId: data.productId }
    for (const reference of data.evidenceBundles) {
      const bundle = await readBundleFixture(ports, reference, scope)
      bundleEvidenceRefs.push(...bundle.evidenceRefs)
      bundles.push({ bundle: bundle.typed, sourceBundle: portableArtifactRef(reference) })
    }

    // The approved recalibration is bound to the run scope at this boundary,
    // exactly like the predecessor and the bundles, before the assembler sees
    // the producer-neutral reference.
    let approvedRecalibration: XiweiArtifactRef | undefined
    if (data.approvedRecalibration) {
      const recalibrationFixture = recalibrationStoreFixtureSchema.parse(
        await ports.readProviderFixture(data.approvedRecalibration.artifactId),
      )
      assertRecalibrationBinding(context, data, recalibrationFixture)
      approvedRecalibration = portableArtifactRef(data.approvedRecalibration)
    }

    const decision = assembleXiweiRefresh({
      predecessor,
      bundles,
      targetProfileVersion: data.targetProfileVersion,
      effectiveAt: data.effectiveAt,
      reviewPolicy: data.reviewPolicy,
      ...(approvedRecalibration ? { approvedRecalibration } : {}),
    })
    return mapDecision({
      context,
      skillId,
      productId: data.productId,
      targetProfileVersion: data.targetProfileVersion,
      effectiveAt: data.effectiveAt,
      decision,
      evidenceRefs: mergeXiweiEvidenceRefs([...predecessorFixture.evidenceRefs, ...bundleEvidenceRefs]),
      sourceBundles: [...data.evidenceBundles].map(portableArtifactRef).sort((left, right) =>
        compareUtf16CodeUnits(left.artifactId, right.artifactId)
        || compareUtf16CodeUnits(left.version, right.version)
        || compareUtf16CodeUnits(left.fingerprint, right.fingerprint)),
      sourceLineage: mergeSourceLineages([
        predecessorFixture.sourceLineage,
        ...bundles.map(({ bundle }) => sourceLineageFromBundle(bundle)),
      ]),
      predecessor,
    })
  } catch (error) {
    const failure = toSafeFailure(error)
    if (!failure) throw error
    return failedExecution(context, skillId, failure, 'xiwei-portable-refresh/1', 'xiwei-portable-refresh/1')
  }
}

/**
 * Creates the Xiwei conformance adapter for the shared portable runner. The
 * adapter holds no business rules: observation normalization, profile
 * assembly, refresh overlay, and semantic diff all live in the Xiwei pure
 * domain functions; parsing, paths, replay, and output commit live in the
 * shared runtime. It performs no model, provider, database, network, clock,
 * or environment access and never dispatches handoffs.
 */
export function createXiweiPortableModule(): PortableAgentModule {
  return {
    agentId: 'xiwei',
    moduleVersion: XIWEI_PORTABLE_MODULE_VERSION,
    skillIds: XIWEI_SKILL_IDS,
    async prepare(context, input, ports) {
      const parsed = xiweiSkillInputSchema.parse(input)
      const data = xiweiSkillDataSchema.parse(parsed.data)
      switch (data.operation) {
        case 'extract-product-evidence':
          return prepareExtraction(context, data, ports)
        case 'build-product-profile':
          return prepareBuild(context, data, ports)
        case 'refresh-product-profile':
          return prepareRefresh(context, data, ports)
      }
    },
  }
}
