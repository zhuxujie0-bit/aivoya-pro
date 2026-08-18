import { isDeepStrictEqual } from 'node:util'

import {
  agentEvidenceRefSchema,
  agentSkillResultSchema,
  computeAgentCanonicalFingerprint,
  sanitizeAgentErrorMessage,
  type AgentEvidenceRef,
  type AgentSkillId,
  type AgentSkillInput,
} from '@aivoya/contracts'
import {
  preparedAgentExecutionSchema,
  type PortableAgentModule,
  type PortableArtifactIdentity,
  type PortableExecutionContext,
  type PortableReadPorts,
  type PreparedAgentArtifact,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'

import {
  composeZhibiContent,
  type ComposeZhibiContentInput,
  type ZhibiArtifact,
  type ZhibiEvidenceRef,
  type ZhibiResult,
  type ZhibiSkillId,
} from './zhibi-content.js'
import type { TemplateApprovalTrust } from './zhibi-outreach-composition.js'

type ZhibiPortableInvocation = Readonly<{ agentId: 'zhibi'; skillId: AgentSkillId }>

export const ZHIBI_PORTABLE_MODULE_VERSION = 'zhibi-portable-module/1' as const
export const ZHIBI_PORTABLE_CONTRACT_VERSION = 'zhibi-portable/1' as const
export const ZHIBI_CONTENT_VERSION_DOMAIN_TYPE = 'content-version-draft' as const

export const ZHIBI_PORTABLE_SKILL_IDS = Object.freeze([
  'zhibi/draft-outreach-message',
  'zhibi/draft-inbox-reply',
  'zhibi/revise-content',
] as const)

type ZhibiOperation = 'draft-outreach-message' | 'draft-inbox-reply' | 'revise-content'
/**
 * A PortableArtifactIdentity is intentionally opaque at this boundary. The
 * owners of qualification, value, recipient, and conversation artifacts have
 * not frozen their payload schemas yet. Zhibi therefore binds their complete
 * identity and evidence wrapper without guessing the upstream payload shape.
 */
export interface ZhibiPortableInputData {
  readonly operation: ZhibiOperation
  readonly intent: ComposeZhibiContentInput['intent']
  readonly claimBundle: ComposeZhibiContentInput['claimBundle']
  readonly template: ComposeZhibiContentInput['template']
  readonly upstreamArtifacts: readonly PortableArtifactIdentity[]
  readonly qualificationDecision?: ComposeZhibiContentInput['qualificationDecision']
  readonly eligibility?: ComposeZhibiContentInput['eligibility']
  readonly channelOwnership?: ComposeZhibiContentInput['channelOwnership']
  readonly conversation?: ComposeZhibiContentInput['conversation']
  readonly trigger?: ComposeZhibiContentInput['trigger']
  readonly inbound?: ComposeZhibiContentInput['inbound']
  readonly trustedReplyIntent?: ComposeZhibiContentInput['trustedReplyIntent']
  readonly predecessor?: ZhibiArtifact
  readonly predecessorArtifact?: PortableArtifactIdentity
  readonly feedback?: ComposeZhibiContentInput['feedback']
  readonly reviewHistory?: ComposeZhibiContentInput['reviewHistory']
}

interface ParsedPortableInput {
  readonly core: ComposeZhibiContentInput
  readonly data: ZhibiPortableInputData
}

interface ZhibiPortableErrorShape {
  readonly code: string
  readonly message: string
}

class ZhibiPortableError extends Error implements ZhibiPortableErrorShape {
  readonly code: string

  constructor(code: string, message: string) {
    super(`${code}:${message}`)
    this.name = 'ZhibiPortableError'
    this.code = code
  }
}

const DETERMINISTIC_TELEMETRY = {
  durationMs: 0,
  toolCalls: 0,
  modelVersion: 'zhibi-deterministic-content-core/v1',
  promptVersion: 'none/1',
} as const

function isZhibiSkillId(value: unknown): value is ZhibiSkillId {
  return ZHIBI_PORTABLE_SKILL_IDS.includes(value as ZhibiSkillId)
}

function operationForSkill(skillId: ZhibiSkillId): ZhibiOperation {
  return skillId.slice('zhibi/'.length) as ZhibiOperation
}

function skillForOperation(value: unknown): ZhibiSkillId | undefined {
  if (value === 'zhibi/draft-outreach-message' || value === 'draft-outreach-message') return 'zhibi/draft-outreach-message'
  if (value === 'zhibi/draft-inbox-reply' || value === 'draft-inbox-reply') return 'zhibi/draft-inbox-reply'
  if (value === 'zhibi/revise-content' || value === 'revise-content') return 'zhibi/revise-content'
  return undefined
}

function asRecord(value: unknown, code: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ZhibiPortableError(code, 'object required')
  return value as Record<string, unknown>
}

function assertExactKeys(value: Record<string, unknown>, allowed: readonly string[], code: string): void {
  const allowedSet = new Set(allowed)
  if (Object.keys(value).some((key) => !allowedSet.has(key))) throw new ZhibiPortableError(code, 'unknown field')
}

function required<T>(value: T | undefined, code: string): T {
  if (value === undefined) throw new ZhibiPortableError(code, 'required field is missing')
  return value
}

function asString(value: unknown, code: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new ZhibiPortableError(code, 'string required')
  return value
}

function asHash(value: unknown, code: string): string {
  const result = asString(value, code)
  if (!/^[a-f0-9]{64}$/.test(result)) throw new ZhibiPortableError(code, 'sha256 fingerprint required')
  return result
}

function asIdentity(value: unknown): PortableArtifactIdentity {
  const record = asRecord(value, 'ZHIBI_PORTABLE_ARTIFACT_IDENTITY_INVALID')
  assertExactKeys(record, [
    'artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint',
    'contentFingerprint', 'tenantId', 'entityId',
  ], 'ZHIBI_PORTABLE_ARTIFACT_IDENTITY_INVALID')
  return {
    artifactId: asString(record.artifactId, 'ZHIBI_PORTABLE_ARTIFACT_IDENTITY_INVALID'),
    artifactType: asString(record.artifactType, 'ZHIBI_PORTABLE_ARTIFACT_IDENTITY_INVALID'),
    schemaVersion: asString(record.schemaVersion, 'ZHIBI_PORTABLE_ARTIFACT_IDENTITY_INVALID'),
    version: asString(record.version, 'ZHIBI_PORTABLE_ARTIFACT_IDENTITY_INVALID'),
    fingerprint: asHash(record.fingerprint, 'ZHIBI_PORTABLE_ARTIFACT_IDENTITY_INVALID'),
    contentFingerprint: asHash(record.contentFingerprint, 'ZHIBI_PORTABLE_ARTIFACT_IDENTITY_INVALID'),
    tenantId: asString(record.tenantId, 'ZHIBI_PORTABLE_ARTIFACT_IDENTITY_INVALID'),
    entityId: asString(record.entityId, 'ZHIBI_PORTABLE_ARTIFACT_IDENTITY_INVALID'),
  }
}

function asIdentityList(value: unknown): PortableArtifactIdentity[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_UPSTREAM_ARTIFACTS_INVALID', 'at least one upstream artifact is required')
  }
  const identities = value.map(asIdentity)
  const ids = identities.map(({ artifactId }) => artifactId)
  if (new Set(ids).size !== ids.length) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_UPSTREAM_ARTIFACTS_INVALID', 'duplicate upstream artifact identity')
  }
  return identities
}

