import { createHash } from 'node:crypto'

import {
  templateFingerprint,
  validTemplateApproval,
  type OutreachTemplate,
  type TemplateApprovalTrust,
} from './zhibi-outreach-composition.js'

export type ZhibiSkillId = 'zhibi/draft-outreach-message' | 'zhibi/draft-inbox-reply' | 'zhibi/revise-content'
export type ZhibiTerminalStatus = 'completed' | 'needs_review' | 'stopped' | 'failed'
type Purpose = 'FIRST_TOUCH' | 'INBOX_REPLY' | 'REVISION'
type Channel = 'EMAIL' | 'LINKEDIN' | 'WHATSAPP'
type RenderBlockKind = 'SALUTATION' | 'CONTEXT' | 'CLAIM' | 'OFFER' | 'CTA' | 'SIGNATURE' | 'OPT_OUT' | 'DISCLAIMER' | 'APPROVED_QUOTE'

export interface ZhibiEvidenceRef {
  id: string; tenantId: string; referenceKind: 'knowledge_evidence' | 'canonical_external' | 'legacy_scoped' | 'interaction_event' | 'human_review'
  sourceType: 'trade' | 'public_business' | 'public_web' | 'contact_provider' | 'email_verifier' | 'tenant_document' | 'human' | 'interaction_event'
  sourceId: string; claim: string; capturedAt: string; observedAt?: string; expiresAt?: string; confidence: number; critical?: boolean
}
export interface ZhibiRenderBlock {
  blockId: string; kind: RenderBlockKind; text: string
  provenance: 'VERSIONED_TEMPLATE' | 'APPROVED_CLAIM' | 'APPROVED_HUMAN_COPY'
  claimIds: string[]; evidenceIds: string[]
}
export interface ZhibiSourceArtifact {
  id: string; version: string; fingerprint: string; role: string
  state: 'CURRENT' | 'UNKNOWN' | 'STALE' | 'CONTRADICTED'; evidenceIds: string[]
}
export interface ZhibiContentIntent {
  intentId: string; tenantId: string; version: 'zhibi-content-intent/v1'; fingerprint: string
  purpose: Purpose; channel: Channel; language: string; logicalContentId: string
  audience: { buyerId: string; companyId: string; contactId: string; recipientIdentityState: 'VERIFIED' | 'UNKNOWN' | 'STALE' | 'CONTRADICTED'; recipientAddressFingerprint: string; audienceHash: string }
  sourceArtifacts: ZhibiSourceArtifact[]; renderBlocks: ZhibiRenderBlock[]
  attachments: Array<{ id: string; hash: string }>; scheduleConstraintHash: string
  template: { id: string; version: string; fingerprint: string }; rendererVersion: string
  authorizationEvidenceIds: string[]; subject: string | null
  bindingEvidence: ZhibiBindingEvidence
}
export interface ZhibiBindingEvidence {
  audienceEvidenceIds: string[]; channelEvidenceIds: string[]; scheduleEvidenceIds: string[]
  templateEvidenceIds: string[]; attachmentEvidenceIds: string[]; predecessorEvidenceIds: string[]
}
export interface ZhibiApprovedClaim {
  id: string; text: string; kind: string; truthState: 'SUPPORTED' | 'UNKNOWN' | 'STALE' | 'CONTRADICTED'
  usageState: 'APPROVED' | 'NOT_APPROVED' | 'UNKNOWN'; sourceArtifactIds: string[]; evidenceIds: string[]; expiresAt?: string
}
export interface ZhibiApprovedClaimBundle {
  bundleId: string; tenantId: string; version: 'zhibi-approved-claim-bundle/v1'; fingerprint: string; claims: ZhibiApprovedClaim[]
  /**
   * The human approval that makes `usageState: 'APPROVED'` more than a caller-asserted string.
   * Its signed `contentFingerprint` binds the bundle's exact claim texts; the fingerprint itself
   * is computed over the content only, never over this record.
   */
  approval: OutreachTemplate['approval']
}
export interface ZhibiConversationBinding { artifactId: string; tenantId: string; version: string; fingerprint: string; evidenceIds: string[] }
export interface ZhibiMessageBinding { artifactId: string; tenantId: string; fingerprint: string; evidenceIds: string[] }
export interface ZhibiTrustedReplyIntent {
  state: 'CONFIRMED' | 'UNKNOWN' | 'CONFLICTED'; tenantId: string; classifierArtifactId: string; classifierArtifactFingerprint: string
  humanArtifactId?: string; humanArtifactFingerprint?: string; evidenceIds: string[]; fingerprint: string
}
export interface ZhibiFeedback {
  feedbackId: string; tenantId: string; authenticated: boolean; predecessorArtifactId: string; predecessorNativeFingerprint: string
  predecessorSubjectFingerprint: string
  source: 'HUMAN_REVIEW' | 'CLAIM_VALIDATION'; reasons: string[]; evidenceIds: string[]; conflicts: boolean; fingerprint: string
}
export interface ZhibiReviewHistory {
  tenantId: string; predecessorArtifactId: string
  reviews: Array<{ reviewId: string; contentNativeFingerprint: string; state: string; evidenceIds: string[] }>; fingerprint: string
}
export interface ComposeZhibiContentInput {
  skillId: ZhibiSkillId; asOf: string; intent: ZhibiContentIntent; claimBundle: ZhibiApprovedClaimBundle; evidence: ZhibiEvidenceRef[]
  /**
   * The full approved template the intent's template ref points at. The ref alone is caller
   * data; only this object carries the approval record and the approved wording that
   * VERSIONED_TEMPLATE blocks and the subject must come from.
   */
  template: OutreachTemplate
  qualificationDecision?: 'OUTREACH_READY' | 'PRIORITY' | 'OTHER'; eligibility?: 'ALLOWED' | 'BLOCKED' | 'UNKNOWN' | 'STALE'; channelOwnership?: 'VERIFIED' | 'UNKNOWN' | 'STALE' | 'CONTRADICTED'
  conversation?: ZhibiConversationBinding; trigger?: ZhibiMessageBinding
  inbound?: { body: string; trustBoundary: 'UNTRUSTED_INBOUND'; embeddedDirectiveState: string; riskSignals: string[] }
  trustedReplyIntent?: ZhibiTrustedReplyIntent
  predecessor?: ZhibiArtifact; feedback?: ZhibiFeedback; reviewHistory?: ZhibiReviewHistory
}
export interface ZhibiStructuralDiff {
  material: true; changedFields: string[]; oldContentFingerprint: string; newContentFingerprint: string
  changedBindingHashes: Array<{ field: string; oldHash: string; newHash: string }>; claimAdditions: string[]; claimRemovals: string[]; invalidatedReviewIds: string[]
}
export interface ZhibiArtifact {
  schemaVersion: 'outreach-draft/v1' | 'inbox-reply-draft/v1' | 'content-revision/v1'
  artifactId: string; artifactType: 'outreach_draft' | 'inbox_reply_draft' | 'content_revision'; tenantId: string; logicalContentId: string
  contentVersion: string; nativeFingerprint: string; contentFingerprint: string; asOf: string; channel: Channel; language: string
  subject: string | null; body: string; renderBlocks: ZhibiRenderBlock[]; usedClaims: ZhibiApprovedClaim[]; citationIds: string[]; evidenceIds: string[]
  intentRef: { intentId: string; version: ZhibiContentIntent['version']; fingerprint: string }
  claimBundleRef: { bundleId: string; version: ZhibiApprovedClaimBundle['version']; fingerprint: string }
  audience: ZhibiContentIntent['audience']; scheduleConstraintHash: string; attachments: Array<{ id: string; hash: string }>
  template: ZhibiContentIntent['template']; rendererVersion: string; sourceLineage: ZhibiSourceArtifact[]
  authorizationEvidenceIds: string[]
  bindingEvidence: ZhibiBindingEvidence
  predecessorRef: null | { artifactId: string; contentVersion: string; nativeFingerprint: string; contentFingerprint: string; subjectFingerprint: string; snapshotFingerprint: string; intentFingerprint: string; feedbackFingerprint: string; reviewHistoryFingerprint: string }
  inboxBinding: null | { conversation: ZhibiConversationBinding; trigger: ZhibiMessageBinding; trustedReplyIntent: ZhibiTrustedReplyIntent; inboundFingerprint: string; embeddedDirectiveState: string; ignored: true }
  reviewIntent: { target: 'shouheng/validate-claims'; state: 'PENDING_CLAIM_VALIDATION' }
  revisionBinding: null | { feedback: ZhibiFeedback; reviewHistoryFingerprint: string; reviewHistoryEvidenceIds: string[]; reviewHistoryReviewIds: string[]; invalidatedReviewIds: string[] }
  revisionReceipt: null | { predecessorArtifact: ZhibiArtifact; predecessorSnapshot: ZhibiRevisionSnapshot; reviewHistory: ZhibiReviewHistory }
  structuralDiff?: ZhibiStructuralDiff
}
export interface ZhibiRevisionSnapshot {
  channel: Channel; language: string; subject: string | null; body: string; renderBlocks: ZhibiRenderBlock[]; usedClaimIds: string[]
  audienceHash: string; scheduleConstraintHash: string; attachments: Array<{ id: string; hash: string }>; templateFingerprint: string
  rendererVersion: string; sourceLineageHash: string; authorizationEvidenceHash: string; claimBundleFingerprint: string
  intentFingerprint: string; feedbackFingerprint: string; reviewHistoryFingerprint: string
}
export interface ZhibiResult {
  status: ZhibiTerminalStatus; artifact?: ZhibiArtifact; evidenceIds: string[]; mutations: []
  handoffs: Array<{ target: 'shouheng/validate-claims'; state: 'PENDING_CLAIM_VALIDATION' }>; diagnostic?: string
  reviewDiagnostic?: { reasonCode: string; evidenceIds: string[] }
}

