import { isDeepStrictEqual } from 'node:util'

import { ZodError } from 'zod'

import {
  XIWEI_PROFILE_REF_SCHEMA_VERSION,
  computeAgentCanonicalFingerprint,
  guanlanPortableDataSchema,
  guanlanPortableSkillInputSchema,
  guanlanSkillResultSchema,
  marketBriefSchema,
  buyerSearchStrategySchema,
  sanitizeAgentErrorMessage,
  xiweiCompletedProfileArtifactPayloadSchema,
  type AgentEvidenceRef,
  type GuanlanPortableDesignData,
  type GuanlanPortableMonitorData,
  type GuanlanPortableResearchData,
  type GuanlanSkillResult,
  type MarketBrief,
  type BuyerSearchStrategy,
  type MarketSignalChangeProposal,
} from '@aivoya/contracts'
import {
  preparedAgentExecutionSchema,
  type PortableAgentModule,
  type PortableModuleInvocation,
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
  skillId: GuanlanSkillResult['skillId'],
  failure: SafeFailure,
): PreparedAgentExecution {
  const result = {
    status: 'failed',
    skillId,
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
  // Artifact wrapper evidence must equal the canonical payload closure, while
  // the result projection may intentionally include additional run evidence.
  const evidenceIds = [...new Set(brief.evidenceRefs)].sort(compareUtf16)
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
  payloadEvidenceRefs: readonly AgentEvidenceRef[] | readonly string[],
): void {
  if (new Set(returned).size !== returned.length) {
    throw new Error('GUANLAN_PORTABLE_ARTIFACT_EVIDENCE_IDS_MISMATCH:duplicate wrapper evidence id')
  }
  for (let index = 1; index < returned.length; index += 1) {
    if (compareUtf16(returned[index - 1]!, returned[index]!) > 0) {
      throw new Error('GUANLAN_PORTABLE_ARTIFACT_EVIDENCE_IDS_MISMATCH:wrapper evidence ids are not sorted by UTF-16 code units')
    }
  }
  const closure = [...new Set(payloadEvidenceRefs.map((ref) => typeof ref === 'string' ? ref : ref.id))].sort(compareUtf16)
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

interface ResolvedProfile {
  readonly payload: {
    tenantId: string
    productId: string
    profileVersion: string
    profileFingerprint: string
    profile: ProductQualificationProfile
    evidenceRefs: AgentEvidenceRef[]
  }
  readonly profile: ProductQualificationProfile
}

/** Reads and verifies the exact completed Xiwei profile artifact identity. */
async function readProfile(
  context: PortableExecutionContext,
  productId: string,
  identity: GuanlanPortableResearchData['profileArtifact'],
  ports: PortableReadPorts,
): Promise<ResolvedProfile> {
  if (identity.artifactType !== 'product_qualification_profile_ref'
    || identity.schemaVersion !== XIWEI_PROFILE_REF_SCHEMA_VERSION) {
    throw new Error('GUANLAN_PORTABLE_ARTIFACT_TYPE_MISMATCH')
  }
  if (identity.tenantId !== context.tenantId || identity.entityId !== productId) {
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
  if (payload.tenantId !== context.tenantId || payload.productId !== productId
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
  return { payload: { ...payload, profile } as ResolvedProfile['payload'], profile }
}

function assertArtifactEvidenceClosure(
  payloadEvidenceIds: readonly string[],
  suppliedRefs: readonly AgentEvidenceRef[],
  code: string,
): void {
  const supplied = new Set(suppliedRefs.map((ref) => ref.id))
  for (const id of payloadEvidenceIds) {
    if (!supplied.has(id)) throw new Error(`${code}:${id}`)
  }
}

function assertNativeArtifactFingerprint(
  artifact: MarketBrief | BuyerSearchStrategy,
  code: string,
): void {
  const { fingerprint, ...content } = artifact
  if (computeAgentCanonicalFingerprint(content) !== fingerprint) throw new Error(code)
}

async function readMarketBrief(
  context: PortableExecutionContext,
  productId: string,
  identity: GuanlanPortableDesignData['marketBriefArtifact'],
  ports: PortableReadPorts,
): Promise<MarketBrief> {
  if (identity.artifactType !== 'market_brief' || identity.schemaVersion !== 'market-brief/v1') {
    throw new Error('GUANLAN_PORTABLE_MARKET_BRIEF_ARTIFACT_TYPE_MISMATCH')
  }
  if (identity.tenantId !== context.tenantId || identity.entityId !== productId) {
    throw new Error('GUANLAN_PORTABLE_MARKET_BRIEF_BINDING_MISMATCH:scope')
  }
  const artifact = await ports.readArtifact(identity)
  if (computeAgentCanonicalFingerprint(artifact.canonicalJson) !== identity.contentFingerprint) {
    throw new Error('GUANLAN_PORTABLE_MARKET_BRIEF_CONTENT_FINGERPRINT_MISMATCH')
  }
  if (!isDeepStrictEqual(artifact.identity, identity)) {
    throw new Error('GUANLAN_PORTABLE_MARKET_BRIEF_ARTIFACT_IDENTITY_MISMATCH')
  }
  const brief = marketBriefSchema.parse(artifact.canonicalJson)
  assertNativeArtifactFingerprint(brief, 'GUANLAN_PORTABLE_MARKET_BRIEF_FINGERPRINT_MISMATCH')
  assertWrapperEvidenceIds(artifact.evidenceIds, brief.evidenceRefs)
  if (brief.tenantId !== context.tenantId || brief.productId !== productId
    || brief.version !== identity.version || brief.fingerprint !== identity.fingerprint
    || identity.tenantId !== context.tenantId || identity.entityId !== productId
    || brief.productProfileVersion !== context.productProfileVersion
    || brief.productProfileFingerprint !== context.productProfileFingerprint) {
    throw new Error('GUANLAN_PORTABLE_MARKET_BRIEF_BINDING_MISMATCH')
  }
  return brief
}

async function readStrategy(
  context: PortableExecutionContext,
  productId: string,
  identity: GuanlanPortableMonitorData['strategyArtifact'],
  ports: PortableReadPorts,
): Promise<BuyerSearchStrategy> {
  if (identity.artifactType !== 'buyer_search_strategy' || identity.schemaVersion !== 'buyer-search-strategy/v1') {
    throw new Error('GUANLAN_PORTABLE_STRATEGY_ARTIFACT_TYPE_MISMATCH')
  }
  if (identity.tenantId !== context.tenantId || identity.entityId !== productId) {
    throw new Error('GUANLAN_PORTABLE_STRATEGY_BINDING_MISMATCH:scope')
  }
  const artifact = await ports.readArtifact(identity)
  if (computeAgentCanonicalFingerprint(artifact.canonicalJson) !== identity.contentFingerprint) {
    throw new Error('GUANLAN_PORTABLE_STRATEGY_CONTENT_FINGERPRINT_MISMATCH')
  }
  if (!isDeepStrictEqual(artifact.identity, identity)) {
    throw new Error('GUANLAN_PORTABLE_STRATEGY_ARTIFACT_IDENTITY_MISMATCH')
  }
  const strategy = buyerSearchStrategySchema.parse(artifact.canonicalJson)
  assertNativeArtifactFingerprint(strategy, 'GUANLAN_PORTABLE_STRATEGY_FINGERPRINT_MISMATCH')
  assertWrapperEvidenceIds(artifact.evidenceIds, strategy.evidenceRefs)
  if (strategy.tenantId !== context.tenantId || strategy.productId !== productId
    || strategy.version !== identity.version || strategy.fingerprint !== identity.fingerprint
    || identity.tenantId !== context.tenantId || identity.entityId !== productId
    || strategy.productProfileVersion !== context.productProfileVersion
    || strategy.productProfileFingerprint !== context.productProfileFingerprint) {
    throw new Error('GUANLAN_PORTABLE_STRATEGY_BINDING_MISMATCH')
  }
  return strategy
}

async function prepareResearch(
  context: PortableExecutionContext,
  data: GuanlanPortableResearchData,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const resolved = await readProfile(context, data.productId, data.profileArtifact, ports)
  await assertEvidenceDeclared(ports, [...resolved.payload.evidenceRefs, ...data.evidenceRefs])

  const result = prepareGuanlanSkill({
    tenantId: context.tenantId,
    productId: data.productId,
    asOf: context.asOf,
    profileVersion: resolved.payload.profileVersion,
    profileFingerprint: resolved.payload.profileFingerprint,
    skillId: 'guanlan/research-target-market',
    targetGeographies: data.targetGeographies,
    excludedGeographies: data.excludedGeographies,
    observations: data.observations,
    evidenceRefs: data.evidenceRefs,
    marketEvidence: data.marketEvidence,
    profile: resolved.profile,
    targetMarketBriefVersion: data.targetMarketBriefVersion,
  })
  if (result.status === 'completed') return completedExecution(context, data, result)
  return finalize(context.tenantId, result, [], [])
}

function completedDesignExecution(
  context: PortableExecutionContext,
  data: GuanlanPortableDesignData,
  result: GuanlanSkillResult,
): PreparedAgentExecution {
  if (result.status !== 'completed' || result.data.kind !== 'strategy') {
    return finalize(context.tenantId, result, [], [])
  }
  const strategy = (result.data as { kind: 'strategy'; strategy: BuyerSearchStrategy }).strategy
  const evidenceIds = [...new Set(strategy.evidenceRefs)].sort(compareUtf16)
  const artifact: PreparedAgentArtifact = {
    artifactId: `guanlan-buyer-search-strategy-${strategy.fingerprint.slice(0, 16)}`,
    entityId: data.productId,
    artifactType: 'buyer_search_strategy',
    schemaVersion: strategy.schemaVersion,
    version: strategy.version,
    fingerprint: strategy.fingerprint,
    canonicalJson: strategy as unknown as Record<string, unknown>,
    evidenceIds,
  }
  const domainMutations: PreparedAgentExecution['domainMutations'] = [{
    domainType: 'buyer-search-strategy',
    identity: `${data.productId}:${strategy.version}`,
    schemaVersion: strategy.schemaVersion,
    version: strategy.version,
    fingerprint: strategy.fingerprint,
    canonicalJson: strategy as unknown as Record<string, unknown>,
    evidenceIds,
  }]
  return finalize(context.tenantId, result, [artifact], domainMutations)
}

async function prepareDesign(
  context: PortableExecutionContext,
  data: GuanlanPortableDesignData,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const resolved = await readProfile(context, data.productId, data.profileArtifact, ports)
  const brief = await readMarketBrief(context, data.productId, data.marketBriefArtifact, ports)
  assertArtifactEvidenceClosure(brief.evidenceRefs, data.evidenceRefs, 'GUANLAN_PORTABLE_MARKET_BRIEF_EVIDENCE_CLOSURE_MISMATCH')
  await assertEvidenceDeclared(ports, [...resolved.payload.evidenceRefs, ...data.evidenceRefs])
  const result = prepareGuanlanSkill({
    tenantId: context.tenantId,
    productId: data.productId,
    asOf: context.asOf,
    profileVersion: resolved.payload.profileVersion,
    profileFingerprint: resolved.payload.profileFingerprint,
    skillId: 'guanlan/design-buyer-search',
    marketBrief: brief,
    marketEvidence: data.marketEvidence,
    evidenceRefs: data.evidenceRefs,
    policy: data.policy,
    profile: resolved.profile,
    targetBuyerSearchStrategyVersion: data.targetBuyerSearchStrategyVersion,
  })
  return completedDesignExecution(context, data, result)
}

function monitorProposalExecution(
  context: PortableExecutionContext,
  data: GuanlanPortableMonitorData,
  result: GuanlanSkillResult,
): PreparedAgentExecution {
  if (result.status !== 'needs_review' || result.data.kind !== 'market_signal_change_proposal') {
    return finalize(context.tenantId, result, [], [])
  }
  const proposal = (result.data as { kind: 'market_signal_change_proposal'; proposal: MarketSignalChangeProposal }).proposal
  const fingerprint = computeAgentCanonicalFingerprint(proposal)
  const evidenceIds = [...new Set(proposal.evidenceRefs)].sort(compareUtf16)
  const artifact: PreparedAgentArtifact = {
    artifactId: `guanlan-market-signal-change-proposal-${fingerprint.slice(0, 16)}`,
    entityId: data.productId,
    artifactType: 'market_signal_change_proposal',
    schemaVersion: proposal.schemaVersion,
    version: proposal.schemaVersion,
    fingerprint,
    canonicalJson: proposal as unknown as Record<string, unknown>,
    evidenceIds,
  }
  return finalize(context.tenantId, result, [artifact], [])
}

async function prepareMonitor(
  context: PortableExecutionContext,
  data: GuanlanPortableMonitorData,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const resolved = await readProfile(context, data.productId, data.profileArtifact, ports)
  const brief = await readMarketBrief(context, data.productId, data.marketBriefArtifact, ports)
  const strategy = await readStrategy(context, data.productId, data.strategyArtifact, ports)
  if (strategy.marketBriefVersion !== brief.version || strategy.marketBriefFingerprint !== brief.fingerprint) {
    throw new Error('GUANLAN_PORTABLE_STRATEGY_BRIEF_LINEAGE_MISMATCH')
  }
  assertArtifactEvidenceClosure(brief.evidenceRefs, data.evidenceRefs, 'GUANLAN_PORTABLE_MARKET_BRIEF_EVIDENCE_CLOSURE_MISMATCH')
  assertArtifactEvidenceClosure(strategy.evidenceRefs, data.evidenceRefs, 'GUANLAN_PORTABLE_STRATEGY_EVIDENCE_CLOSURE_MISMATCH')
  await assertEvidenceDeclared(ports, [...resolved.payload.evidenceRefs, ...data.evidenceRefs])
  const result = prepareGuanlanSkill({
    tenantId: context.tenantId,
    productId: data.productId,
    asOf: context.asOf,
    profileVersion: resolved.payload.profileVersion,
    profileFingerprint: resolved.payload.profileFingerprint,
    skillId: 'guanlan/monitor-market-signals',
    marketBrief: brief,
    strategy,
    signals: data.signals,
    materialityPolicy: data.materialityPolicy,
    marketEvidence: data.marketEvidence,
    evidenceRefs: data.evidenceRefs,
    profile: resolved.profile,
  })
  return monitorProposalExecution(context, data, result)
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
    skillIds: [
      'guanlan/research-target-market',
      'guanlan/design-buyer-search',
      'guanlan/monitor-market-signals',
    ],
    async prepare(context, input, ports, invocation?: PortableModuleInvocation) {
      const rawOperation = typeof input.data === 'object' && input.data !== null
        && typeof (input.data as Record<string, unknown>).operation === 'string'
        ? (input.data as Record<string, unknown>).operation
        : undefined
      const legacySkillId: GuanlanSkillResult['skillId'] = rawOperation === 'design-buyer-search'
        ? 'guanlan/design-buyer-search'
        : rawOperation === 'monitor-market-signals'
          ? 'guanlan/monitor-market-signals'
          : 'guanlan/research-target-market'
      // The shared runner passes an immutable manifest-derived invocation.
      // Prefer it over data.operation so malformed/missing operation values
      // fail under the requested Design/Monitor Skill instead of falling back
      // to Research. The legacy three-argument direct harness remains
      // operation-compatible when no invocation is supplied.
      const skillId: GuanlanSkillResult['skillId'] = invocation?.skillId === 'guanlan/design-buyer-search'
        ? 'guanlan/design-buyer-search'
        : invocation?.skillId === 'guanlan/monitor-market-signals'
          ? 'guanlan/monitor-market-signals'
          : invocation?.skillId === 'guanlan/research-target-market'
            ? 'guanlan/research-target-market'
            : legacySkillId
      let data: GuanlanPortableResearchData | GuanlanPortableDesignData | GuanlanPortableMonitorData
      try {
        // Input-contract failures are deterministic business failures at the
        // Portable boundary. Return a sanitized receipt with zero outputs so
        // malformed raw/aliased MarketBrief versions cannot escape as runner
        // exceptions (artifact read/persistence failures still rethrow below).
        const parsed = guanlanPortableSkillInputSchema.parse(input)
        data = guanlanPortableDataSchema.parse(parsed.data)
      } catch (error) {
        if (error instanceof ZodError) {
          const issue = error.issues[0]
          return failedExecution(context, skillId, {
            code: 'GUANLAN_PORTABLE_INPUT_INVALID',
            message: issue ? `${issue.path.join('.') || 'value'}: ${issue.message}` : 'invalid portable input',
          })
        }
        const failure = toSafeFailure(error)
        if (!failure) throw error
        return failedExecution(context, skillId, failure)
      }
      const requestedOperation = invocation?.skillId === 'guanlan/research-target-market'
        ? 'research-target-market'
        : invocation?.skillId === 'guanlan/design-buyer-search'
          ? 'design-buyer-search'
          : invocation?.skillId === 'guanlan/monitor-market-signals'
            ? 'monitor-market-signals'
            : undefined
      if (requestedOperation !== undefined && data.operation !== requestedOperation) {
        return failedExecution(context, skillId, {
          code: 'GUANLAN_PORTABLE_INPUT_INVALID',
          message: `operation does not match the requested Skill: ${requestedOperation}`,
        })
      }
      // Keep artifact payload validation on its existing, more specific safe
      // failure code; only the envelope/data parse above uses INPUT_INVALID.
      try {
        if (data.operation === 'research-target-market') return await prepareResearch(context, data, ports)
        if (data.operation === 'design-buyer-search') return await prepareDesign(context, data, ports)
        return await prepareMonitor(context, data, ports)
      } catch (error) {
        const failure = toSafeFailure(error)
        if (!failure) throw error
        return failedExecution(context, skillId, failure)
      }
    },
  }
}