function asEvidenceList(value: readonly AgentEvidenceRef[]): ZhibiEvidenceRef[] {
  try {
    const refs = value.map((ref) => agentEvidenceRefSchema.parse(ref) as ZhibiEvidenceRef)
    if (new Set(refs.map((ref) => ref.id)).size !== refs.length) {
      throw new ZhibiPortableError('ZHIBI_PORTABLE_EVIDENCE_REF_INVALID', 'duplicate evidence id')
    }
    return refs
  } catch (error) {
    if (error instanceof ZhibiPortableError) throw error
    throw new ZhibiPortableError('ZHIBI_PORTABLE_EVIDENCE_REF_INVALID', 'full evidence reference is invalid')
  }
}

function normalizedOperation(value: unknown, requestedSkill: ZhibiSkillId): ZhibiOperation {
  const skill = skillForOperation(value)
  const operation = skill ? operationForSkill(skill) : undefined
  if (!operation || operationForSkill(requestedSkill) !== operation) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_OPERATION_MISMATCH', 'operation is missing, unknown, or does not match the requested Skill')
  }
  return operation
}

function parsePortableInput(
  context: PortableExecutionContext,
  input: AgentSkillInput,
  requestedSkill: ZhibiSkillId,
): ParsedPortableInput {
  const raw = asRecord(input.data, 'ZHIBI_PORTABLE_INPUT_INVALID')
  const operation = normalizedOperation(raw.operation, requestedSkill)

  const commonKeys = ['operation', 'intent', 'claimBundle', 'template', 'upstreamArtifacts']
  const intent = required(raw.intent, 'ZHIBI_PORTABLE_INPUT_INVALID') as ComposeZhibiContentInput['intent']
  const claimBundle = required(raw.claimBundle, 'ZHIBI_PORTABLE_INPUT_INVALID') as ComposeZhibiContentInput['claimBundle']
  const template = required(raw.template, 'ZHIBI_PORTABLE_INPUT_INVALID') as ComposeZhibiContentInput['template']
  const upstreamArtifacts = asIdentityList(raw.upstreamArtifacts)
  const base: ZhibiPortableInputData = {
    operation,
    intent,
    claimBundle,
    template,
    upstreamArtifacts,
  }

  let data: ZhibiPortableInputData
  let core: ComposeZhibiContentInput
  if (requestedSkill === 'zhibi/draft-outreach-message') {
    assertExactKeys(raw, [...commonKeys, 'qualificationDecision', 'eligibility', 'channelOwnership'], 'ZHIBI_PORTABLE_INPUT_INVALID')
    data = { ...base, qualificationDecision: raw.qualificationDecision as ComposeZhibiContentInput['qualificationDecision'], eligibility: raw.eligibility as ComposeZhibiContentInput['eligibility'], channelOwnership: raw.channelOwnership as ComposeZhibiContentInput['channelOwnership'] }
    core = {
      skillId: requestedSkill,
      asOf: context.asOf,
      intent,
      claimBundle,
      template,
      evidence: asEvidenceList(input.evidenceRefs),
      ...(data.qualificationDecision === undefined ? {} : { qualificationDecision: data.qualificationDecision }),
      ...(data.eligibility === undefined ? {} : { eligibility: data.eligibility }),
      ...(data.channelOwnership === undefined ? {} : { channelOwnership: data.channelOwnership }),
    }
  } else if (requestedSkill === 'zhibi/draft-inbox-reply') {
    assertExactKeys(raw, [...commonKeys, 'conversation', 'trigger', 'inbound', 'trustedReplyIntent'], 'ZHIBI_PORTABLE_INPUT_INVALID')
    data = { ...base, conversation: raw.conversation as ComposeZhibiContentInput['conversation'], trigger: raw.trigger as ComposeZhibiContentInput['trigger'], inbound: raw.inbound as ComposeZhibiContentInput['inbound'], trustedReplyIntent: raw.trustedReplyIntent as ComposeZhibiContentInput['trustedReplyIntent'] }
    core = {
      skillId: requestedSkill,
      asOf: context.asOf,
      intent,
      claimBundle,
      template,
      evidence: asEvidenceList(input.evidenceRefs),
      ...(data.conversation === undefined ? {} : { conversation: data.conversation }),
      ...(data.trigger === undefined ? {} : { trigger: data.trigger }),
      ...(data.inbound === undefined ? {} : { inbound: data.inbound }),
      ...(data.trustedReplyIntent === undefined ? {} : { trustedReplyIntent: data.trustedReplyIntent }),
    }
  } else {
    assertExactKeys(raw, [...commonKeys, 'predecessor', 'predecessorArtifact', 'feedback', 'reviewHistory'], 'ZHIBI_PORTABLE_INPUT_INVALID')
    const predecessor = required(raw.predecessor, 'ZHIBI_PORTABLE_REVISION_INPUT_INVALID') as ZhibiArtifact
    const predecessorArtifact = asIdentity(required(raw.predecessorArtifact, 'ZHIBI_PORTABLE_REVISION_INPUT_INVALID'))
    data = { ...base, predecessor, predecessorArtifact, feedback: raw.feedback as ComposeZhibiContentInput['feedback'], reviewHistory: raw.reviewHistory as ComposeZhibiContentInput['reviewHistory'] }
    core = {
      skillId: requestedSkill,
      asOf: context.asOf,
      intent,
      claimBundle,
      template,
      evidence: asEvidenceList(input.evidenceRefs),
      predecessor,
      ...(data.feedback === undefined ? {} : { feedback: data.feedback }),
      ...(data.reviewHistory === undefined ? {} : { reviewHistory: data.reviewHistory }),
    }
  }
  return { core, data }
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sortedUnique(values: readonly string[], code: string): string[] {
  if (new Set(values).size !== values.length) throw new ZhibiPortableError(code, 'duplicate evidence id')
  const sorted = [...values].sort(compareCodeUnits)
  if (values.some((value, index) => value !== sorted[index])) {
    throw new ZhibiPortableError(code, 'evidence ids must be sorted')
  }
  return sorted
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function assertIdentity(expected: PortableArtifactIdentity, actual: PortableArtifactIdentity): void {
  if (!isDeepStrictEqual(expected, actual)) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_ARTIFACT_IDENTITY_MISMATCH', 'read port returned a different full artifact identity')
  }
}

function assertSourceBinding(
  context: PortableExecutionContext,
  source: ComposeZhibiContentInput['intent']['sourceArtifacts'][number],
  identity: PortableArtifactIdentity,
): void {
  if (identity.tenantId !== context.tenantId
    || identity.artifactId !== source.id
    || identity.version !== source.version
    || identity.fingerprint !== source.fingerprint) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_ARTIFACT_BINDING_MISMATCH', 'upstream artifact is not bound to the immutable content intent')
  }
}

