import { isDeepStrictEqual } from 'node:util'

import { ZodError } from 'zod'

import {
  XIWEI_PROFILE_REF_SCHEMA_VERSION,
  computeAgentCanonicalFingerprint,
  guanlanPortableResearchDataSchema,
  guanlanPortableSkillInputSchema,
  guanlanSkillResultSchema,
  sanitizeAgentErrorMessage,
  xiweiCompletedProfileArtifactPayloadSchema,
  type AgentEvidenceRef,
  type GuanlanPortableResearchData,
  type GuanlanSkillResult,
  type MarketBrief,
} from '@aivoya/contracts'
import {
  preparedAgentExecutionSchema,
  type PortableAgentModule,
  type PortableExecutionContext,
  type PortableReadPorts,
  type PreparedAgentArtifact,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'

import { prepareGuanlanSkill } from './guanlan-core.js'
import {
  createProductQualificationProfile,
  type ProductQualificationProfile,
  type ProductQualificationProfileDraft,
} from './product-qualification-profile.js'

export const GUANLAN_PORTABLE_MODULE_VERSION = 'guanlan-portable-module/1'

const DETERMINISTIC_TELEMETRY = {
  durationMs: 0,
  toolCalls: 0,
  modelVersion: 'guanlan-deterministic/1',
  promptVersion: 'none/1',
} as const

interface SafeFailure {
  code: string
  message: string
}

const SAFE_ERROR_CODE_PATTERN = /^GUANLAN_[A-Z0-9_]+/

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
      code: 'GUANLAN_PORTABLE_ARTIFACT_PAYLOAD_INVALID',
      message: issue ? `${issue.path.join('.') || 'value'}: ${issue.message}` : 'invalid artifact payload',
    }
  }
  if (error instanceof Error) {
    const code = error.message.match(SAFE_ERROR_CODE_PATTERN)?.[0]
    if (code && code.length <= 64) return { code, message: error.message }
  }
  return undefined
}

/**
 * Every evidence reference carried by the input or embedded in the consumed
 * artifact must be declared by the case with byte-identical normalized
 * content; the declared evidence files are the fingerprint-bound authority
 * for evidence provenance. Undeclared evidence is a case-integrity problem
 * and is rethrown, not safe-failed.
 */
async function assertEvidenceDeclared(
  ports: PortableReadPorts,
  refs: readonly AgentEvidenceRef[],
): Promise<void> {
  for (const ref of refs) {
    const declared = await ports.readEvidence(ref.id)
    if (!isDeepStrictEqual(declared, ref)) {
      throw new Error(`GUANLAN_PORTABLE_EVIDENCE_CONTENT_MISMATCH:${ref.id}`)
    }
  }
}

function finalize(
  tenantId: string,
  result: GuanlanSkillResult,
  artifacts: PreparedAgentArtifact[],
  domainMutations: PreparedAgentExecution['domainMutations'],
): PreparedAgentExecution {
  const validatedResult = guanlanSkillResultSchema.parse(result)
  // The prepared graph must be reference-free JSON: payloads derived from the
  // same domain objects would otherwise appear as shared references (a JSON
  // round-trip breaks them; structuredClone would preserve them).
  return preparedAgentExecutionSchema.parse(JSON.parse(JSON.stringify({
    tenantId,
    result: validatedResult,
    artifacts,
    domainMutations,
    evidenceProjections: validatedResult.evidenceRefs,
  })))
}

function failedExecution(
  context: PortableExecutionContext,
  failure: SafeFailure,
): PreparedAgentExecution {
  const result = {
    status: 'failed',
    skillId: 'guanlan/research-target-market',
    data: { kind: 'failed', reasonCode: failure.code },
    evidenceRefs: [],
    telemetry: { ...DETERMINISTIC_TELEMETRY },
    nextHandoffs: [],
    error: {
      code: failure.code,
      message: sanitizeAgentErrorMessage(failure.message).slice(0, 2_000),
      retryable: false,
    },
  } as GuanlanSkillResult
  return finalize(context.tenantId, result, [], [])
}

