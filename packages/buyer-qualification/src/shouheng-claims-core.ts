import {
  shouhengApprovedClaimsArtifactBodySchema,
  shouhengClaimArtifactIdentitySchema,
  shouhengClaimPolicySchema,
  shouhengClaimValidationArtifactBodySchema,
  shouhengContentArtifactBodySchema,
  shouhengClaimsInputSchema,
  shouhengCanonicalHash,
  shouhengStableStringify,
  type ShouhengApprovedClaimsArtifactBody,
  type ShouhengClaimArtifactIdentity,
  type ShouhengClaimPolicy,
  type ShouhengClaimValidationArtifactBody,
  type ShouhengClaimsInput,
  type ShouhengContentArtifactBody,
} from '@aivoya/contracts'
import { agentEvidenceRefSchema, type AgentEvidenceRef } from '@aivoya/contracts'

export type ShouhengClaimsStatus = 'completed' | 'needs_review' | 'stopped'

export interface ShouhengClaimsCoreInput {
  tenantId: string
  asOf: string
  contentArtifact: ShouhengClaimArtifactIdentity
  content: ShouhengContentArtifactBody
  approvedClaimsArtifact: ShouhengClaimArtifactIdentity
  approvedClaims: ShouhengApprovedClaimsArtifactBody
  claimPolicy: ShouhengClaimPolicy
  evidenceRefs: readonly AgentEvidenceRef[]
}

export interface ShouhengClaimsEvaluation {
  status: ShouhengClaimsStatus
  artifact?: ShouhengClaimValidationArtifactBody
  evidenceIds: readonly string[]
  reasonCode?: string
  summary: string
}

export class ShouhengClaimsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ShouhengClaimsError'
  }
}

const canonicalUtcMs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u
const compareUtf16 = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0

function canonicalInstant(value: string, label: string): number {
  if (!canonicalUtcMs.test(value) || new Date(value).toISOString() !== value) {
    throw new ShouhengClaimsError(`${label} must use canonical UTC millisecond bytes`)
  }
  return Date.parse(value)
}

function assertIdentity(identity: ShouhengClaimArtifactIdentity, tenantId: string, label: string): void {
  const parsed = shouhengClaimArtifactIdentitySchema.safeParse(identity)
  if (!parsed.success) throw new ShouhengClaimsError(`${label} identity is invalid`)
  if (parsed.data.tenantId !== tenantId) throw new ShouhengClaimsError(`${label} tenant mismatch`)
}

function assertEvidenceClosure(
  refs: readonly AgentEvidenceRef[],
  tenantId: string,
  asOfMs: number,
): Map<string, AgentEvidenceRef> {
  const byId = new Map<string, AgentEvidenceRef>()
  for (const ref of refs) {
    const parsed = agentEvidenceRefSchema.safeParse(ref)
    if (!parsed.success) throw new ShouhengClaimsError('evidence reference is invalid')
    if (parsed.data.tenantId !== tenantId) throw new ShouhengClaimsError(`evidence ${parsed.data.id} crosses tenant scope`)
    const capturedAt = canonicalInstant(parsed.data.capturedAt, `evidence ${parsed.data.id}.capturedAt`)
    const observedAt = parsed.data.observedAt === undefined
      ? capturedAt
      : canonicalInstant(parsed.data.observedAt, `evidence ${parsed.data.id}.observedAt`)
    const expiresAt = parsed.data.expiresAt === undefined
      ? undefined
      : canonicalInstant(parsed.data.expiresAt, `evidence ${parsed.data.id}.expiresAt`)
    if (capturedAt > asOfMs || observedAt > asOfMs) throw new ShouhengClaimsError(`evidence ${parsed.data.id} is future evidence`)
    if (expiresAt !== undefined && expiresAt < observedAt) throw new ShouhengClaimsError(`evidence ${parsed.data.id} expiry precedes observation`)
    if (byId.has(parsed.data.id)) throw new ShouhengClaimsError(`duplicate evidence ${parsed.data.id}`)
    byId.set(parsed.data.id, parsed.data)
  }
  return byId
}

function sortedUnion(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16)
}

function evidenceIsExpired(ref: AgentEvidenceRef, asOfMs: number): boolean {
  return ref.expiresAt !== undefined && Date.parse(ref.expiresAt) <= asOfMs
}