function assertContentFingerprint(identity: PortableArtifactIdentity, canonicalJson: Record<string, unknown>): void {
  if (computeAgentCanonicalFingerprint(canonicalJson) !== identity.contentFingerprint) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_CONTENT_FINGERPRINT_MISMATCH', 'upstream artifact content fingerprint changed')
  }
}

function assertCanonicalObject(value: unknown, code: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ZhibiPortableError(code, 'resolved artifact canonical JSON must be an object')
  }
}

function assertWrapperEvidence(
  wrapperEvidenceIds: readonly string[],
  expectedEvidenceIds: readonly string[],
): string[] {
  const actual = sortedUnique(wrapperEvidenceIds, 'ZHIBI_PORTABLE_ARTIFACT_EVIDENCE_CLOSURE')
  const expected = [...expectedEvidenceIds].sort(compareCodeUnits)
  if (!sameIds(actual, expected)) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_ARTIFACT_EVIDENCE_CLOSURE', 'artifact wrapper evidence does not exactly close the source lineage')
  }
  return actual
}

async function assertDeclaredEvidence(
  context: PortableExecutionContext,
  refs: readonly AgentEvidenceRef[],
  ports: PortableReadPorts,
): Promise<void> {
  for (const ref of refs) {
    const stored = await ports.readEvidence(ref.id)
    if (!isDeepStrictEqual(stored, ref) || stored.tenantId !== context.tenantId) {
      throw new ZhibiPortableError('ZHIBI_PORTABLE_EVIDENCE_CONTENT_MISMATCH', 'read port evidence differs from the full declared EvidenceRef')
    }
  }
}