function completedExecution(
  context: PortableExecutionContext,
  data: GuanlanPortableResearchData,
  result: GuanlanSkillResult,
): PreparedAgentExecution {
  // The Guanlan result contract guarantees completed research data carries a
  // validated market brief.
  const brief = (result.data as { kind: 'market_brief'; brief: MarketBrief }).brief
  const evidenceIds = result.evidenceRefs.map((ref) => ref.id)
  const artifacts: PreparedAgentArtifact[] = [{
    artifactId: `guanlan-market-brief-${brief.fingerprint.slice(0, 16)}`,
    entityId: data.productId,
    artifactType: 'market_brief',
    schemaVersion: brief.schemaVersion,
    version: brief.version,
    fingerprint: brief.fingerprint,
    canonicalJson: brief as unknown as Record<string, unknown>,
    evidenceIds,
  }]
  const domainMutations: PreparedAgentExecution['domainMutations'] = [{
    domainType: 'market-brief',
    identity: `${data.productId}:${brief.version}`,
    schemaVersion: brief.schemaVersion,
    version: brief.version,
    fingerprint: brief.fingerprint,
    canonicalJson: brief as unknown as Record<string, unknown>,
    evidenceIds,
  }]
  return finalize(context.tenantId, result, artifacts, domainMutations)
}

/**
 * The resolved artifact is a three-layer boundary: the adapter validates the
 * returned identity (deep equality at the read site), the canonical JSON
 * (content fingerprint and payload schema), and here the wrapper evidenceIds —
 * sorted by UTF-16 code units, unique, and exactly the canonical payload
 * evidence closure — instead of trusting the read-port implementation.
 */
function assertWrapperEvidenceIds(
  returned: readonly string[],
  payloadEvidenceRefs: readonly AgentEvidenceRef[],
): void {
  if (new Set(returned).size !== returned.length) {
    throw new Error('GUANLAN_PORTABLE_ARTIFACT_EVIDENCE_IDS_MISMATCH:duplicate wrapper evidence id')
  }
  for (let index = 1; index < returned.length; index += 1) {
    if (compareUtf16(returned[index - 1]!, returned[index]!) > 0) {
      throw new Error('GUANLAN_PORTABLE_ARTIFACT_EVIDENCE_IDS_MISMATCH:wrapper evidence ids are not sorted by UTF-16 code units')
    }
  }
  const closure = [...new Set(payloadEvidenceRefs.map((ref) => ref.id))].sort(compareUtf16)
  if (returned.length !== closure.length || returned.some((id, index) => id !== closure[index])) {
    throw new Error('GUANLAN_PORTABLE_ARTIFACT_EVIDENCE_IDS_MISMATCH:wrapper evidence ids do not equal the payload evidence closure')
  }
}

function compareUtf16(left: string, right: string): number {
  const length = Math.min(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const difference = left.charCodeAt(index) - right.charCodeAt(index)
    if (difference !== 0) return difference
  }
  return left.length - right.length
}

/**
 * Reads the one full profile artifact identity through the shared ports and
 * verifies every layer of its binding before the accepted Guanlan core runs:
 * exact artifact type and schema version, tenant/product/entity scope, opaque
 * profile version and native fingerprint against the run context, the returned
 * identity and wrapper evidenceIds of the resolved artifact, the outer content
 * fingerprint, the shared Xiwei completed-payload contract (strict nested
 * profile and evidence closure), and finally the recomputed
 * ProductQualificationProfile fingerprint through the canonical builder.
 * Nothing is synthesized or rewritten — any deviation fails closed.
 */