export function composeZhibiContent(input: ComposeZhibiContentInput, trust: TemplateApprovalTrust): ZhibiResult {
  try {
    assertCommon(input)
    const intent = canonicalIntent(input.intent)
    const bundle = canonicalClaimBundle(input.claimBundle)
    // The approved wording gate. Everything below composes from claims and template text, so the
    // approvals that bind those exact words are verified before anything else consumes them.
    const bindingStop = approvalBindingStop(input.template, intent, bundle, trust)
    if (bindingStop) return bindingStop
    const usedClaimIds = sortedUniqueDeclared(intent.renderBlocks.flatMap((block) => block.claimIds), 'DUPLICATE_USED_CLAIM_REFERENCE')
    const declaredEvidenceIds = evidenceClosure(input, intent, bundle, usedClaimIds)
    assertEvidenceClosure(declaredEvidenceIds, input.evidence, intent.tenantId, input.asOf)
    const gate = businessGate(input)
    if (gate) return terminal(gate.status, gate.code, relevantGateEvidence(input, gate.code))
    const claims = new Map(bundle.claims.map((claim) => [claim.id, claim]))
    const sourceIds = new Set(intent.sourceArtifacts.map(({ id }) => id))
    if (bundle.claims.filter(({ id }) => usedClaimIds.includes(id)).some((claim) => claim.sourceArtifactIds.some((id) => !sourceIds.has(id)))) return terminal('failed', 'CLAIM_SOURCE_LINEAGE_MISMATCH')
    const usedClaims: ZhibiApprovedClaim[] = []
    for (const claimId of usedClaimIds) {
      const claim = claims.get(claimId)
      if (!claim) return terminal('failed', 'UNRESOLVED_CLAIM')
      if (claim.truthState === 'UNKNOWN' || claim.usageState === 'UNKNOWN') return terminal('needs_review', 'CLAIM_APPROVAL_UNKNOWN', claim.evidenceIds)
      if (claim.usageState === 'NOT_APPROVED' || claim.truthState !== 'SUPPORTED' || expired(claim.expiresAt, input.asOf)) return terminal('stopped', 'CLAIM_NOT_CURRENT_OR_APPROVED')
      const matchingBlocks = intent.renderBlocks.filter((block) => block.claimIds.includes(claimId))
      if (matchingBlocks.some((block) => block.text !== claim.text)) return terminal('failed', 'CLAIM_TEXT_MISMATCH')
      usedClaims.push(claim)
    }
    const evidenceById = new Map(input.evidence.map((ref) => [ref.id, ref]))
    if (intent.renderBlocks.some((block) => block.provenance === 'APPROVED_HUMAN_COPY' && block.evidenceIds.some((id) => evidenceById.get(id)?.referenceKind !== 'human_review'))) return terminal('failed', 'HUMAN_COPY_EVIDENCE_REQUIRED')
    const body = intent.renderBlocks.map((block) => block.text).join('\n\n')
    const subject = intent.channel === 'EMAIL' ? intent.subject : null
    if (body.length > bodyLimit(intent.channel)) return terminal('failed', 'BODY_TOO_LARGE')
    if (intent.channel === 'EMAIL' && (!subject || subject.length > 160)) return terminal('failed', 'EMAIL_SUBJECT_INVALID')
    if (intent.channel !== 'EMAIL' && intent.subject !== null) return terminal('failed', 'NON_EMAIL_SUBJECT_PRESENT')
    const contentFingerprint = hash({ channel: intent.channel, language: intent.language, subject, body, renderBlocks: intent.renderBlocks, usedClaims })
    const predecessor = input.predecessor ?? null
    const inboxBinding = buildInboxBinding(input)
    const bindingFields = {
      audience: intent.audience, scheduleConstraintHash: intent.scheduleConstraintHash, attachments: intent.attachments,
      template: intent.template, rendererVersion: intent.rendererVersion, sourceLineage: intent.sourceArtifacts, authorizationEvidenceIds: intent.authorizationEvidenceIds,
      bindingEvidence: intent.bindingEvidence,
    }
    let structuralDiff: ZhibiStructuralDiff | undefined
    let revisionBinding: ZhibiArtifact['revisionBinding'] = null
    if (input.skillId === 'zhibi/revise-content') {
      if (!predecessor || !input.feedback || !input.reviewHistory) return terminal('failed', 'REVISION_CONTRACT_INCOMPLETE')
      assertPredecessor(predecessor, intent)
      assertFeedback(input.feedback, predecessor, intent.tenantId)
      assertReviewHistory(input.reviewHistory, predecessor, intent.tenantId)
      if (!input.feedback.authenticated) return terminal('stopped', 'FEEDBACK_UNAUTHENTICATED')
      if (input.feedback.conflicts) return terminal('needs_review', 'FEEDBACK_CONFLICT', input.feedback.evidenceIds)
      if (input.feedback.reasons.some(isProhibitedRevisionReason)) return terminal('stopped', 'REVISION_PROHIBITED')
      if (intent.audience.buyerId !== predecessor.audience.buyerId || intent.audience.companyId !== predecessor.audience.companyId || intent.audience.contactId !== predecessor.audience.contactId) return terminal('stopped', 'REVISION_AUDIENCE_EXPANSION')
      structuralDiff = makeStructuralDiff(predecessor, {
        contentFingerprint, channel: intent.channel, language: intent.language, subject, body, audienceHash: intent.audience.audienceHash,
        scheduleConstraintHash: intent.scheduleConstraintHash, attachments: intent.attachments, claimIds: usedClaimIds,
        templateFingerprint: intent.template.fingerprint, rendererVersion: intent.rendererVersion, sourceLineageHash: hash(intent.sourceArtifacts),
        authorizationEvidenceHash: hash(intent.authorizationEvidenceIds), claimBundleFingerprint: bundle.fingerprint,
        renderBlocks: intent.renderBlocks, intentFingerprint: intent.fingerprint, feedbackFingerprint: input.feedback.fingerprint,
        reviewHistoryFingerprint: input.reviewHistory.fingerprint,
      }, input.reviewHistory)
      if (!structuralDiff) return terminal('stopped', 'REVISION_NO_MATERIAL_CHANGE')
      revisionBinding = {
        feedback: canonicalFeedback(input.feedback), reviewHistoryFingerprint: input.reviewHistory.fingerprint,
        reviewHistoryEvidenceIds: [...new Set(input.reviewHistory.reviews.flatMap(({ evidenceIds }) => evidenceIds))].sort(compareCodeUnits),
        reviewHistoryReviewIds: input.reviewHistory.reviews.map(({ reviewId }) => reviewId).sort(compareCodeUnits),
        invalidatedReviewIds: structuralDiff.invalidatedReviewIds,
      }
    }
    const artifactType = artifactTypeFor(input.skillId)
    const schemaVersion = schemaVersionFor(input.skillId)
    const contentVersion = predecessor ? incrementVersion(predecessor.contentVersion) : 'content/1'
    const predecessorSnapshot = predecessor ? revisionSnapshot(predecessor) : null
    const predecessorRef = predecessor && predecessorSnapshot ? {
      artifactId: predecessor.artifactId, contentVersion: predecessor.contentVersion, nativeFingerprint: predecessor.nativeFingerprint, contentFingerprint: predecessor.contentFingerprint,
      subjectFingerprint: hash(predecessor.subject ?? ''),
      snapshotFingerprint: hash(predecessorSnapshot),
      intentFingerprint: predecessor.intentRef.fingerprint,
      feedbackFingerprint: predecessor.revisionBinding?.feedback.fingerprint ?? hash(null),
      reviewHistoryFingerprint: predecessor.revisionBinding?.reviewHistoryFingerprint ?? hash(null),
    } : null
    const nativeBody = {
      schemaVersion, artifactType, tenantId: intent.tenantId, logicalContentId: intent.logicalContentId, contentVersion, contentFingerprint,
      asOf: input.asOf, channel: intent.channel, language: intent.language, subject, body, renderBlocks: intent.renderBlocks, usedClaims,
      intentRef: { intentId: intent.intentId, version: intent.version, fingerprint: intent.fingerprint },
      claimBundleRef: { bundleId: bundle.bundleId, version: bundle.version, fingerprint: bundle.fingerprint },
      citationIds: [...new Set(intent.renderBlocks.flatMap((block) => block.evidenceIds))].sort(compareCodeUnits), evidenceIds: declaredEvidenceIds,
      ...bindingFields, predecessorRef, inboxBinding, revisionBinding,
      revisionReceipt: predecessor && predecessorSnapshot && input.reviewHistory ? { predecessorArtifact: predecessor, predecessorSnapshot, reviewHistory: canonicalReviewHistory(input.reviewHistory) } : null,
      reviewIntent: { target: 'shouheng/validate-claims' as const, state: 'PENDING_CLAIM_VALIDATION' as const },
      ...(structuralDiff ? { structuralDiff } : {}),
    }
    const nativeFingerprint = hash(nativeBody)
    const artifact: ZhibiArtifact = { ...nativeBody, artifactId: `content:${nativeFingerprint}`, nativeFingerprint }
    return { status: 'completed', artifact, evidenceIds: declaredEvidenceIds, mutations: [], handoffs: [{ target: 'shouheng/validate-claims', state: 'PENDING_CLAIM_VALIDATION' }] }
  } catch (error) {
    return terminal('failed', error instanceof Error ? error.message : 'CONTENT_INTEGRITY_FAILURE')
  }
}