async function resolveUpstreamArtifacts(
  context: PortableExecutionContext,
  data: ZhibiPortableInputData,
  ports: PortableReadPorts,
  declaredEvidence: readonly AgentEvidenceRef[],
): Promise<void> {
  const sourceArtifacts = data.intent.sourceArtifacts
  if (data.upstreamArtifacts.length !== sourceArtifacts.length) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_UPSTREAM_ARTIFACTS_INVALID', 'every content-intent source artifact needs exactly one immutable identity')
  }
  const byId = new Map(data.upstreamArtifacts.map((identity) => [identity.artifactId, identity]))
  for (const source of [...sourceArtifacts].sort((left, right) => compareCodeUnits(left.id, right.id))) {
    const identity = byId.get(source.id)
    if (!identity) throw new ZhibiPortableError('ZHIBI_PORTABLE_ARTIFACT_BINDING_MISMATCH', 'source artifact identity is missing')
    assertSourceBinding(context, source, identity)
    const resolved = await ports.readArtifact(identity)
    assertIdentity(identity, resolved.identity)
    assertCanonicalObject(resolved.canonicalJson, 'ZHIBI_PORTABLE_ARTIFACT_CANONICAL_INVALID')
    assertContentFingerprint(identity, resolved.canonicalJson)
    const evidenceIds = assertWrapperEvidence(resolved.evidenceIds, source.evidenceIds)
    if (evidenceIds.some((id) => !declaredEvidence.some((ref) => ref.id === id))) {
      throw new ZhibiPortableError('ZHIBI_PORTABLE_ARTIFACT_EVIDENCE_CLOSURE', 'upstream artifact references undeclared evidence')
    }
  }
}