async function prepareResearch(
  context: PortableExecutionContext,
  data: GuanlanPortableResearchData,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const identity = data.profileArtifact
  if (identity.artifactType !== 'product_qualification_profile_ref'
    || identity.schemaVersion !== XIWEI_PROFILE_REF_SCHEMA_VERSION) {
    throw new Error('GUANLAN_PORTABLE_ARTIFACT_TYPE_MISMATCH')
  }
  if (identity.tenantId !== context.tenantId || identity.entityId !== data.productId) {
    throw new Error('GUANLAN_PORTABLE_ARTIFACT_BINDING_MISMATCH:scope')
  }
  if (identity.version !== context.productProfileVersion
    || identity.fingerprint !== context.productProfileFingerprint) {
    throw new Error('GUANLAN_PORTABLE_ARTIFACT_BINDING_MISMATCH:profile lineage')
  }

  const artifact = await ports.readArtifact(identity)
  if (computeAgentCanonicalFingerprint(artifact.canonicalJson) !== identity.contentFingerprint) {
    throw new Error('GUANLAN_PORTABLE_CONTENT_FINGERPRINT_MISMATCH')
  }
  if (!isDeepStrictEqual(artifact.identity, identity)) {
    throw new Error('GUANLAN_PORTABLE_ARTIFACT_IDENTITY_MISMATCH:returned identity differs from the requested full identity')
  }

  const payload = xiweiCompletedProfileArtifactPayloadSchema.parse(artifact.canonicalJson)
  assertWrapperEvidenceIds(artifact.evidenceIds, payload.evidenceRefs)
  if (payload.tenantId !== context.tenantId || payload.productId !== data.productId
    || payload.profileVersion !== identity.version || payload.profileFingerprint !== identity.fingerprint) {
    throw new Error('GUANLAN_PORTABLE_PAYLOAD_BINDING_MISMATCH')
  }

  const { profileFingerprint: claimedFingerprint, ...profileDraft } = payload.profile as unknown as
    ProductQualificationProfile
  let profile: ProductQualificationProfile
  try {
    profile = createProductQualificationProfile(profileDraft as ProductQualificationProfileDraft)
  } catch {
    throw new Error('GUANLAN_PORTABLE_PROFILE_INVALID:canonical builder rejected the nested profile')
  }
  if (profile.profileFingerprint !== claimedFingerprint) {
    throw new Error('GUANLAN_PORTABLE_PROFILE_FINGERPRINT_MISMATCH')
  }

  await assertEvidenceDeclared(ports, [...payload.evidenceRefs, ...data.evidenceRefs])

  const result = prepareGuanlanSkill({
    tenantId: context.tenantId,
    productId: data.productId,
    asOf: context.asOf,
    profileVersion: payload.profileVersion,
    profileFingerprint: payload.profileFingerprint,
    skillId: 'guanlan/research-target-market',
    targetGeographies: data.targetGeographies,
    excludedGeographies: data.excludedGeographies,
    observations: data.observations,
    evidenceRefs: data.evidenceRefs,
    marketEvidence: data.marketEvidence,
    profile: payload.profile as unknown as ProductQualificationProfile,
    targetMarketBriefVersion: data.targetMarketBriefVersion,
  })
  if (result.status === 'completed') {
    return completedExecution(context, data, result)
  }
  // needs_review, stopped, and failed results carry no artifacts, no
  // authoritative domain mutation, and no handoff intent; evidence
  // projections mirror exactly what the result references (empty for
  // stopped/failed).
  return finalize(context.tenantId, result, [], [])
}

/**
 * Creates the Guanlan conformance adapter for the shared portable runner. The
 * adapter holds no business rules: market-brief assembly lives in the
 * accepted Guanlan pure core; parsing, paths, replay, and output commit live
 * in the shared runtime. It performs no model, provider, database, network,
 * clock, or environment access and never dispatches handoffs.
 */
export function createGuanlanPortableModule(): PortableAgentModule {
  return {
    agentId: 'guanlan',
    moduleVersion: GUANLAN_PORTABLE_MODULE_VERSION,
    skillIds: ['guanlan/research-target-market'],
    async prepare(context, input, ports) {
      let data: GuanlanPortableResearchData
      try {
        // Input-contract failures are deterministic business failures at the
        // Portable boundary. Return a sanitized receipt with zero outputs so
        // malformed raw/aliased MarketBrief versions cannot escape as runner
        // exceptions (artifact read/persistence failures still rethrow below).
        const parsed = guanlanPortableSkillInputSchema.parse(input)
        data = guanlanPortableResearchDataSchema.parse(parsed.data)
      } catch (error) {
        if (error instanceof ZodError) {
          const issue = error.issues[0]
          return failedExecution(context, {
            code: 'GUANLAN_PORTABLE_INPUT_INVALID',
            message: issue ? `${issue.path.join('.') || 'value'}: ${issue.message}` : 'invalid portable input',
          })
        }
        const failure = toSafeFailure(error)
        if (!failure) throw error
        return failedExecution(context, failure)
      }
      // Keep artifact payload validation on its existing, more specific safe
      // failure code; only the envelope/data parse above uses INPUT_INVALID.
      try {
        return await prepareResearch(context, data, ports)
      } catch (error) {
        const failure = toSafeFailure(error)
        if (!failure) throw error
        return failedExecution(context, failure)
      }
    },
  }
}