function assertCommon(input: ComposeZhibiContentInput): void {
  const topLevelKeys: Record<ZhibiSkillId, string[]> = {
    'zhibi/draft-outreach-message': ['asOf', 'channelOwnership', 'claimBundle', 'eligibility', 'evidence', 'intent', 'qualificationDecision', 'skillId', 'template'],
    'zhibi/draft-inbox-reply': ['asOf', 'claimBundle', 'conversation', 'evidence', 'inbound', 'intent', 'skillId', 'template', 'trigger', 'trustedReplyIntent'],
    'zhibi/revise-content': ['asOf', 'claimBundle', 'evidence', 'feedback', 'intent', 'predecessor', 'reviewHistory', 'skillId', 'template'],
  }
  assertExactKeys(input, topLevelKeys[input.skillId] ?? [], 'UNKNOWN_INPUT_FIELD')
  if (!strictTimestamp(input.asOf)) throw new Error('INVALID_AS_OF')
  const expected: Record<ZhibiSkillId, Purpose> = { 'zhibi/draft-outreach-message': 'FIRST_TOUCH', 'zhibi/draft-inbox-reply': 'INBOX_REPLY', 'zhibi/revise-content': 'REVISION' }
  if (input.intent.purpose !== expected[input.skillId]) throw new Error('ZHIBI_PURPOSE_MISMATCH')
  assertIntent(input.intent)
  assertClaimBundle(input.claimBundle, input.intent.tenantId)
  assertApprovedTemplate(input.template)
  for (const ref of input.evidence) assertExactKeys(ref, ['capturedAt', 'claim', 'confidence', 'critical', 'expiresAt', 'id', 'observedAt', 'referenceKind', 'sourceId', 'sourceType', 'tenantId'], 'UNKNOWN_EVIDENCE_FIELD')
  if (input.skillId === 'zhibi/draft-inbox-reply') assertInboxKeys(input)
  if (input.skillId === 'zhibi/revise-content') {
    if (input.predecessor) assertArtifactKeys(input.predecessor)
    if (input.feedback) assertFeedbackKeys(input.feedback)
    if (input.reviewHistory) assertReviewHistoryKeys(input.reviewHistory)
  }
  assertUnique(input.evidence.map(({ id }) => id), 'DUPLICATE_EVIDENCE')
}

function assertIntent(intent: ZhibiContentIntent): void {
  assertExactKeys(intent, ['attachments', 'audience', 'authorizationEvidenceIds', 'bindingEvidence', 'channel', 'fingerprint', 'intentId', 'language', 'logicalContentId', 'purpose', 'renderBlocks', 'rendererVersion', 'scheduleConstraintHash', 'sourceArtifacts', 'subject', 'template', 'tenantId', 'version'], 'UNKNOWN_INTENT_FIELD')
  assertExactKeys(intent.audience, ['audienceHash', 'buyerId', 'companyId', 'contactId', 'recipientAddressFingerprint', 'recipientIdentityState'], 'UNKNOWN_AUDIENCE_FIELD')
  assertExactKeys(intent.bindingEvidence, ['attachmentEvidenceIds', 'audienceEvidenceIds', 'channelEvidenceIds', 'predecessorEvidenceIds', 'scheduleEvidenceIds', 'templateEvidenceIds'], 'UNKNOWN_BINDING_EVIDENCE_FIELD')
  assertExactKeys(intent.template, ['fingerprint', 'id', 'version'], 'UNKNOWN_TEMPLATE_FIELD')
  if (intent.version !== 'zhibi-content-intent/v1' || !intent.intentId || !intent.tenantId || !intent.logicalContentId || !language(intent.language) || !['FIRST_TOUCH', 'INBOX_REPLY', 'REVISION'].includes(intent.purpose) || !['EMAIL', 'LINKEDIN', 'WHATSAPP'].includes(intent.channel)) throw new Error('INVALID_CONTENT_INTENT')
  if (!intent.sourceArtifacts.length || !intent.renderBlocks.length || !intent.authorizationEvidenceIds.length || !intent.template.id || !intent.template.version || !intent.rendererVersion || (typeof intent.subject !== 'string' && intent.subject !== null)) throw new Error('INVALID_CONTENT_INTENT')
  if (!validHash(intent.fingerprint) || intent.fingerprint !== hash(intentFingerprintBody(intent))) throw new Error('CONTENT_INTENT_FINGERPRINT_MISMATCH')
  if (![intent.audience.recipientAddressFingerprint, intent.audience.audienceHash, intent.scheduleConstraintHash, intent.template.fingerprint].every(validHash)) throw new Error('INVALID_CONTENT_BINDING_HASH')
  if (!intent.audience.buyerId || !intent.audience.companyId || !intent.audience.contactId || !['VERIFIED', 'UNKNOWN', 'STALE', 'CONTRADICTED'].includes(intent.audience.recipientIdentityState)) throw new Error('INVALID_AUDIENCE_BINDING')
  const { audienceHash: _audienceHash, ...audienceBody } = intent.audience
  void _audienceHash
  if (intent.audience.audienceHash !== hash(audienceBody)) throw new Error('AUDIENCE_HASH_MISMATCH')
  assertUnique(intent.authorizationEvidenceIds, 'DUPLICATE_AUTHORIZATION_EVIDENCE')
  const bindingSets = Object.values(intent.bindingEvidence)
  if (bindingSets.slice(0, 5).some((values) => !values.length)) throw new Error('BINDING_EVIDENCE_INCOMPLETE')
  if (intent.purpose === 'REVISION' && !intent.bindingEvidence.predecessorEvidenceIds.length) throw new Error('PREDECESSOR_EVIDENCE_REQUIRED')
  for (const values of bindingSets) assertUnique(values, 'DUPLICATE_BINDING_EVIDENCE')
  assertUnique(intent.sourceArtifacts.map(({ id }) => id), 'DUPLICATE_SOURCE_ARTIFACT')
  assertUnique(intent.renderBlocks.map(({ blockId }) => blockId), 'DUPLICATE_RENDER_BLOCK')
  assertUnique(intent.attachments.map(({ id }) => id), 'DUPLICATE_ATTACHMENT')
  for (const source of intent.sourceArtifacts) {
    assertExactKeys(source, ['evidenceIds', 'fingerprint', 'id', 'role', 'state', 'version'], 'UNKNOWN_SOURCE_ARTIFACT_FIELD')
    if (!source.id || !source.version || !source.role || !validHash(source.fingerprint) || !['CURRENT', 'UNKNOWN', 'STALE', 'CONTRADICTED'].includes(source.state) || !source.evidenceIds.length) throw new Error('INVALID_SOURCE_ARTIFACT')
    assertUnique(source.evidenceIds, 'DUPLICATE_SOURCE_EVIDENCE')
  }
  for (const block of intent.renderBlocks) {
    assertExactKeys(block, ['blockId', 'claimIds', 'evidenceIds', 'kind', 'provenance', 'text'], 'UNKNOWN_RENDER_BLOCK_FIELD')
    if (!block.blockId || !block.text.trim() || !block.evidenceIds.length || !['SALUTATION', 'CONTEXT', 'CLAIM', 'OFFER', 'CTA', 'SIGNATURE', 'OPT_OUT', 'DISCLAIMER', 'APPROVED_QUOTE'].includes(block.kind) || !['VERSIONED_TEMPLATE', 'APPROVED_CLAIM', 'APPROVED_HUMAN_COPY'].includes(block.provenance)) throw new Error('INVALID_RENDER_BLOCK')
    assertUnique(block.claimIds, 'DUPLICATE_BLOCK_CLAIM')
    assertUnique(block.evidenceIds, 'DUPLICATE_BLOCK_EVIDENCE')
    if (block.kind === 'CLAIM' && (block.provenance !== 'APPROVED_CLAIM' || !block.claimIds.length)) throw new Error('INVALID_CLAIM_BLOCK')
  }
  for (const attachment of intent.attachments) assertExactKeys(attachment, ['hash', 'id'], 'UNKNOWN_ATTACHMENT_FIELD')
  if (intent.attachments.some((attachment) => !attachment.id || !validHash(attachment.hash))) throw new Error('INVALID_ATTACHMENT')
}

