import {
  agentEvidenceRefSchema,
  actionPreflightSchema,
  fromActionPreflightManifest,
  fromReviewSubjectManifest,
  fromTrustedActionPreflightReceiptManifest,
  reviewSubjectSchema,
  shouhengCanonicalHash,
  shouhengStableStringify,
  toActionPreflightManifest,
  toHumanReviewItemManifest,
  trustedActionPreflightReceiptSchema,
  type ActionPreflight,
  type AgentEvidenceRef,
  type AgentRunContext,
  type AgentSkillInput,
  type ControlFact,
  type ReviewSubject,
  type TrustedActionPreflightReceipt,
} from '@aivoya/contracts'
import {
  evaluateActionPreflight,
  openHumanReviewItem,
} from './shouheng-review-core.js'
import {
  validateShouhengClaims,
  parseShouhengClaimsInput,
  type ShouhengClaimsEvaluation,
} from './shouheng-claims-core.js'
import {
  type PortableAgentModule,
  type PortableArtifactIdentity,
  type PortableExecutionContext,
  type PortableReadPorts,
  type PreparedAgentArtifact,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'
import {
  shouhengClaimArtifactIdentitySchema,
  shouhengApprovedClaimsArtifactBodySchema,
  shouhengContentArtifactBodySchema,
  type ShouhengClaimArtifactIdentity,
} from '@aivoya/contracts'

const AGENT_ID = 'shouheng' as const
const MODULE_VERSION = 'shouheng-portable/v1' as const
const CLAIMS_SKILL = 'shouheng/validate-claims' as const
const PREFLIGHT_SKILL = 'shouheng/preflight-action' as const
const REVIEW_SKILL = 'shouheng/open-review-gate' as const
const SKILL_IDS = [CLAIMS_SKILL, PREFLIGHT_SKILL, REVIEW_SKILL] as const

type AnyRecord = Record<string, unknown>
const canonicalUtcMs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u
type ArtifactRole = 'content' | 'approvedClaims' | 'subject' | 'preflight' | 'trustedReceipt'

const ARTIFACT_ROLE_BINDINGS: Record<ArtifactRole, { artifactType: string; schemaVersion: string }> = {
  content: { artifactType: 'zhibi_content', schemaVersion: 'zhibi-content/v1' },
  approvedClaims: { artifactType: 'approved_product_claims', schemaVersion: 'approved-product-claims/v1' },
  subject: { artifactType: 'review_subject', schemaVersion: 'review-subject/v1' },
  preflight: { artifactType: 'action_preflight', schemaVersion: 'action-preflight/v1' },
  trustedReceipt: { artifactType: 'trusted_action_preflight', schemaVersion: 'trusted-action-preflight/v1' },
}

class ShouhengReadUnavailableError extends Error {
  readonly label: string

  constructor(label: string) {
    super(`${label} unavailable`)
    this.name = 'ShouhengReadUnavailableError'
    this.label = label
  }
}

function record(value: unknown, label: string): AnyRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`)
  return value as AnyRecord
}

function assertCanonicalTimestamp(value: string, label: string): void {
  if (!canonicalUtcMs.test(value) || new Date(value).toISOString() !== value) {
    throw new Error(`${label} must use canonical UTC millisecond bytes`)
  }
}

function assertCanonicalContext(context: PortableExecutionContext, input: AgentSkillInput): void {
  assertCanonicalTimestamp(context.asOf, 'context.asOf')
  if (input.context.tenantId !== context.tenantId || input.context.asOf !== context.asOf) {
    throw new Error('input context does not exactly match the outer execution context')
  }
}

function assertCanonicalEvidenceRefs(refs: readonly AgentEvidenceRef[], tenantId: string, label: string): void {
  let previousId: string | undefined
  for (const [index, ref] of refs.entries()) {
    const parsed = agentEvidenceRefSchema.parse(ref)
    if (parsed.tenantId !== tenantId) throw new Error(`${label}[${index}] crosses the outer tenant`)
    if (previousId !== undefined && previousId >= parsed.id) {
      throw new Error(`${label} must be unique and UTF-16 sorted`)
    }
    previousId = parsed.id
    assertCanonicalTimestamp(parsed.capturedAt, `${label}[${index}].capturedAt`)
    if (parsed.observedAt !== undefined) assertCanonicalTimestamp(parsed.observedAt, `${label}[${index}].observedAt`)
    if (parsed.expiresAt !== undefined) assertCanonicalTimestamp(parsed.expiresAt, `${label}[${index}].expiresAt`)
  }
}

function assertCanonicalEvidenceIds(ids: readonly string[], label: string): string[] {
  const normalized = [...ids]
  for (const id of normalized) {
    if (typeof id !== 'string' || id.trim().length === 0) throw new Error(`${label} must contain non-empty text ids`)
  }
  for (let index = 1; index < normalized.length; index += 1) {
    if (normalized[index - 1]! >= normalized[index]!) {
      throw new Error(`${label} must be unique and UTF-16 sorted`)
    }
  }
  return normalized
}

function canonicalBodyEvidenceIds(canonicalJson: AnyRecord, role: ArtifactRole, fallback: readonly string[]): string[] {
  if (role === 'subject') return [...fallback]
  const raw = role === 'content' || role === 'approvedClaims'
    ? canonicalJson.evidenceIds
    : canonicalJson.evidence_refs ?? canonicalJson.evidenceRefs
  if (!Array.isArray(raw)) throw new Error(`${role} artifact must declare an evidence closure`)
  const ids = role === 'trustedReceipt'
    ? raw.map((value) => {
      const entry = record(value, `${role} evidence reference`)
      if (typeof entry.id !== 'string') throw new Error(`${role} evidence reference id is invalid`)
      return entry.id
    })
    : raw.map((value) => {
      if (typeof value !== 'string') throw new Error(`${role} evidence id is invalid`)
      return value
    })
  return assertCanonicalEvidenceIds(ids, `${role} artifact evidence closure`)
}

function assertEvidenceUnion(
  artifacts: readonly { evidenceIds: readonly string[] }[],
  inputEvidenceIds: readonly string[],
): void {
  const union = [...new Set(artifacts.flatMap((artifact) => artifact.evidenceIds))].sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
  if (shouhengStableStringify(union) !== shouhengStableStringify(inputEvidenceIds)) {
    throw new Error('input evidence closure does not exactly match artifact wrapper evidence union')
  }
}

function exactIdentity(left: PortableArtifactIdentity, right: PortableArtifactIdentity): boolean {
  return left.artifactId === right.artifactId
    && left.artifactType === right.artifactType
    && left.schemaVersion === right.schemaVersion
    && left.version === right.version
    && left.fingerprint === right.fingerprint
    && left.contentFingerprint === right.contentFingerprint
    && left.tenantId === right.tenantId
    && left.entityId === right.entityId
}

async function readArtifact(
  ports: PortableReadPorts,
  identity: ShouhengClaimArtifactIdentity,
  label: string,
  expectation: {
    role: ArtifactRole
    tenantId: string
    expectedEvidenceIds: readonly string[]
  },
): Promise<{ identity: PortableArtifactIdentity; canonicalJson: AnyRecord; evidenceIds: readonly string[] }> {
  const expectedRole = ARTIFACT_ROLE_BINDINGS[expectation.role]
  if (identity.artifactType !== expectedRole.artifactType || identity.schemaVersion !== expectedRole.schemaVersion) {
    throw new Error(`${label} has an unauthorized artifact role or schema`)
  }
  if (identity.tenantId !== expectation.tenantId) throw new Error(`${label} crosses the outer tenant`)
  let resolved: Awaited<ReturnType<PortableReadPorts['readArtifact']>>
  try {
    resolved = await ports.readArtifact(identity)
  } catch {
    throw new ShouhengReadUnavailableError(label)
  }
  if (!exactIdentity(identity, resolved.identity)) throw new Error(`${label} identity changed after case validation`)
  const canonicalJson = record(resolved.canonicalJson, `${label} canonical body`)
  if (resolved.identity.contentFingerprint !== shouhengCanonicalHash(canonicalJson)) {
    throw new Error(`${label} content fingerprint does not match its canonical body`)
  }
  const evidenceIds = assertCanonicalEvidenceIds(resolved.evidenceIds, `${label} wrapper evidence closure`)
  const bodyEvidenceIds = canonicalBodyEvidenceIds(canonicalJson, expectation.role, expectation.expectedEvidenceIds)
  if (shouhengStableStringify(evidenceIds) !== shouhengStableStringify(bodyEvidenceIds)) {
    throw new Error(`${label} wrapper evidence closure does not match its canonical body`)
  }
  return { identity: resolved.identity, canonicalJson, evidenceIds }
}

async function readEvidenceClosure(
  ports: PortableReadPorts,
  tenantId: string,
  refs: readonly AgentEvidenceRef[],
): Promise<AgentEvidenceRef[]> {
  assertCanonicalEvidenceRefs(refs, tenantId, 'evidence_refs')
  const seen = new Set<string>()
  const resolved: AgentEvidenceRef[] = []
  for (const ref of refs) {
    if (seen.has(ref.id)) throw new Error(`duplicate evidence ${ref.id}`)
    seen.add(ref.id)
    const parsed = agentEvidenceRefSchema.parse(ref)
    const fromPort = agentEvidenceRefSchema.parse(await ports.readEvidence(ref.id))
    if (shouhengStableStringify(parsed) !== shouhengStableStringify(fromPort)) {
      throw new Error(`evidence ${ref.id} is not byte-identical to its read-port value`)
    }
    resolved.push(structuredClone(parsed))
  }
  return resolved
}

function parseSubject(value: unknown): ReviewSubject {
  const raw = record(value, 'review subject')
  if (raw.schemaVersion === 'review-subject/v1') return reviewSubjectSchema.parse(raw)
  return fromReviewSubjectManifest(raw)
}

function parsePreflight(value: unknown): ActionPreflight {
  const raw = record(value, 'preflight')
  if (raw.schemaVersion === 'action-preflight/v1') return actionPreflightSchema.parse(raw)
  return fromActionPreflightManifest(raw)
}

function parseReceipt(value: unknown): TrustedActionPreflightReceipt {
  const raw = record(value, 'trusted receipt')
  if (raw.schema_version === 'trusted-action-preflight/v1') return fromTrustedActionPreflightReceiptManifest(raw)
  return trustedActionPreflightReceiptSchema.parse(raw)
}

function parseSubjectArtifact(value: AnyRecord): ReviewSubject {
  return parseSubject(value.reviewSubject ?? value.review_subject ?? value)
}

function parsePreflightArtifact(value: AnyRecord): ActionPreflight {
  return parsePreflight(value.preflight ?? value)
}

function parseReceiptArtifact(value: AnyRecord): TrustedActionPreflightReceipt {
  return parseReceipt(value.receipt ?? value)
}

function asControlFacts(value: unknown): ControlFact[] {
  if (!Array.isArray(value)) throw new Error('preflight controls are required')
  return value as ControlFact[]
}

function assertInvocationData(skillId: typeof SKILL_IDS[number], input: AgentSkillInput): void {
  const data = record(input.data, `${skillId} input data`)
  if (skillId === CLAIMS_SKILL) {
    if (data.contentArtifact === undefined || data.approvedClaimsArtifact === undefined || data.claimPolicy === undefined) {
      throw new Error('validate-claims invocation does not match its input data')
    }
    return
  }
  if (skillId === PREFLIGHT_SKILL) {
    if ((data.reviewSubject ?? data.review_subject) === undefined || data.controls === undefined) {
      throw new Error('preflight-action invocation does not match its input data')
    }
    return
  }
  if ((data.reviewSubject ?? data.review_subject) === undefined
    || (data.preflight ?? data.submittedPreflight) === undefined
    || (data.trustedReceiptArtifact ?? data.trusted_receipt_artifact) === undefined) {
    throw new Error('open-review-gate invocation does not match its input data')
  }
}

function makePreparedArtifact(
  identity: {
    artifactId: string
    entityId: string
    artifactType: string
    schemaVersion: string
    version: string
  },
  canonicalJson: AnyRecord,
  evidenceIds: readonly string[],
  nativeFingerprint = shouhengCanonicalHash(canonicalJson),
): PreparedAgentArtifact {
  return {
    artifactId: identity.artifactId,
    entityId: identity.entityId,
    artifactType: identity.artifactType,
    schemaVersion: identity.schemaVersion,
    version: identity.version,
    fingerprint: nativeFingerprint,
    canonicalJson: structuredClone(canonicalJson),
    evidenceIds: [...new Set(evidenceIds)].sort(),
  }
}

function resultEnvelope(
  skillId: typeof SKILL_IDS[number],
  status: 'completed' | 'needs_review' | 'stopped' | 'failed',
  data: AnyRecord,
  evidenceRefs: readonly AgentEvidenceRef[],
  nextHandoffs: readonly string[],
  error?: { code: string; message: string; retryable: boolean },
): AnyRecord {
  return {
    status,
    skillId,
    data,
    evidenceRefs: evidenceRefs.map((ref) => structuredClone(ref)),
    telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'deterministic', promptVersion: 'none' },
    nextHandoffs: [...nextHandoffs],
    ...(error ? { error } : {}),
  }
}

function failedExecution(context: AgentRunContext, skillId: typeof SKILL_IDS[number]): PreparedAgentExecution {
  return {
    tenantId: context.tenantId,
    result: resultEnvelope(
      skillId,
      'failed',
      { reasonCode: 'invalid_input', summary: 'Shouheng input failed strict validation.' },
      [],
      [],
      { code: 'SHOUHENG_INPUT_INVALID', message: 'Shouheng input failed strict validation.', retryable: false },
    ) as never,
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [],
  }
}

function coreClaimsData(evaluation: ShouhengClaimsEvaluation): AnyRecord {
  if (evaluation.artifact === undefined) return { reasonCode: evaluation.reasonCode ?? 'claim_validation_blocked', summary: evaluation.summary }
  return {
    ...structuredClone(evaluation.artifact),
    artifactId: `claim-validation:${evaluation.artifact.validationFingerprint}`,
  }
}

function claimArtifactFromEvaluation(evaluation: ShouhengClaimsEvaluation, entityId: string): PreparedAgentArtifact[] {
  if (evaluation.artifact === undefined) return []
  const canonicalJson = coreClaimsData(evaluation)
  return [makePreparedArtifact({
    artifactId: `claim-validation:${evaluation.artifact.validationFingerprint}`,
    entityId,
    artifactType: 'claim_validation',
    schemaVersion: 'claim-validation/v1',
    version: '1',
  }, canonicalJson, evaluation.evidenceIds, evaluation.artifact.validationFingerprint)]
}

async function prepareClaims(context: PortableExecutionContext, input: AgentSkillInput, ports: PortableReadPorts): Promise<PreparedAgentExecution> {
  try {
    assertCanonicalContext(context, input)
    const parsed = parseShouhengClaimsInput(input)
    const evidenceRefs = await readEvidenceClosure(ports, context.tenantId, parsed.evidenceRefs)
    const inputEvidenceIds = evidenceRefs.map((ref) => ref.id)
    const contentIdentity = parsed.data.contentArtifact
    const approvedIdentity = parsed.data.approvedClaimsArtifact
    const contentArtifact = await readArtifact(ports, contentIdentity, 'content artifact', {
      role: 'content', tenantId: context.tenantId, expectedEvidenceIds: inputEvidenceIds,
    })
    const approvedArtifact = await readArtifact(ports, approvedIdentity, 'approved claims artifact', {
      role: 'approvedClaims', tenantId: context.tenantId, expectedEvidenceIds: inputEvidenceIds,
    })
    assertEvidenceUnion([contentArtifact, approvedArtifact], inputEvidenceIds)
    const content = shouhengContentArtifactBodySchema.parse(contentArtifact.canonicalJson)
    const approvedClaims = shouhengApprovedClaimsArtifactBodySchema.parse(approvedArtifact.canonicalJson)
    if (contentArtifact.identity.contentFingerprint !== shouhengCanonicalHash(content)) throw new Error('content artifact fingerprint does not match body')
    if (approvedArtifact.identity.contentFingerprint !== shouhengCanonicalHash(approvedClaims)) throw new Error('approved claims artifact fingerprint does not match body')
    const evaluation = validateShouhengClaims({
      tenantId: context.tenantId,
      asOf: context.asOf,
      contentArtifact: contentIdentity,
      content,
      approvedClaimsArtifact: approvedIdentity,
      approvedClaims,
      claimPolicy: parsed.data.claimPolicy,
      evidenceRefs,
    })
    const data = coreClaimsData(evaluation)
    const status = evaluation.status
    const result = resultEnvelope(
      CLAIMS_SKILL,
      status,
      data,
      evidenceRefs,
      status === 'completed' ? [PREFLIGHT_SKILL] : [],
    )
    const artifacts = claimArtifactFromEvaluation(evaluation, contentIdentity.entityId)
    return {
      tenantId: context.tenantId,
      result: result as never,
      artifacts,
      domainMutations: [],
      evidenceProjections: evidenceRefs.map((ref) => structuredClone(ref)),
    }
  } catch {
    return failedExecution(context, CLAIMS_SKILL)
  }
}

async function preparePreflight(context: PortableExecutionContext, input: AgentSkillInput, ports: PortableReadPorts): Promise<PreparedAgentExecution> {
  try {
    assertCanonicalContext(context, input)
    const data = record(input.data, 'preflight input data')
    const subject = parseSubject(data.reviewSubject ?? data.review_subject)
    const subjectIdentity = shouhengClaimArtifactIdentitySchema.parse(data.subjectArtifact ?? data.subject_artifact)
    const evidenceRefs = await readEvidenceClosure(ports, context.tenantId, input.evidenceRefs)
    const inputEvidenceIds = evidenceRefs.map((ref) => ref.id)
    const subjectArtifact = await readArtifact(ports, subjectIdentity, 'review subject artifact', {
      role: 'subject', tenantId: context.tenantId, expectedEvidenceIds: inputEvidenceIds,
    })
    assertEvidenceUnion([subjectArtifact], inputEvidenceIds)
    const storedSubject = parseSubjectArtifact(subjectArtifact.canonicalJson)
    if (shouhengStableStringify(storedSubject) !== shouhengStableStringify(subject)) throw new Error('review subject bytes changed')
    const controls = asControlFacts(data.controls)
    const evidence = evidenceRefs.map((ref) => ({
      id: ref.id,
      tenantId: ref.tenantId,
      observedAt: ref.observedAt ?? ref.capturedAt,
      ...(ref.expiresAt !== undefined ? { expiresAt: ref.expiresAt } : {}),
    }))
    const preflight = evaluateActionPreflight({
      tenantId: context.tenantId,
      asOf: context.asOf,
      subject,
      controls,
      evidence,
      ...(data.elevatedRisk !== undefined ? { elevatedRisk: data.elevatedRisk as never } : {}),
    })
    if (preflight.status === 'FAILED') {
      return failedExecution(context, PREFLIGHT_SKILL)
    }
    const status = preflight.status === 'PASSED' ? 'completed' : preflight.status === 'NEEDS_REVIEW' ? 'needs_review' : 'stopped'
    const resultData = toActionPreflightManifest(preflight) as AnyRecord
    const result = resultEnvelope(
      PREFLIGHT_SKILL,
      status,
      resultData,
      evidenceRefs,
      status === 'completed' ? [REVIEW_SKILL] : [],
    )
    const artifacts = status === 'completed'
      ? [makePreparedArtifact({
        artifactId: `preflight:${preflight.preflightFingerprint}`,
        entityId: subjectIdentity.entityId,
        artifactType: 'action_preflight',
        schemaVersion: 'action-preflight/v1',
        version: '1',
      }, resultData, preflight.evidenceRefs, preflight.preflightFingerprint)]
      : []
    return {
      tenantId: context.tenantId,
      result: result as never,
      artifacts,
      domainMutations: [],
      evidenceProjections: evidenceRefs.map((ref) => structuredClone(ref)),
    }
  } catch {
    return failedExecution(context, PREFLIGHT_SKILL)
  }
}

async function prepareReview(context: PortableExecutionContext, input: AgentSkillInput, ports: PortableReadPorts): Promise<PreparedAgentExecution> {
  try {
    assertCanonicalContext(context, input)
    const data = record(input.data, 'review input data')
    const evidenceRefs = await readEvidenceClosure(ports, context.tenantId, input.evidenceRefs)
    const inputEvidenceIds = evidenceRefs.map((ref) => ref.id)
    const subject = parseSubject(data.reviewSubject ?? data.review_subject)
    const subjectIdentity = shouhengClaimArtifactIdentitySchema.parse(data.subjectArtifact ?? data.subject_artifact)
    const subjectArtifact = await readArtifact(ports, subjectIdentity, 'review subject artifact', {
      role: 'subject', tenantId: context.tenantId, expectedEvidenceIds: inputEvidenceIds,
    })
    if (shouhengStableStringify(parseSubjectArtifact(subjectArtifact.canonicalJson)) !== shouhengStableStringify(subject)) throw new Error('review subject bytes changed')
    const submittedPreflight = parsePreflight(data.preflight ?? data.submittedPreflight)
    const preflightIdentity = shouhengClaimArtifactIdentitySchema.parse(data.preflightArtifact ?? data.preflight_artifact)
    const preflightArtifact = await readArtifact(ports, preflightIdentity, 'preflight artifact', {
      role: 'preflight', tenantId: context.tenantId, expectedEvidenceIds: inputEvidenceIds,
    })
    if (shouhengStableStringify(parsePreflightArtifact(preflightArtifact.canonicalJson)) !== shouhengStableStringify(submittedPreflight)) throw new Error('preflight bytes changed')
    const trustedIdentity = shouhengClaimArtifactIdentitySchema.parse(data.trustedReceiptArtifact ?? data.trusted_receipt_artifact)
    const trustedArtifact = await readArtifact(ports, trustedIdentity, 'trusted receipt artifact', {
      role: 'trustedReceipt', tenantId: context.tenantId, expectedEvidenceIds: inputEvidenceIds,
    })
    assertEvidenceUnion([subjectArtifact, preflightArtifact, trustedArtifact], inputEvidenceIds)
    if (subjectArtifact.identity.entityId !== preflightArtifact.identity.entityId
      || subjectArtifact.identity.entityId !== trustedArtifact.identity.entityId) {
      throw new Error('review subject, preflight and trusted receipt entities do not exactly match')
    }
    const trustedReceipt = parseReceiptArtifact(trustedArtifact.canonicalJson)
    const storedReceiptFingerprint = trustedArtifact.canonicalJson.receipt_fingerprint ?? trustedArtifact.canonicalJson.receiptFingerprint
    if (storedReceiptFingerprint !== trustedReceipt.receiptFingerprint) throw new Error('trusted receipt fingerprint changed')
    const receiptEvidenceIds = trustedReceipt.evidenceRefs.map((ref) => ref.id).sort()
    const suppliedIds = evidenceRefs.map((ref) => ref.id).sort()
    if (shouhengStableStringify(receiptEvidenceIds) !== shouhengStableStringify(suppliedIds)) throw new Error('trusted receipt evidence closure mismatch')
    const receiptEvidence = [...trustedReceipt.evidenceRefs].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
    const suppliedEvidence = [...evidenceRefs].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
    if (shouhengStableStringify(receiptEvidence) !== shouhengStableStringify(suppliedEvidence)) throw new Error('trusted receipt evidence objects are not byte-identical')
    const expectedReceiptId = typeof data.expectedTrustedReceiptId === 'string'
      ? data.expectedTrustedReceiptId
      : typeof data.expected_trusted_receipt_id === 'string' ? data.expected_trusted_receipt_id : ''
    const item = openHumanReviewItem({
      tenantId: context.tenantId,
      asOf: context.asOf,
      subject,
      preflight: submittedPreflight,
      ...(typeof data.riskSummary === 'string' ? { riskSummary: data.riskSummary } : {}),
    }, trustedReceipt, expectedReceiptId)
    const resultData = toHumanReviewItemManifest(item) as AnyRecord
    const result = resultEnvelope(REVIEW_SKILL, 'completed', resultData, evidenceRefs, [])
    const artifacts = [makePreparedArtifact({
      artifactId: item.id,
      entityId: subjectIdentity.entityId,
      artifactType: 'human_review_item',
      schemaVersion: 'human-review-item/v1',
      version: '1',
    }, resultData, item.evidenceRefs, item.reviewItemFingerprint)]
    return {
      tenantId: context.tenantId,
      result: result as never,
      artifacts,
      domainMutations: [],
      evidenceProjections: evidenceRefs.map((ref) => structuredClone(ref)),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (error instanceof ShouhengReadUnavailableError && error.label === 'trusted receipt artifact') {
      const diagnosticRefs = input.evidenceRefs.map((ref) => structuredClone(ref))
      return {
        tenantId: context.tenantId,
        result: resultEnvelope(REVIEW_SKILL, 'needs_review', { reasonCode: 'trusted_receipt_unavailable', summary: 'Needs review because an independently stored trusted preflight receipt was unavailable.' }, diagnosticRefs, [] ) as never,
        artifacts: [],
        domainMutations: [],
        evidenceProjections: diagnosticRefs.map((ref) => structuredClone(ref)),
      }
    }
    if (/passed preflight|required before opening|STOPPED|NEEDS_REVIEW/i.test(message)) {
      return {
        tenantId: context.tenantId,
        result: resultEnvelope(REVIEW_SKILL, 'stopped', { reasonCode: 'preflight_not_passed', summary: 'Review gate remained blocked because the preflight was not passed.' }, [], [] ) as never,
        artifacts: [],
        domainMutations: [],
        evidenceProjections: [],
      }
    }
    return failedExecution(context, REVIEW_SKILL)
  }
}

export function createShouhengPortableModule(): PortableAgentModule {
  return {
    agentId: AGENT_ID,
    moduleVersion: MODULE_VERSION,
    skillIds: [...SKILL_IDS],
    async prepare(context, input, ports, invocation): Promise<PreparedAgentExecution> {
      const skillId = invocation?.skillId
      if (invocation === undefined || invocation.agentId !== AGENT_ID || context.agentId !== AGENT_ID || !SKILL_IDS.includes(skillId as typeof SKILL_IDS[number])) {
        const selectedSkill = skillId !== undefined && SKILL_IDS.includes(skillId as typeof SKILL_IDS[number])
          ? skillId as typeof SKILL_IDS[number]
          : CLAIMS_SKILL
        return failedExecution(context, selectedSkill)
      }
      if (input.context.agentId !== AGENT_ID) return failedExecution(context, skillId as typeof SKILL_IDS[number])
      try {
        assertInvocationData(skillId as typeof SKILL_IDS[number], input)
      } catch {
        return failedExecution(context, skillId as typeof SKILL_IDS[number])
      }
      if (skillId === CLAIMS_SKILL) return prepareClaims(context, input, ports)
      if (skillId === PREFLIGHT_SKILL) return preparePreflight(context, input, ports)
      return prepareReview(context, input, ports)
    },
  }
}