async function resolvePredecessorArtifact(
  context: PortableExecutionContext,
  data: ZhibiPortableInputData,
  ports: PortableReadPorts,
  declaredEvidence: readonly AgentEvidenceRef[],
): Promise<void> {
  if (!data.predecessor || !data.predecessorArtifact) throw new ZhibiPortableError('ZHIBI_PORTABLE_REVISION_INPUT_INVALID', 'revision predecessor identity is required')
  const identity = data.predecessorArtifact
  const predecessor = data.predecessor
  if (identity.artifactId !== predecessor.artifactId
    || identity.artifactType !== predecessor.artifactType
    || identity.schemaVersion !== predecessor.schemaVersion
    || identity.version !== predecessor.contentVersion
    || identity.fingerprint !== predecessor.nativeFingerprint
    || identity.tenantId !== context.tenantId
    || identity.entityId !== predecessor.logicalContentId) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_PREDECESSOR_BINDING_MISMATCH', 'predecessor identity does not match the requested revision')
  }
  const resolved = await ports.readArtifact(identity)
  assertIdentity(identity, resolved.identity)
  assertCanonicalObject(resolved.canonicalJson, 'ZHIBI_PORTABLE_PREDECESSOR_CANONICAL_INVALID')
  assertContentFingerprint(identity, resolved.canonicalJson)
  // Compared by value, not by prototype. The port hands back objects built with
  // Object.create(null) — that is deliberate, it is how the strict reader keeps a
  // `__proto__` key in a case file from becoming a prototype — while `predecessor`
  // arrives through Zod and is an ordinary object. isDeepStrictEqual weighs
  // prototypes, so those two never compare equal no matter what they contain, and
  // every revision would report its predecessor as altered. structuredClone gives
  // both sides the same prototype and changes nothing else about them.
  if (!isDeepStrictEqual(structuredClone(resolved.canonicalJson), structuredClone(predecessor))) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_PREDECESSOR_CONTENT_MISMATCH', 'predecessor canonical content changed')
  }
  const evidenceIds = assertWrapperEvidence(resolved.evidenceIds, predecessor.evidenceIds)
  if (evidenceIds.some((id) => !declaredEvidence.some((ref) => ref.id === id))) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_PREDECESSOR_EVIDENCE_CLOSURE', 'predecessor artifact references undeclared evidence')
  }
}

function failedExecution(
  context: PortableExecutionContext,
  skillId: ZhibiSkillId,
  failure: ZhibiPortableErrorShape,
): PreparedAgentExecution {
  const code = failure.code.slice(0, 64)
  const result = agentSkillResultSchema.parse({
    status: 'failed',
    skillId,
    data: { reasonCode: code, summary: 'Zhibi portable input or immutable lineage was rejected safely.' },
    evidenceRefs: [],
    telemetry: DETERMINISTIC_TELEMETRY,
    nextHandoffs: [],
    error: {
      code,
      message: sanitizeAgentErrorMessage(failure.message).slice(0, 2_000),
      retryable: false,
    },
  })
  return preparedAgentExecutionSchema.parse({
    tenantId: context.tenantId,
    result,
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [],
  })
}