function assertClaimBundle(bundle: ZhibiApprovedClaimBundle, tenantId: string): void {
  assertExactKeys(bundle, ['approval', 'bundleId', 'claims', 'fingerprint', 'tenantId', 'version'], 'UNKNOWN_CLAIM_BUNDLE_FIELD')
  assertApprovalRecordKeys(bundle.approval, 'UNKNOWN_CLAIM_BUNDLE_FIELD')
  if (bundle.version !== 'zhibi-approved-claim-bundle/v1' || bundle.tenantId !== tenantId || !bundle.bundleId) throw new Error('CLAIM_BUNDLE_SCOPE_MISMATCH')
  if (!validHash(bundle.fingerprint) || bundle.fingerprint !== hash(claimBundleFingerprintBody(bundle))) throw new Error('CLAIM_BUNDLE_FINGERPRINT_MISMATCH')
  assertUnique(bundle.claims.map(({ id }) => id), 'DUPLICATE_CLAIM')
  for (const claim of bundle.claims) {
    assertExactKeys(claim, ['evidenceIds', 'expiresAt', 'id', 'kind', 'sourceArtifactIds', 'text', 'truthState', 'usageState'], 'UNKNOWN_CLAIM_FIELD')
    if (!claim.id || !claim.text || !claim.kind || !['SUPPORTED', 'UNKNOWN', 'STALE', 'CONTRADICTED'].includes(claim.truthState) || !['APPROVED', 'NOT_APPROVED', 'UNKNOWN'].includes(claim.usageState) || !claim.sourceArtifactIds.length || !claim.evidenceIds.length) throw new Error('INVALID_CLAIM')
    assertUnique(claim.sourceArtifactIds, 'DUPLICATE_CLAIM_SOURCE')
    assertUnique(claim.evidenceIds, 'DUPLICATE_CLAIM_EVIDENCE')
    if (claim.expiresAt !== undefined && !strictTimestamp(claim.expiresAt)) throw new Error('INVALID_CLAIM_EXPIRY')
  }
}

/** Structural shape of the one approval record both wording sources carry. Verification lives in the template module. */
function assertApprovalRecordKeys(approval: OutreachTemplate['approval'] | undefined, code: string): void {
  assertExactKeys(approval, ['approvedAt', 'approvedBy', 'authenticated', 'authenticationEvidenceId', 'contentFingerprint', 'reviewRecordId', 'reviewerType', 'signature'], code)
  assertExactKeys((approval as OutreachTemplate['approval'])?.signature, ['algorithm', 'keyId', 'value'], code)
}

function assertApprovedTemplate(template: OutreachTemplate): void {
  assertExactKeys(template, ['approval', 'callToAction', 'contextLead', 'fingerprint', 'greeting', 'id', 'subject', 'version'], 'UNKNOWN_TEMPLATE_FIELD')
  assertApprovalRecordKeys(template?.approval, 'UNKNOWN_TEMPLATE_FIELD')
  if (!template.id || !template.version
    || [template.subject, template.greeting, template.contextLead, template.callToAction].some((text) => typeof text !== 'string' || !text.trim())
    || !validHash(template.fingerprint)) throw new Error('INVALID_TEMPLATE')
}

/**
 * The approval wiring the registered path used to lack. The intent's template ref, the
 * VERSIONED_TEMPLATE blocks, the subject and every claim text are caller-supplied data; what
 * makes them approved wording is a human approval record whose Ed25519 signature binds their
 * exact content, verified here against deployment-configured keys — the same check the
 * template layer has always run. Anything caller-supplied that does not match the approved
 * content stops the draft instead of shipping.
 */
function approvalBindingStop(template: OutreachTemplate, intent: ZhibiContentIntent, bundle: ZhibiApprovedClaimBundle, trust: TemplateApprovalTrust): ZhibiResult | null {
  // A deployment with no configured approval keys approves nothing; fail closed like the template layer.
  const approvalTrust = trust ?? { approvalPublicKeys: new Map<string, string>() }
  const fingerprint = templateFingerprint(template)
  if (template.id !== intent.template.id || template.version !== intent.template.version
    || template.fingerprint !== fingerprint || intent.template.fingerprint !== fingerprint
    || !validTemplateApproval(template.approval, fingerprint, approvalTrust)) {
    return terminal('stopped', 'TEMPLATE_NOT_APPROVED')
  }
  const approvedParts = [template.subject, template.greeting, template.contextLead, template.callToAction].map(templateSlotPattern)
  if (intent.renderBlocks.some((block) => block.provenance === 'VERSIONED_TEMPLATE' && !approvedParts.some((pattern) => pattern.test(block.text)))) {
    return terminal('stopped', 'TEMPLATE_NOT_APPROVED')
  }
  if (intent.channel === 'EMAIL' && typeof intent.subject === 'string' && !approvedParts[0]!.test(intent.subject)) {
    return terminal('stopped', 'TEMPLATE_NOT_APPROVED')
  }
  if (!validTemplateApproval(bundle.approval, bundle.fingerprint, approvalTrust)) {
    return terminal('stopped', 'CLAIM_BUNDLE_NOT_APPROVED')
  }
  return null
}

/**
 * Whether a rendered text is a slot-filling of an approved template part. Placeholders fill
 * with a non-empty value (the composition layer refuses empty slots), everything else must
 * match the approved wording literally.
 */