function evaluateCore(input: ShouhengClaimsCoreInput): ShouhengClaimsEvaluation {
  const asOfMs = canonicalInstant(input.asOf, 'asOf')
  if (input.tenantId.trim().length === 0) throw new ShouhengClaimsError('tenantId is required')
  assertIdentity(input.contentArtifact, input.tenantId, 'content artifact')
  assertIdentity(input.approvedClaimsArtifact, input.tenantId, 'approved claims artifact')
  const content = shouhengContentArtifactBodySchema.parse(input.content)
  const approved = shouhengApprovedClaimsArtifactBodySchema.parse(input.approvedClaims)
  const policy = shouhengClaimPolicySchema.parse(input.claimPolicy)
  if (input.contentArtifact.contentFingerprint !== shouhengCanonicalHash(content)) {
    throw new ShouhengClaimsError('content artifact content fingerprint does not match its canonical body')
  }
  if (input.approvedClaimsArtifact.contentFingerprint !== shouhengCanonicalHash(approved)) {
    throw new ShouhengClaimsError('approved claims content fingerprint does not match its canonical body')
  }
  const evidenceById = assertEvidenceClosure(input.evidenceRefs, input.tenantId, asOfMs)

  const declaredContentEvidence = new Set(content.evidenceIds)
  const contentClaimEvidence = sortedUnion(content.claims.flatMap((claim) => claim.evidenceIds))
  if (shouhengStableStringify(contentClaimEvidence) !== shouhengStableStringify([...declaredContentEvidence].sort(compareUtf16))) {
    throw new ShouhengClaimsError('content evidence closure is incomplete')
  }
  const approvedEvidence = sortedUnion(approved.claims.flatMap((claim) => claim.evidenceIds))
  if (shouhengStableStringify(approvedEvidence) !== shouhengStableStringify(approved.evidenceIds)) {
    throw new ShouhengClaimsError('approved claim evidence closure is incomplete')
  }
  const requiredEvidence = sortedUnion([...content.evidenceIds, ...approved.evidenceIds])
  const suppliedEvidence = [...evidenceById.keys()].sort(compareUtf16)
  if (shouhengStableStringify(requiredEvidence) !== shouhengStableStringify(suppliedEvidence)) {
    throw new ShouhengClaimsError('evidence closure contains missing or unused evidence')
  }

  const approvedById = new Map(approved.claims.map((claim) => [claim.id, claim]))
  const entries = content.claims.map((candidate) => {
    const material = candidate.material
    const evidenceIds = [...candidate.evidenceIds].sort(compareUtf16)
    const approvedClaim = candidate.approvedClaimId === undefined ? undefined : approvedById.get(candidate.approvedClaimId)
    let decision: 'PASS' | 'REVIEW' | 'STOP' = 'PASS'
    let reasonCode: string | undefined
    if (candidate.approvedClaimId === undefined || approvedClaim === undefined) {
      decision = material ? 'STOP' : 'REVIEW'
      reasonCode = 'unsupported_claim'
    } else if (!policy.allowedClaimIds.includes(approvedClaim.id) || approvedClaim.status !== 'APPROVED') {
      decision = material ? 'STOP' : 'REVIEW'
      reasonCode = approvedClaim.status === 'REVOKED' ? 'revoked_claim' : 'claim_outside_policy'
    } else if (approvedClaim.text !== candidate.text || (candidate.scope !== undefined && candidate.scope !== approvedClaim.scope)) {
      decision = material ? 'STOP' : 'REVIEW'
      reasonCode = 'claim_scope_mismatch'
    } else if (shouhengStableStringify(evidenceIds) !== shouhengStableStringify(approvedClaim.evidenceIds)) {
      decision = material ? 'STOP' : 'REVIEW'
      reasonCode = 'evidence_binding_mismatch'
    } else if (evidenceIds.some((id) => {
      const ref = evidenceById.get(id)
      return ref === undefined || evidenceIsExpired(ref, asOfMs)
    })) {
      decision = material ? 'STOP' : 'REVIEW'
      reasonCode = 'stale_evidence'
    }
    return {
      id: candidate.id,
      claim: candidate.text,
      material,
      decision,
      ...(candidate.approvedClaimId ? { approvedClaimId: candidate.approvedClaimId } : {}),
      evidenceIds,
      ...(reasonCode ? { reasonCode } : {}),
    }
  })
  if (entries.length > policy.maxClaims) throw new ShouhengClaimsError('claim count exceeds bounded policy')
  const evidenceIds = sortedUnion(entries.flatMap((entry) => entry.evidenceIds))
  const stop = entries.find((entry) => entry.decision === 'STOP')
  const review = entries.find((entry) => entry.decision === 'REVIEW')
  if (stop) {
    return {
      status: 'stopped',
      evidenceIds,
      reasonCode: stop.reasonCode ?? 'material_claim_not_supported',
      summary: 'Stopped because a material claim is unsupported, stale, contradicted, or outside approved scope.',
    }
  }
  if (review) {
    return {
      status: 'needs_review',
      evidenceIds,
      reasonCode: review.reasonCode ?? 'claim_requires_review',
      summary: 'Needs review because a noncritical claim is ambiguous or outside the bounded approved scope.',
    }
  }
  const withoutFingerprint = {
    schemaVersion: 'claim-validation/v1' as const,
    artifactType: 'claim_validation' as const,
    contentArtifactId: input.contentArtifact.artifactId,
    contentFingerprint: input.contentArtifact.contentFingerprint,
    policyVersion: policy.version,
    claims: entries,
    evidenceIds,
  }
  const artifact = shouhengClaimValidationArtifactBodySchema.parse({
    ...withoutFingerprint,
    validationFingerprint: shouhengCanonicalHash(withoutFingerprint),
  })
  return {
    status: 'completed',
    artifact,
    evidenceIds,
    summary: 'Every material claim is supported by current approved product evidence.',
  }
}

/** Pure deterministic claim evaluator. It reads only caller-supplied immutable values. */
export function validateShouhengClaims(input: ShouhengClaimsCoreInput): ShouhengClaimsEvaluation {
  try {
    return evaluateCore(input)
  } catch (error) {
    if (error instanceof ShouhengClaimsError) throw error
    throw new ShouhengClaimsError(error instanceof Error ? error.message : 'claim input is invalid')
  }
}

/** Runtime input guard used by the Portable module before read ports are touched. */
export function parseShouhengClaimsInput(input: unknown): ShouhengClaimsInput {
  return shouhengClaimsInputSchema.parse(input)
}