function diagnosticResult(
  context: PortableExecutionContext,
  skillId: ZhibiSkillId,
  result: ZhibiResult,
  evidenceById: ReadonlyMap<string, AgentEvidenceRef>,
): PreparedAgentExecution {
  const evidenceRefs = result.evidenceIds.map((id) => {
    const ref = evidenceById.get(id)
    if (!ref) throw new ZhibiPortableError('ZHIBI_PORTABLE_EVIDENCE_CONTENT_MISMATCH', 'core returned undeclared evidence')
    return structuredClone(ref)
  })
  const reasonCode = result.diagnostic ?? 'CONTENT_INTEGRITY_FAILURE'
  const status = result.status
  const outputResult = agentSkillResultSchema.parse({
    status,
    skillId,
    data: status === 'needs_review'
      ? {
        tenantId: context.tenantId,
        asOf: context.asOf,
        reasonCode,
        summary: 'Zhibi content requires review before it can become a draft.',
        evidenceIds: result.evidenceIds,
      }
      : {
        reasonCode,
        summary: status === 'stopped'
          ? 'Zhibi content preparation was stopped without side effects.'
          : 'Zhibi content preparation failed closed without side effects.',
      },
    evidenceRefs,
    telemetry: DETERMINISTIC_TELEMETRY,
    nextHandoffs: [],
    ...(status === 'failed' ? {
      error: {
        code: reasonCode,
        message: 'Zhibi deterministic content core rejected the input safely.',
        retryable: false,
      },
    } : {}),
  })
  return preparedAgentExecutionSchema.parse(JSON.parse(JSON.stringify({
    tenantId: context.tenantId,
    result: outputResult,
    artifacts: [],
    domainMutations: [],
    evidenceProjections: evidenceRefs,
  })))
}

function assertArtifactOutput(artifact: ZhibiArtifact, context: PortableExecutionContext): void {
  if (artifact.tenantId !== context.tenantId || artifact.artifactId !== `content:${artifact.nativeFingerprint}`) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_OUTPUT_BINDING_MISMATCH', 'content artifact identity is invalid')
  }
  const { artifactId: _artifactId, nativeFingerprint: _nativeFingerprint, ...nativeBody } = artifact
  void _artifactId
  void _nativeFingerprint
  if (computeAgentCanonicalFingerprint(nativeBody) !== artifact.nativeFingerprint) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_OUTPUT_FINGERPRINT_MISMATCH', 'content artifact native fingerprint is invalid')
  }
  const contentFingerprint = computeAgentCanonicalFingerprint({
    channel: artifact.channel,
    language: artifact.language,
    subject: artifact.subject,
    body: artifact.body,
    renderBlocks: artifact.renderBlocks,
    usedClaims: artifact.usedClaims,
  })
  if (contentFingerprint !== artifact.contentFingerprint) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_OUTPUT_FINGERPRINT_MISMATCH', 'content artifact content fingerprint is invalid')
  }
  sortedUnique(artifact.evidenceIds, 'ZHIBI_PORTABLE_OUTPUT_EVIDENCE_CLOSURE')
}

function completedExecution(
  context: PortableExecutionContext,
  skillId: ZhibiSkillId,
  result: ZhibiResult,
  evidenceById: ReadonlyMap<string, AgentEvidenceRef>,
): PreparedAgentExecution {
  if (!result.artifact) throw new ZhibiPortableError('ZHIBI_PORTABLE_OUTPUT_BINDING_MISMATCH', 'completed core result has no artifact')
  // The pure revision core intentionally reuses immutable predecessor blocks
  // inside its receipt. Break those shared object references before the
  // Foundation safe-JSON validator walks the prepared graph.
  const artifact = JSON.parse(JSON.stringify(result.artifact)) as ZhibiArtifact
  assertArtifactOutput(artifact, context)
  const evidenceIds = sortedUnique(artifact.evidenceIds, 'ZHIBI_PORTABLE_OUTPUT_EVIDENCE_CLOSURE')
  if (!sameIds(evidenceIds, sortedUnique(result.evidenceIds, 'ZHIBI_PORTABLE_OUTPUT_EVIDENCE_CLOSURE'))) {
    throw new ZhibiPortableError('ZHIBI_PORTABLE_OUTPUT_EVIDENCE_CLOSURE', 'result and content artifact evidence differ')
  }
  const evidenceRefs = evidenceIds.map((id) => {
    const ref = evidenceById.get(id)
    if (!ref) throw new ZhibiPortableError('ZHIBI_PORTABLE_EVIDENCE_CONTENT_MISMATCH', 'content artifact references undeclared evidence')
    return structuredClone(ref)
  })
  const preparedArtifact: PreparedAgentArtifact = {
    artifactId: artifact.artifactId,
    entityId: artifact.logicalContentId,
    artifactType: artifact.artifactType,
    schemaVersion: artifact.schemaVersion,
    version: artifact.contentVersion,
    fingerprint: artifact.nativeFingerprint,
    canonicalJson: artifact as unknown as Record<string, unknown>,
    evidenceIds,
  }
  const resultWithArtifact = agentSkillResultSchema.parse({
    status: 'completed',
    skillId,
    data: artifact,
    evidenceRefs,
    telemetry: DETERMINISTIC_TELEMETRY,
    nextHandoffs: ['shouheng/validate-claims'],
  })
  const domainMutation = {
    domainType: ZHIBI_CONTENT_VERSION_DOMAIN_TYPE,
    identity: `${artifact.logicalContentId}:${artifact.contentVersion}`,
    schemaVersion: artifact.schemaVersion,
    version: artifact.contentVersion,
    fingerprint: artifact.nativeFingerprint,
    canonicalJson: artifact as unknown as Record<string, unknown>,
    evidenceIds,
  }
  return preparedAgentExecutionSchema.parse(JSON.parse(JSON.stringify({
    tenantId: context.tenantId,
    result: resultWithArtifact,
    artifacts: [preparedArtifact],
    domainMutations: [domainMutation],
    evidenceProjections: evidenceRefs,
  })))
}