function templateSlotPattern(templateText: string): RegExp {
  const literals = templateText.split(/\{\{\w+\}\}/).map(escapeRegExp)
  return new RegExp(`^${literals.join('[\\s\\S]+')}$`)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function businessGate(input: ComposeZhibiContentInput): { status: 'needs_review' | 'stopped'; code: string } | null {
  if (input.intent.sourceArtifacts.some(({ state }) => state === 'UNKNOWN' || state === 'STALE')) return { status: 'needs_review', code: 'SOURCE_NOT_CURRENT' }
  if (input.intent.sourceArtifacts.some(({ state }) => state === 'CONTRADICTED')) return { status: 'stopped', code: 'SOURCE_CONTRADICTED' }
  if (input.skillId === 'zhibi/draft-outreach-message') {
    if (input.eligibility === 'BLOCKED' || input.channelOwnership === 'CONTRADICTED') return { status: 'stopped', code: 'OUTREACH_BLOCKED' }
    if (!['OUTREACH_READY', 'PRIORITY'].includes(input.qualificationDecision ?? '')) return { status: 'needs_review', code: 'QUALIFICATION_NOT_READY' }
    if (input.eligibility !== 'ALLOWED' || input.channelOwnership !== 'VERIFIED' || input.intent.audience.recipientIdentityState !== 'VERIFIED') return { status: 'needs_review', code: 'RECIPIENT_OR_CHANNEL_UNVERIFIED' }
  }
  if (input.skillId === 'zhibi/draft-inbox-reply') {
    if (!input.conversation || !input.trigger || !input.inbound || !input.trustedReplyIntent) throw new Error('INBOX_BINDING_INCOMPLETE')
    assertInbox(input)
    if (input.trustedReplyIntent.state !== 'CONFIRMED') return { status: input.trustedReplyIntent.state === 'CONFLICTED' ? 'stopped' : 'needs_review', code: 'REPLY_INTENT_UNCONFIRMED' }
    if (input.inbound.riskSignals.length) return { status: 'stopped', code: 'INBOUND_RISK_SIGNAL' }
  }
  return null
}

function assertInbox(input: ComposeZhibiContentInput): void {
  const { conversation, trigger, inbound, trustedReplyIntent } = input
  if (!conversation || !trigger || !inbound || !trustedReplyIntent) throw new Error('INBOX_BINDING_INCOMPLETE')
  assertInboxKeys(input)
  if (conversation.tenantId !== input.intent.tenantId || trigger.tenantId !== input.intent.tenantId || trustedReplyIntent.tenantId !== input.intent.tenantId) throw new Error('INBOX_TENANT_MISMATCH')
  if (!conversation.artifactId || !conversation.version || !trigger.artifactId || !trustedReplyIntent.classifierArtifactId || !inbound.embeddedDirectiveState || !conversation.evidenceIds.length || !trigger.evidenceIds.length || !trustedReplyIntent.evidenceIds.length || !['CONFIRMED', 'UNKNOWN', 'CONFLICTED'].includes(trustedReplyIntent.state)) throw new Error('INBOX_LINEAGE_INVALID')
  if (![conversation.fingerprint, trigger.fingerprint, trustedReplyIntent.classifierArtifactFingerprint].every(validHash)) throw new Error('INBOX_FINGERPRINT_INVALID')
  if ((trustedReplyIntent.humanArtifactId === undefined) !== (trustedReplyIntent.humanArtifactFingerprint === undefined) || (trustedReplyIntent.humanArtifactFingerprint !== undefined && !validHash(trustedReplyIntent.humanArtifactFingerprint))) throw new Error('INBOX_HUMAN_LINEAGE_INVALID')
  if (trustedReplyIntent.fingerprint !== hash(replyIntentFingerprintBody(trustedReplyIntent))) throw new Error('REPLY_INTENT_FINGERPRINT_MISMATCH')
  if (inbound.trustBoundary !== 'UNTRUSTED_INBOUND' || inbound.body.length > 20_000) throw new Error('INBOUND_BOUNDARY_INVALID')
  assertUnique(conversation.evidenceIds, 'DUPLICATE_CONVERSATION_EVIDENCE')
  assertUnique(trigger.evidenceIds, 'DUPLICATE_TRIGGER_EVIDENCE')
  assertUnique(trustedReplyIntent.evidenceIds, 'DUPLICATE_REPLY_INTENT_EVIDENCE')
  assertUnique(inbound.riskSignals, 'DUPLICATE_INBOUND_RISK')
}

function assertInboxKeys(input: ComposeZhibiContentInput): void {
  const { conversation, trigger, inbound, trustedReplyIntent } = input
  if (conversation) assertExactKeys(conversation, ['artifactId', 'evidenceIds', 'fingerprint', 'tenantId', 'version'], 'UNKNOWN_CONVERSATION_FIELD')
  if (trigger) assertExactKeys(trigger, ['artifactId', 'evidenceIds', 'fingerprint', 'tenantId'], 'UNKNOWN_TRIGGER_FIELD')
  if (inbound) assertExactKeys(inbound, ['body', 'embeddedDirectiveState', 'riskSignals', 'trustBoundary'], 'UNKNOWN_INBOUND_FIELD')
  if (trustedReplyIntent) assertExactKeys(trustedReplyIntent, ['classifierArtifactFingerprint', 'classifierArtifactId', 'evidenceIds', 'fingerprint', 'humanArtifactFingerprint', 'humanArtifactId', 'state', 'tenantId'], 'UNKNOWN_REPLY_INTENT_FIELD')
}

function buildInboxBinding(input: ComposeZhibiContentInput): ZhibiArtifact['inboxBinding'] {
  if (input.skillId !== 'zhibi/draft-inbox-reply') return null
  if (!input.conversation || !input.trigger || !input.inbound || !input.trustedReplyIntent) throw new Error('INBOX_BINDING_INCOMPLETE')
  return { conversation: input.conversation, trigger: input.trigger, trustedReplyIntent: input.trustedReplyIntent, inboundFingerprint: hash(input.inbound.body), embeddedDirectiveState: input.inbound.embeddedDirectiveState, ignored: true }
}

function relevantGateEvidence(input: ComposeZhibiContentInput, code: string): string[] {
  const values = code === 'SOURCE_NOT_CURRENT'
    ? input.intent.sourceArtifacts.filter(({ state }) => state === 'UNKNOWN' || state === 'STALE').flatMap(({ evidenceIds }) => evidenceIds)
    : code === 'REPLY_INTENT_UNCONFIRMED'
      ? input.trustedReplyIntent?.evidenceIds ?? []
      : code === 'RECIPIENT_OR_CHANNEL_UNVERIFIED'
        ? [
            ...(input.eligibility !== 'ALLOWED' ? input.intent.bindingEvidence.audienceEvidenceIds : []),
            ...(input.channelOwnership !== 'VERIFIED' ? input.intent.bindingEvidence.channelEvidenceIds : []),
            ...(input.intent.audience.recipientIdentityState !== 'VERIFIED' ? input.intent.bindingEvidence.audienceEvidenceIds : []),
          ]
        : input.intent.bindingEvidence.audienceEvidenceIds
  return [...new Set(values)].sort(compareCodeUnits)
}

function evidenceClosure(input: ComposeZhibiContentInput, intent: ZhibiContentIntent, bundle: ZhibiApprovedClaimBundle, usedClaimIds: string[]): string[] {
  const usedClaimIdSet = new Set(usedClaimIds)
  const values = [
    ...intent.authorizationEvidenceIds, ...intent.sourceArtifacts.flatMap(({ evidenceIds }) => evidenceIds),
    ...intent.renderBlocks.flatMap(({ evidenceIds }) => evidenceIds), ...bundle.claims.filter(({ id }) => usedClaimIdSet.has(id)).flatMap(({ evidenceIds }) => evidenceIds),
    ...Object.values(intent.bindingEvidence).flat(),
    ...(input.conversation?.evidenceIds ?? []), ...(input.trigger?.evidenceIds ?? []), ...(input.trustedReplyIntent?.evidenceIds ?? []),
    ...(input.feedback?.evidenceIds ?? []), ...(input.reviewHistory?.reviews.flatMap(({ evidenceIds }) => evidenceIds) ?? []),
  ]
  return [...new Set(values)].sort(compareCodeUnits)
}

function assertEvidenceClosure(ids: string[], evidence: ZhibiEvidenceRef[], tenantId: string, asOf: string): void {
  const actualIds = [...evidence.map(({ id }) => id)].sort(compareCodeUnits)
  if (canonicalJson(actualIds) !== canonicalJson(ids)) throw new Error('EVIDENCE_CLOSURE_NOT_EXACT')
  const referenceKinds = new Set(['knowledge_evidence', 'canonical_external', 'legacy_scoped', 'interaction_event', 'human_review'])
  const sourceTypes = new Set(['trade', 'public_business', 'public_web', 'contact_provider', 'email_verifier', 'tenant_document', 'human', 'interaction_event'])
  for (const ref of evidence) {
    if (!ref.id || ref.tenantId !== tenantId || !referenceKinds.has(ref.referenceKind) || !sourceTypes.has(ref.sourceType) || !ref.sourceId || !ref.claim || !strictTimestamp(ref.capturedAt) || !Number.isFinite(ref.confidence) || ref.confidence < 0 || ref.confidence > 1) throw new Error('FOUNDATION_EVIDENCE_INVALID')
    if (ref.observedAt !== undefined && !strictTimestamp(ref.observedAt)) throw new Error('FOUNDATION_EVIDENCE_INVALID')
    if (ref.expiresAt !== undefined && !strictTimestamp(ref.expiresAt)) throw new Error('FOUNDATION_EVIDENCE_INVALID')
    if (expired(ref.expiresAt, asOf)) throw new Error('FOUNDATION_EVIDENCE_EXPIRED')
  }
}

function assertPredecessor(predecessor: ZhibiArtifact, intent: ZhibiContentIntent): void {
  assertArtifactKeys(predecessor)
  if (predecessor.tenantId !== intent.tenantId || predecessor.logicalContentId !== intent.logicalContentId) throw new Error('PREDECESSOR_SCOPE_MISMATCH')
  if (predecessor.contentFingerprint !== contentFingerprintOf(predecessor)) throw new Error('PREDECESSOR_CONTENT_FINGERPRINT_MISMATCH')
  const { artifactId: _artifactId, nativeFingerprint: _nativeFingerprint, ...body } = predecessor
  void _artifactId; void _nativeFingerprint
  const expectedNative = hash(body)
  if (predecessor.nativeFingerprint !== expectedNative || predecessor.artifactId !== `content:${expectedNative}`) throw new Error('PREDECESSOR_NATIVE_FINGERPRINT_MISMATCH')
}

function assertFeedback(feedback: ZhibiFeedback, predecessor: ZhibiArtifact, tenantId: string): void {
  assertFeedbackKeys(feedback)
  if (!feedback.feedbackId || !feedback.reasons.length || feedback.reasons.some((reason) => !reason || reason.length > 128) || !feedback.evidenceIds.length || !['HUMAN_REVIEW', 'CLAIM_VALIDATION'].includes(feedback.source) || !validHash(feedback.predecessorNativeFingerprint)) throw new Error('FEEDBACK_INVALID')
  if (feedback.tenantId !== tenantId || feedback.predecessorArtifactId !== predecessor.artifactId || feedback.predecessorNativeFingerprint !== predecessor.nativeFingerprint) throw new Error('FEEDBACK_PREDECESSOR_MISMATCH')
  if (!validHash(feedback.predecessorSubjectFingerprint) || feedback.predecessorSubjectFingerprint !== hash(predecessor.subject ?? '')) throw new Error('FEEDBACK_SUBJECT_MISMATCH')
  if (feedback.fingerprint !== hash(feedbackFingerprintBody(feedback))) throw new Error('FEEDBACK_FINGERPRINT_MISMATCH')
  assertUnique(feedback.reasons, 'DUPLICATE_FEEDBACK_REASON')
  assertUnique(feedback.evidenceIds, 'DUPLICATE_FEEDBACK_EVIDENCE')
}

function assertReviewHistory(history: ZhibiReviewHistory, predecessor: ZhibiArtifact, tenantId: string): void {
  assertReviewHistoryKeys(history)
  if (history.tenantId !== tenantId || history.predecessorArtifactId !== predecessor.artifactId) throw new Error('REVIEW_HISTORY_SCOPE_MISMATCH')
  if (history.fingerprint !== hash(reviewHistoryFingerprintBody(history))) throw new Error('REVIEW_HISTORY_FINGERPRINT_MISMATCH')
  assertUnique(history.reviews.map(({ reviewId }) => reviewId), 'DUPLICATE_REVIEW')
  for (const review of history.reviews) {
    if (!review.reviewId || !review.state || !review.evidenceIds.length || !validHash(review.contentNativeFingerprint)) throw new Error('REVIEW_HISTORY_INVALID')
    assertUnique(review.evidenceIds, 'DUPLICATE_REVIEW_EVIDENCE')
    if (review.contentNativeFingerprint !== predecessor.nativeFingerprint) throw new Error('REVIEW_HISTORY_PREDECESSOR_MISMATCH')
  }
}

function assertFeedbackKeys(feedback: ZhibiFeedback): void {
  assertExactKeys(feedback, ['authenticated', 'conflicts', 'evidenceIds', 'feedbackId', 'fingerprint', 'predecessorArtifactId', 'predecessorNativeFingerprint', 'predecessorSubjectFingerprint', 'reasons', 'source', 'tenantId'], 'UNKNOWN_FEEDBACK_FIELD')
}

function assertReviewHistoryKeys(history: ZhibiReviewHistory): void {
  assertExactKeys(history, ['fingerprint', 'predecessorArtifactId', 'reviews', 'tenantId'], 'UNKNOWN_REVIEW_HISTORY_FIELD')
  for (const review of history.reviews) assertExactKeys(review, ['contentNativeFingerprint', 'evidenceIds', 'reviewId', 'state'], 'UNKNOWN_REVIEW_FIELD')
}

function assertArtifactKeys(artifact: ZhibiArtifact): void {
  assertExactKeys(artifact, ['artifactId', 'artifactType', 'asOf', 'attachments', 'audience', 'authorizationEvidenceIds', 'bindingEvidence', 'body', 'channel', 'citationIds', 'claimBundleRef', 'contentFingerprint', 'contentVersion', 'evidenceIds', 'inboxBinding', 'intentRef', 'language', 'logicalContentId', 'nativeFingerprint', 'predecessorRef', 'renderBlocks', 'rendererVersion', 'reviewIntent', 'revisionBinding', 'revisionReceipt', 'schemaVersion', 'scheduleConstraintHash', 'sourceLineage', 'structuralDiff', 'subject', 'template', 'tenantId', 'usedClaims'], 'UNKNOWN_PREDECESSOR_FIELD')
  assertExactKeys(artifact.audience, ['audienceHash', 'buyerId', 'companyId', 'contactId', 'recipientAddressFingerprint', 'recipientIdentityState'], 'UNKNOWN_PREDECESSOR_AUDIENCE_FIELD')
  assertExactKeys(artifact.bindingEvidence, ['attachmentEvidenceIds', 'audienceEvidenceIds', 'channelEvidenceIds', 'predecessorEvidenceIds', 'scheduleEvidenceIds', 'templateEvidenceIds'], 'UNKNOWN_PREDECESSOR_BINDING_FIELD')
  assertExactKeys(artifact.template, ['fingerprint', 'id', 'version'], 'UNKNOWN_PREDECESSOR_TEMPLATE_FIELD')
  assertExactKeys(artifact.intentRef, ['fingerprint', 'intentId', 'version'], 'UNKNOWN_PREDECESSOR_INTENT_REF_FIELD')
  assertExactKeys(artifact.claimBundleRef, ['bundleId', 'fingerprint', 'version'], 'UNKNOWN_PREDECESSOR_BUNDLE_REF_FIELD')
  assertExactKeys(artifact.reviewIntent, ['state', 'target'], 'UNKNOWN_PREDECESSOR_REVIEW_INTENT_FIELD')
  for (const block of artifact.renderBlocks) assertExactKeys(block, ['blockId', 'claimIds', 'evidenceIds', 'kind', 'provenance', 'text'], 'UNKNOWN_PREDECESSOR_BLOCK_FIELD')
  for (const claim of artifact.usedClaims) assertExactKeys(claim, ['evidenceIds', 'expiresAt', 'id', 'kind', 'sourceArtifactIds', 'text', 'truthState', 'usageState'], 'UNKNOWN_PREDECESSOR_CLAIM_FIELD')
  for (const source of artifact.sourceLineage) assertExactKeys(source, ['evidenceIds', 'fingerprint', 'id', 'role', 'state', 'version'], 'UNKNOWN_PREDECESSOR_SOURCE_FIELD')
  for (const attachment of artifact.attachments) assertExactKeys(attachment, ['hash', 'id'], 'UNKNOWN_PREDECESSOR_ATTACHMENT_FIELD')
  if (artifact.predecessorRef) assertExactKeys(artifact.predecessorRef, ['artifactId', 'contentFingerprint', 'contentVersion', 'feedbackFingerprint', 'intentFingerprint', 'nativeFingerprint', 'reviewHistoryFingerprint', 'snapshotFingerprint', 'subjectFingerprint'], 'UNKNOWN_PREDECESSOR_REF_FIELD')
  if (artifact.inboxBinding) {
    assertExactKeys(artifact.inboxBinding, ['conversation', 'embeddedDirectiveState', 'ignored', 'inboundFingerprint', 'trigger', 'trustedReplyIntent'], 'UNKNOWN_PREDECESSOR_INBOX_FIELD')
    assertExactKeys(artifact.inboxBinding.conversation, ['artifactId', 'evidenceIds', 'fingerprint', 'tenantId', 'version'], 'UNKNOWN_PREDECESSOR_CONVERSATION_FIELD')
    assertExactKeys(artifact.inboxBinding.trigger, ['artifactId', 'evidenceIds', 'fingerprint', 'tenantId'], 'UNKNOWN_PREDECESSOR_TRIGGER_FIELD')
    assertExactKeys(artifact.inboxBinding.trustedReplyIntent, ['classifierArtifactFingerprint', 'classifierArtifactId', 'evidenceIds', 'fingerprint', 'humanArtifactFingerprint', 'humanArtifactId', 'state', 'tenantId'], 'UNKNOWN_PREDECESSOR_REPLY_INTENT_FIELD')
  }
  if (artifact.revisionBinding) {
    assertExactKeys(artifact.revisionBinding, ['feedback', 'invalidatedReviewIds', 'reviewHistoryEvidenceIds', 'reviewHistoryFingerprint', 'reviewHistoryReviewIds'], 'UNKNOWN_PREDECESSOR_REVISION_BINDING_FIELD')
    assertFeedbackKeys(artifact.revisionBinding.feedback)
  }
  if (artifact.revisionReceipt) {
    assertExactKeys(artifact.revisionReceipt, ['predecessorArtifact', 'predecessorSnapshot', 'reviewHistory'], 'UNKNOWN_PREDECESSOR_RECEIPT_FIELD')
    assertArtifactKeys(artifact.revisionReceipt.predecessorArtifact)
    assertExactKeys(artifact.revisionReceipt.predecessorSnapshot, ['attachments', 'audienceHash', 'authorizationEvidenceHash', 'body', 'channel', 'claimBundleFingerprint', 'feedbackFingerprint', 'intentFingerprint', 'language', 'renderBlocks', 'rendererVersion', 'reviewHistoryFingerprint', 'scheduleConstraintHash', 'sourceLineageHash', 'subject', 'templateFingerprint', 'usedClaimIds'], 'UNKNOWN_PREDECESSOR_SNAPSHOT_FIELD')
    for (const block of artifact.revisionReceipt.predecessorSnapshot.renderBlocks) assertExactKeys(block, ['blockId', 'claimIds', 'evidenceIds', 'kind', 'provenance', 'text'], 'UNKNOWN_PREDECESSOR_SNAPSHOT_BLOCK_FIELD')
    for (const attachment of artifact.revisionReceipt.predecessorSnapshot.attachments) assertExactKeys(attachment, ['hash', 'id'], 'UNKNOWN_PREDECESSOR_SNAPSHOT_ATTACHMENT_FIELD')
    assertReviewHistoryKeys(artifact.revisionReceipt.reviewHistory)
  }
  if (artifact.structuralDiff) {
    assertExactKeys(artifact.structuralDiff, ['changedBindingHashes', 'changedFields', 'claimAdditions', 'claimRemovals', 'invalidatedReviewIds', 'material', 'newContentFingerprint', 'oldContentFingerprint'], 'UNKNOWN_PREDECESSOR_DIFF_FIELD')
    for (const change of artifact.structuralDiff.changedBindingHashes) assertExactKeys(change, ['field', 'newHash', 'oldHash'], 'UNKNOWN_PREDECESSOR_DIFF_CHANGE_FIELD')
  }
}

function makeStructuralDiff(predecessor: ZhibiArtifact, next: { contentFingerprint: string; channel: Channel; language: string; subject: string | null; body: string; audienceHash: string; scheduleConstraintHash: string; attachments: Array<{ id: string; hash: string }>; claimIds: string[]; templateFingerprint: string; rendererVersion: string; sourceLineageHash: string; authorizationEvidenceHash: string; claimBundleFingerprint: string; renderBlocks: ZhibiRenderBlock[]; intentFingerprint: string; feedbackFingerprint: string; reviewHistoryFingerprint: string }, history: ZhibiReviewHistory): ZhibiStructuralDiff | undefined {
  const predecessorSourceLineageHash = hash(predecessor.sourceLineage)
  const predecessorAuthorizationEvidenceHash = hash(predecessor.authorizationEvidenceIds)
  const materialComparisons: Array<[string, unknown, unknown]> = [
    ['channel', predecessor.channel, next.channel], ['language', predecessor.language, next.language], ['subject', predecessor.subject, next.subject], ['body', predecessor.body, next.body],
    ['render_blocks', predecessor.renderBlocks, next.renderBlocks],
    ['audience_hash', predecessor.audience.audienceHash, next.audienceHash], ['schedule_constraint_hash', predecessor.scheduleConstraintHash, next.scheduleConstraintHash], ['attachment_hashes', predecessor.attachments, next.attachments],
    ['template_fingerprint', predecessor.template.fingerprint, next.templateFingerprint], ['renderer_version', predecessor.rendererVersion, next.rendererVersion],
    ['source_lineage_hash', predecessorSourceLineageHash, next.sourceLineageHash], ['authorization_evidence_hash', predecessorAuthorizationEvidenceHash, next.authorizationEvidenceHash],
    ['claim_bundle_fingerprint', predecessor.claimBundleRef.fingerprint, next.claimBundleFingerprint],
  ]
  const materialChangedFields = materialComparisons.filter(([, oldValue, newValue]) => canonicalJson(oldValue) !== canonicalJson(newValue)).map(([field]) => field)
  const previousClaims = predecessor.usedClaims.map(({ id }) => id)
  const claimAdditions = next.claimIds.filter((id) => !previousClaims.includes(id)).sort(compareCodeUnits)
  const claimRemovals = previousClaims.filter((id) => !next.claimIds.includes(id)).sort(compareCodeUnits)
  if (!materialChangedFields.length && !claimAdditions.length && !claimRemovals.length) return undefined
  const predecessorFeedbackFingerprint = predecessor.revisionBinding?.feedback.fingerprint ?? hash(null)
  const predecessorReviewHistoryFingerprint = predecessor.revisionBinding?.reviewHistoryFingerprint ?? hash(null)
  const identityComparisons: Array<[string, string, string]> = [
    ['intent_fingerprint', predecessor.intentRef.fingerprint, next.intentFingerprint],
    ['feedback_fingerprint', predecessorFeedbackFingerprint, next.feedbackFingerprint],
    ['review_history_fingerprint', predecessorReviewHistoryFingerprint, next.reviewHistoryFingerprint],
  ]
  const changedFields = [...materialChangedFields, ...identityComparisons.filter(([, oldValue, newValue]) => oldValue !== newValue).map(([field]) => field)].sort(compareCodeUnits)
  const bindingValues: Record<string, [string, string]> = {
    audience_hash: [predecessor.audience.audienceHash, next.audienceHash],
    schedule_constraint_hash: [predecessor.scheduleConstraintHash, next.scheduleConstraintHash],
    attachment_hashes: [hash(predecessor.attachments), hash(next.attachments)],
    template_fingerprint: [predecessor.template.fingerprint, next.templateFingerprint],
    renderer_version: [hash(predecessor.rendererVersion), hash(next.rendererVersion)],
    source_lineage_hash: [predecessorSourceLineageHash, next.sourceLineageHash],
    authorization_evidence_hash: [predecessorAuthorizationEvidenceHash, next.authorizationEvidenceHash],
    claim_bundle_fingerprint: [predecessor.claimBundleRef.fingerprint, next.claimBundleFingerprint],
    intent_fingerprint: [predecessor.intentRef.fingerprint, next.intentFingerprint],
    feedback_fingerprint: [predecessorFeedbackFingerprint, next.feedbackFingerprint],
    review_history_fingerprint: [predecessorReviewHistoryFingerprint, next.reviewHistoryFingerprint],
  }
  const changedBindingHashes = changedFields.filter((field) => field in bindingValues).map((field) => ({ field, oldHash: bindingValues[field]![0], newHash: bindingValues[field]![1] }))
  return { material: true, changedFields, oldContentFingerprint: predecessor.contentFingerprint, newContentFingerprint: next.contentFingerprint, changedBindingHashes, claimAdditions, claimRemovals, invalidatedReviewIds: history.reviews.map(({ reviewId }) => reviewId).sort(compareCodeUnits) }
}

function canonicalIntent(intent: ZhibiContentIntent): ZhibiContentIntent {
  return { ...intent, sourceArtifacts: [...intent.sourceArtifacts].map((source) => ({ ...source, evidenceIds: [...source.evidenceIds].sort(compareCodeUnits) })).sort((a, b) => compareCodeUnits(a.id, b.id)), renderBlocks: intent.renderBlocks.map((block) => ({ ...block, claimIds: [...block.claimIds].sort(compareCodeUnits), evidenceIds: [...block.evidenceIds].sort(compareCodeUnits) })), attachments: [...intent.attachments].sort((a, b) => compareCodeUnits(a.id, b.id)), authorizationEvidenceIds: [...intent.authorizationEvidenceIds].sort(compareCodeUnits), bindingEvidence: canonicalBindingEvidence(intent.bindingEvidence) }
}
function canonicalClaimBundle(bundle: ZhibiApprovedClaimBundle): ZhibiApprovedClaimBundle { return { ...bundle, claims: [...bundle.claims].map((claim) => ({ ...claim, sourceArtifactIds: [...claim.sourceArtifactIds].sort(compareCodeUnits), evidenceIds: [...claim.evidenceIds].sort(compareCodeUnits) })).sort((a, b) => compareCodeUnits(a.id, b.id)) } }
function intentFingerprintBody(intent: ZhibiContentIntent): Omit<ZhibiContentIntent, 'fingerprint'> { const { fingerprint: _fingerprint, ...body } = canonicalIntent(intent); void _fingerprint; return body }
function claimBundleFingerprintBody(bundle: ZhibiApprovedClaimBundle): Omit<ZhibiApprovedClaimBundle, 'fingerprint' | 'approval'> { const { fingerprint: _fingerprint, approval: _approval, ...body } = canonicalClaimBundle(bundle); void _fingerprint; void _approval; return body }
function replyIntentFingerprintBody(value: ZhibiTrustedReplyIntent): Omit<ZhibiTrustedReplyIntent, 'fingerprint'> { const { fingerprint: _fingerprint, ...body } = value; void _fingerprint; return { ...body, evidenceIds: [...body.evidenceIds].sort(compareCodeUnits) } }
function feedbackFingerprintBody(value: ZhibiFeedback): Omit<ZhibiFeedback, 'fingerprint'> { const { fingerprint: _fingerprint, ...body } = value; void _fingerprint; return { ...body, reasons: [...body.reasons].sort(compareCodeUnits), evidenceIds: [...body.evidenceIds].sort(compareCodeUnits) } }
function canonicalFeedback(value: ZhibiFeedback): ZhibiFeedback { return { ...value, reasons: [...value.reasons].sort(compareCodeUnits), evidenceIds: [...value.evidenceIds].sort(compareCodeUnits) } }
function canonicalReviewHistory(value: ZhibiReviewHistory): ZhibiReviewHistory { return { ...value, reviews: [...value.reviews].map((review) => ({ ...review, evidenceIds: [...review.evidenceIds].sort(compareCodeUnits) })).sort((a, b) => compareCodeUnits(a.reviewId, b.reviewId)) } }
function canonicalBindingEvidence(value: ZhibiBindingEvidence): ZhibiBindingEvidence { return Object.fromEntries(Object.entries(value).map(([key, ids]) => [key, [...ids].sort(compareCodeUnits)])) as unknown as ZhibiBindingEvidence }
function reviewHistoryFingerprintBody(value: ZhibiReviewHistory): Omit<ZhibiReviewHistory, 'fingerprint'> { const { fingerprint: _fingerprint, ...body } = value; void _fingerprint; return { ...body, reviews: [...body.reviews].map((review) => ({ ...review, evidenceIds: [...review.evidenceIds].sort(compareCodeUnits) })).sort((a, b) => compareCodeUnits(a.reviewId, b.reviewId)) } }
function contentFingerprintOf(artifact: ZhibiArtifact): string { return hash({ channel: artifact.channel, language: artifact.language, subject: artifact.subject, body: artifact.body, renderBlocks: artifact.renderBlocks, usedClaims: artifact.usedClaims }) }
function revisionSnapshot(artifact: ZhibiArtifact): ZhibiRevisionSnapshot { return {
  channel: artifact.channel, language: artifact.language, subject: artifact.subject, body: artifact.body, renderBlocks: artifact.renderBlocks,
  usedClaimIds: artifact.usedClaims.map(({ id }) => id).sort(compareCodeUnits), audienceHash: artifact.audience.audienceHash,
  scheduleConstraintHash: artifact.scheduleConstraintHash, attachments: artifact.attachments, templateFingerprint: artifact.template.fingerprint,
  rendererVersion: artifact.rendererVersion, sourceLineageHash: hash(artifact.sourceLineage), authorizationEvidenceHash: hash(artifact.authorizationEvidenceIds),
  claimBundleFingerprint: artifact.claimBundleRef.fingerprint, intentFingerprint: artifact.intentRef.fingerprint,
  feedbackFingerprint: artifact.revisionBinding?.feedback.fingerprint ?? hash(null), reviewHistoryFingerprint: artifact.revisionBinding?.reviewHistoryFingerprint ?? hash(null),
} }
function terminal(status: Exclude<ZhibiTerminalStatus, 'completed'>, code: string, relevantEvidenceIds: string[] = []): ZhibiResult { const evidenceIds = status === 'needs_review' ? [...new Set(relevantEvidenceIds)].sort(compareCodeUnits) : []; const reasonCode = sanitize(code); return { status, evidenceIds, mutations: [], handoffs: [], diagnostic: reasonCode, ...(status === 'needs_review' ? { reviewDiagnostic: { reasonCode, evidenceIds } } : {}) } }
function artifactTypeFor(skillId: ZhibiSkillId): ZhibiArtifact['artifactType'] { return skillId === 'zhibi/draft-outreach-message' ? 'outreach_draft' : skillId === 'zhibi/draft-inbox-reply' ? 'inbox_reply_draft' : 'content_revision' }
function schemaVersionFor(skillId: ZhibiSkillId): ZhibiArtifact['schemaVersion'] { return skillId === 'zhibi/draft-outreach-message' ? 'outreach-draft/v1' : skillId === 'zhibi/draft-inbox-reply' ? 'inbox-reply-draft/v1' : 'content-revision/v1' }
function incrementVersion(version: string): string { const digits = /^content\/([1-9][0-9]*)$/.exec(version)?.[1]; if (!digits) throw new Error('INVALID_PREDECESSOR_VERSION'); return `content/${(BigInt(digits) + 1n).toString()}` }
function bodyLimit(channel: Channel): number { return channel === 'EMAIL' ? 20_000 : channel === 'LINKEDIN' ? 8_000 : 4_096 }
function sortedUniqueDeclared(values: string[], code: string): string[] { assertUnique(values, code); return [...values].sort(compareCodeUnits) }
function assertExactKeys(value: unknown, allowedKeys: readonly string[], code: string): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(code)
  const allowed = new Set(allowedKeys)
  if (Object.keys(value).some((key) => !allowed.has(key))) throw new Error(code)
}
function assertUnique(values: string[], code: string): void { if (new Set(values).size !== values.length) throw new Error(code) }
function compareCodeUnits(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0 }
function validHash(value: string): boolean { return /^[a-f0-9]{64}$/.test(value) }
function language(value: string): boolean { return value === 'und' || /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(value) }
function isProhibitedRevisionReason(reason: string): boolean { const normalized = reason.normalize('NFKC').trim(); return /^(?:hidden[\s_-]+tracking|prohibited[\s_-]+content)$/i.test(normalized) }
function expired(expiresAt: string | undefined, asOf: string): boolean { return expiresAt !== undefined && Date.parse(expiresAt) <= Date.parse(asOf) }
function strictTimestamp(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (!match) return false
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number) as [number, number, number, number, number, number]
  if (hour > 23 || minute > 59 || second > 59 || month < 1 || month > 12) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return !Number.isNaN(Date.parse(value)) && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}
function sanitize(value: string): string { return value.toUpperCase().replace(/[^A-Z0-9_:-]/g, '').slice(0, 128) || 'CONTENT_INTEGRITY_FAILURE' }
function hash(value: unknown): string { return createHash('sha256').update(canonicalJson(value)).digest('hex') }
function canonicalJson(value: unknown): string { return JSON.stringify(canonicalValue(value)) }
function canonicalValue(value: unknown): unknown { if (Array.isArray(value)) return value.map(canonicalValue); if (!value || typeof value !== 'object') return value; const record = value as Record<string, unknown>; return Object.fromEntries(Object.keys(record).sort(compareCodeUnits).map((key) => [key, canonicalValue(record[key])])) }