function requestedSkill(
  input: AgentSkillInput,
  invocation?: ZhibiPortableInvocation,
): ZhibiSkillId {
  // A runtime invocation is the trusted Skill selector. Never infer a Skill
  // from untrusted operation data when an invocation was supplied, even when
  // that invocation is malformed. Use the module's stable safe identity so a
  // failed result remains representable by the prepared execution contract.
  if (invocation) return isZhibiSkillId(invocation.skillId) ? invocation.skillId : 'zhibi/draft-outreach-message'
  const record = input.data && typeof input.data === 'object' && !Array.isArray(input.data)
    ? input.data as Record<string, unknown>
    : undefined
  const inferred = skillForOperation(record?.operation)
  return inferred ?? 'zhibi/draft-outreach-message'
}

/**
 * Approval public keys are deployment configuration. They are injected at module construction
 * and never read from caller data; a module built without keys approves nothing.
 */
export interface ZhibiPortableModuleOptions {
  readonly approvalTrust: TemplateApprovalTrust
}

/**
 * Provider-neutral Zhibi Portable adapter. It only reads immutable artifacts
 * and full evidence refs, then delegates content decisions to the accepted
 * deterministic core. It never dispatches a handoff, calls a provider/LLM,
 * accesses a clock or environment, or writes persistence directly.
 */
export function createZhibiPortableModule(options: ZhibiPortableModuleOptions): PortableAgentModule {
  // Callers that predate the approval wiring may still invoke this with no argument; a missing
  // options object is an empty trust store, which approves nothing.
  const approvalTrust: TemplateApprovalTrust = options?.approvalTrust ?? { approvalPublicKeys: new Map<string, string>() }
  return {
    agentId: 'zhibi',
    moduleVersion: ZHIBI_PORTABLE_MODULE_VERSION,
    skillIds: ZHIBI_PORTABLE_SKILL_IDS,
    async prepare(context, input, ports, invocation?: ZhibiPortableInvocation): Promise<PreparedAgentExecution> {
      const skillId = requestedSkill(input, invocation)
      try {
        if (invocation && (invocation.agentId !== 'zhibi' || !isZhibiSkillId(invocation.skillId))) {
          return failedExecution(context, skillId, {
            code: 'ZHIBI_PORTABLE_INVOCATION_INVALID',
            message: 'requested portable invocation is not a Zhibi Skill',
          })
        }
        const parsed = parsePortableInput(context, input, skillId)
        const evidenceRefs = asEvidenceList(input.evidenceRefs)
        const evidenceById = new Map(evidenceRefs.map((ref) => [ref.id, ref]))
        await assertDeclaredEvidence(context, evidenceRefs, ports)
        await resolveUpstreamArtifacts(context, parsed.data, ports, evidenceRefs)
        if (skillId === 'zhibi/revise-content') await resolvePredecessorArtifact(context, parsed.data, ports, evidenceRefs)
        const coreResult = composeZhibiContent(parsed.core, approvalTrust)
        if (coreResult.status === 'completed') return completedExecution(context, skillId, coreResult, evidenceById)
        return diagnosticResult(context, skillId, coreResult, evidenceById)
      } catch (error) {
        if (error instanceof ZhibiPortableError) return failedExecution(context, skillId, error)
        throw error
      }
    },
  }
}
