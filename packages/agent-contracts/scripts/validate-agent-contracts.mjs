import { readFileSync } from "node:fs"
import { readFile, readdir } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"
import { parse as parseYaml } from "yaml"

import { registerAivoyaKeywords } from "./ajv-keywords.mjs"

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const expectedStages = new Set([1, 2, 3, 4, 5, 6, 7])
const zhibiSchema = JSON.parse(readFileSync(path.join(packageRoot, "contracts/zhibi-content.schema.json"), "utf8"))
const zhibiStrictAjv = new Ajv2020({ allErrors: true, strict: true })
addFormats(zhibiStrictAjv)
zhibiStrictAjv.addSchema(zhibiSchema)
const validateZhibiContentArtifact = zhibiStrictAjv.compile({ $ref: `${zhibiSchema.$id}#/$defs/content_artifact` })
const validateZhibiRevisionFeedback = zhibiStrictAjv.compile({ $ref: `${zhibiSchema.$id}#/$defs/revision_feedback` })
const validateZhibiReviewHistory = zhibiStrictAjv.compile({ $ref: `${zhibiSchema.$id}#/$defs/review_history` })

function fail(code, detail) {
  throw new Error(`${code}: ${detail}`)
}

async function json(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"))
  } catch (error) {
    fail("INVALID_JSON", `${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function markdownMetadata(file) {
  const source = await readFile(file, "utf8")
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)
  if (!match) fail("MISSING_FRONTMATTER", file)
  const metadata = parseYaml(match[1])
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    fail("INVALID_FRONTMATTER", file)
  }
  return metadata
}

async function directories(root) {
  const entries = await readdir(root, { withFileTypes: true })
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
}

function requireString(metadata, key, file) {
  if (typeof metadata[key] !== "string" || metadata[key].length === 0) {
    fail("INVALID_METADATA", `${file}: ${key}`)
  }
}

function requireStringList(metadata, key, file) {
  if (!Array.isArray(metadata[key]) || metadata[key].some((value) => typeof value !== "string" || value.length === 0)) {
    fail("INVALID_METADATA", `${file}: ${key}`)
  }
}

function formatAjvErrors(errors = []) {
  return errors.map((error) => {
    const missing = error.params?.missingProperty ? `/${error.params.missingProperty}` : ""
    return `${error.instancePath}${missing} ${error.message ?? error.keyword}`.trim()
  }).join("; ")
}

export function validateGuanlanInputSemantics(skillId, input) {
  if (!skillId.startsWith("guanlan/") || !input?.context || !input?.data) return []
  const issues = []
  const refs = Object.entries(input.data).filter(([, value]) => value && typeof value === "object" && !Array.isArray(value) && typeof value.artifact_type === "string")
  const tenantIds = new Set(refs.map(([, ref]) => ref.tenant_id))
  const productIds = new Set(refs.map(([, ref]) => ref.product_id))
  if (tenantIds.size > 1 || [...tenantIds].some((tenantId) => tenantId !== input.context.tenant_id)) issues.push("tenant_id lineage mismatch")
  if (productIds.size > 1) issues.push("product_id lineage mismatch")
  const profileRef = input.data.profile_ref
  if (profileRef && profileRef.version !== `product-profile/${input.context.product_profile_version}`) issues.push("product_profile_version lineage mismatch")
  return issues
}

export function validateGuanlanOutputSemantics(skillId, output) {
  if (!skillId.startsWith("guanlan/") || output?.status !== "completed" || !output.data) return []
  const issues = []
  const freshness = output.data.freshness
  if (freshness?.observed_from && freshness?.observed_to && freshness.observed_from > freshness.observed_to) issues.push("observed_from must not be after observed_to")
  const envelopeEvidenceIds = new Set((output.evidence_refs ?? []).map((ref) => ref.id))
  const referencedIds = []
  if (Array.isArray(output.data.evidence_refs)) referencedIds.push(...output.data.evidence_refs)
  for (const collectionName of ["timing_hypotheses", "constraints", "assumptions"]) {
    for (const item of output.data[collectionName] ?? []) referencedIds.push(...(item.evidence_refs ?? []))
  }
  const unresolved = [...new Set(referencedIds)].filter((id) => !envelopeEvidenceIds.has(id))
  if (unresolved.length > 0) issues.push(`unresolved evidence_refs: ${unresolved.join(",")}`)
  return issues
}

export function validateZhibiOutputSemantics(skillId, output, normalizedInput) {
  if (!skillId.startsWith("zhibi/") || !output?.data) return []
  const issues = []
  const expectedOutcome = deriveZhibiExpectedOutcome(skillId, normalizedInput)
  if (!expectedOutcome) issues.push("paired normalized input required")
  else {
    if (output.status !== expectedOutcome.status) issues.push("terminal status input gate mismatch")
    if (output.status !== "completed" && output.data.reason_code?.normalize("NFKC").trim().toUpperCase() !== expectedOutcome.reasonCode) {
      issues.push("terminal reason input gate mismatch")
    }
  }
  if (output.status === "needs_review") {
    const tenantId = output.data.tenant_id
    const evidenceIds = (output.evidence_refs ?? []).map((ref) => ref.id)
    if (!(output.evidence_refs ?? []).length) issues.push("needs-review evidence required")
    if (hasDuplicateValues(evidenceIds)) issues.push("duplicate needs-review evidence IDs")
    if ((output.evidence_refs ?? []).some((ref) => ref.tenant_id !== tenantId)) issues.push("needs-review evidence tenant mismatch")
    if ((output.evidence_refs ?? []).some((ref) => !isFullZhibiEvidence(ref, tenantId, output.data.as_of))) issues.push("invalid needs-review Foundation evidence")
    if (JSON.stringify([...evidenceIds].sort()) !== JSON.stringify([...(output.data.evidence_ids ?? [])].sort())) issues.push("needs-review evidence closure mismatch")
    const expectedDiagnostic = expectedOutcome?.status === "needs_review" ? expectedOutcome : expectedZhibiReviewGate(skillId, normalizedInput)
    if (!expectedDiagnostic) issues.push("needs-review normalized input required")
    else {
      if (expectedDiagnostic.reasonCode !== output.data.reason_code?.normalize("NFKC").trim().toUpperCase()) issues.push("needs-review diagnostic gate mismatch")
      if (JSON.stringify(expectedDiagnostic.evidenceIds) !== JSON.stringify([...evidenceIds].sort())) issues.push("needs-review diagnostic evidence mismatch")
      if (normalizedInput.context?.tenant_id !== tenantId || normalizedInput.context?.as_of !== output.data.as_of) issues.push("needs-review input scope mismatch")
    }
    return issues
  }
  if (output.status !== "completed") return issues
  const expectedArtifact = expectedOutcome?.status === "completed" ? buildExpectedZhibiArtifact(skillId, normalizedInput) : null
  if (!expectedArtifact || !canonicalDeepEqual(output.data, expectedArtifact)) issues.push("completed artifact input projection mismatch")
  if (normalizedInput && !canonicalEvidenceSetEqual(output.evidence_refs ?? [], normalizedInput.evidence_refs ?? [])) issues.push("completed evidence input projection mismatch")
  const trustedRevisionInput = skillId === "zhibi/revise-content" ? parseTrustedRevisionInput(normalizedInput) : null
  if (skillId === "zhibi/revise-content" && !trustedRevisionInput) issues.push("completed revision normalized input required")
  const artifactTenantId = output.data.tenant_id
  const artifactSets = [
    (output.evidence_refs ?? []).map((item) => item.id),
    output.data.evidence_ids,
    output.data.citation_ids,
    output.data.authorization_evidence_ids,
    (output.data.render_blocks ?? []).map((item) => item.block_id),
    (output.data.source_lineage ?? []).map((item) => item.id),
    (output.data.used_claims ?? []).map((item) => item.id),
    (output.data.attachments ?? []).map((item) => item.id),
    ...(output.data.render_blocks ?? []).flatMap((item) => [item.claim_ids, item.evidence_ids]),
    ...(output.data.source_lineage ?? []).map((item) => item.evidence_ids),
    ...(output.data.used_claims ?? []).flatMap((item) => [item.source_artifact_ids, item.evidence_ids]),
    output.data.structural_diff?.changed_fields,
    (output.data.structural_diff?.changed_binding_hashes ?? []).map((item) => item.field),
    output.data.structural_diff?.claim_additions,
    output.data.structural_diff?.claim_removals,
    output.data.structural_diff?.invalidated_review_ids,
    output.data.inbox_binding?.conversation?.evidence_ids,
    output.data.inbox_binding?.trigger?.evidence_ids,
    output.data.inbox_binding?.trusted_reply_intent?.evidence_ids,
    ...(output.data.binding_evidence ? Object.values(output.data.binding_evidence) : []),
    output.data.revision_binding?.feedback?.evidence_ids,
    output.data.revision_binding?.review_history_evidence_ids,
    output.data.revision_binding?.review_history_review_ids,
    output.data.revision_binding?.invalidated_review_ids,
  ]
  if (artifactSets.some(hasDuplicateValues)) issues.push("duplicate artifact IDs")
  const envelopeIds = (output.evidence_refs ?? []).map((ref) => ref.id).sort()
  const artifactIds = [...(output.data.evidence_ids ?? [])].sort()
  if (JSON.stringify(envelopeIds) !== JSON.stringify(artifactIds)) issues.push("evidence closure mismatch")
  if ((output.evidence_refs ?? []).some((ref) => ref.tenant_id !== artifactTenantId)) issues.push("tenant_id evidence mismatch")
  if ((output.evidence_refs ?? []).some((ref) => !isFullZhibiEvidence(ref, artifactTenantId, output.data.as_of))) issues.push("invalid Foundation evidence")
  const referenced = [
    ...(output.data.authorization_evidence_ids ?? []),
    ...(output.data.citation_ids ?? []),
    ...(output.data.render_blocks ?? []).flatMap((block) => block.evidence_ids ?? []),
    ...(output.data.source_lineage ?? []).flatMap((source) => source.evidence_ids ?? []),
    ...(output.data.used_claims ?? []).flatMap((claim) => claim.evidence_ids ?? []),
    ...(output.data.inbox_binding ? [
      ...(output.data.inbox_binding.conversation?.evidence_ids ?? []),
      ...(output.data.inbox_binding.trigger?.evidence_ids ?? []),
      ...(output.data.inbox_binding.trusted_reply_intent?.evidence_ids ?? []),
    ] : []),
    ...(output.data.binding_evidence ? Object.values(output.data.binding_evidence).flat() : []),
    ...(output.data.revision_binding?.feedback?.evidence_ids ?? []),
    ...(output.data.revision_binding?.review_history_evidence_ids ?? []),
  ]
  const expectedEvidenceIds = [...new Set(referenced)].sort()
  if (JSON.stringify(expectedEvidenceIds) !== JSON.stringify(artifactIds)) issues.push("evidence closure mismatch")
  const unresolved = [...new Set(referenced)].filter((id) => !artifactIds.includes(id)).sort()
  if (unresolved.length) issues.push(`unresolved evidence: ${unresolved.join(",")}`)
  if (output.data.audience?.audience_hash !== computeZhibiPublicAudienceHash(output.data.audience)) issues.push("audience hash mismatch")
  if (output.data.content_fingerprint !== computeZhibiPublicContentFingerprint(output.data)) issues.push("content fingerprint mismatch")
  const revisionFeedback = output.data.revision_binding?.feedback
  if (revisionFeedback) {
    if (revisionFeedback.tenant_id !== artifactTenantId
      || revisionFeedback.predecessor_artifact_id !== output.data.predecessor_ref?.artifact_id
      || revisionFeedback.predecessor_native_fingerprint !== output.data.predecessor_ref?.native_fingerprint
      || revisionFeedback.predecessor_subject_fingerprint !== output.data.predecessor_ref?.subject_fingerprint) issues.push("revision feedback binding mismatch")
    const { fingerprint, ...body } = revisionFeedback
    if (fingerprint !== semanticHash(snakeToCamel(body))) issues.push("revision feedback fingerprint mismatch")
    if (!revisionFeedback.authenticated || revisionFeedback.conflicts || (revisionFeedback.reasons ?? []).some(isPublicProhibitedRevisionReason)) issues.push("completed revision feedback prohibited")
  }
  const receiptHistory = output.data.revision_receipt?.review_history
  if (receiptHistory) {
    const { fingerprint, ...body } = receiptHistory
    if (fingerprint !== semanticHash(snakeToCamel(body)) || fingerprint !== output.data.revision_binding?.review_history_fingerprint) {
      issues.push("revision review history fingerprint mismatch")
    }
  }
  if (skillId === "zhibi/revise-content") {
    if (!validateRevisionPredecessorReceipt(output.data, trustedRevisionInput)) issues.push("revision predecessor receipt mismatch")
    if (trustedRevisionInput && !canonicalDeepEqual(output.data.revision_receipt?.predecessor_artifact, trustedRevisionInput.predecessor)) issues.push("revision predecessor input mismatch")
    if (trustedRevisionInput && !canonicalDeepEqual(output.data.revision_binding?.feedback, trustedRevisionInput.feedback)) issues.push("revision feedback input mismatch")
    if (trustedRevisionInput && !canonicalDeepEqual(output.data.revision_receipt?.review_history, trustedRevisionInput.reviewHistory)) issues.push("revision review history input mismatch")
    if (!validateRevisionReceipt(output.data, trustedRevisionInput)) issues.push("structural diff derivation mismatch")
  }
  if (skillId === "zhibi/revise-content" && !isExactNextContentVersion(output.data.predecessor_ref?.content_version, output.data.content_version)) {
    issues.push("revision content version mismatch")
  }
  if (output.data.structural_diff) {
    if (output.data.structural_diff.new_content_fingerprint !== output.data.content_fingerprint
      || output.data.structural_diff.old_content_fingerprint !== output.data.predecessor_ref?.content_fingerprint) {
      issues.push("structural diff fingerprint mismatch")
    }
    const expectedInvalidated = [...(output.data.revision_binding?.review_history_review_ids ?? [])].sort()
    const actualInvalidated = [...(output.data.structural_diff.invalidated_review_ids ?? [])].sort()
    const boundInvalidated = [...(output.data.revision_binding?.invalidated_review_ids ?? [])].sort()
    if (JSON.stringify(expectedInvalidated) !== JSON.stringify(actualInvalidated)
      || JSON.stringify(expectedInvalidated) !== JSON.stringify(boundInvalidated)) issues.push("invalidated review IDs mismatch")
    if (skillId === "zhibi/revise-content") {
      const required = new Map([
        ["intent_fingerprint", [output.data.predecessor_ref?.intent_fingerprint, output.data.intent_ref?.fingerprint]],
        ["feedback_fingerprint", [output.data.predecessor_ref?.feedback_fingerprint, output.data.revision_binding?.feedback?.fingerprint]],
        ["review_history_fingerprint", [output.data.predecessor_ref?.review_history_fingerprint, output.data.revision_binding?.review_history_fingerprint]],
      ])
      const changedFields = new Set(output.data.structural_diff.changed_fields ?? [])
      const changes = new Map((output.data.structural_diff.changed_binding_hashes ?? []).map((change) => [change.field, change]))
      if ([...required].some(([field, [oldFingerprint, newFingerprint]]) => !oldFingerprint || !newFingerprint || !changedFields.has(field)
        || changes.get(field)?.old_hash !== oldFingerprint || changes.get(field)?.new_hash !== newFingerprint)) {
        issues.push("revision identity diff mismatch")
      }
    }
  }
  if (output.data.native_fingerprint !== computeZhibiPublicNativeFingerprint(output.data)) issues.push("native fingerprint mismatch")
  if (output.data.artifact_id !== `content:${output.data.native_fingerprint}`) issues.push("artifact identity mismatch")
  return issues
}

export function computeZhibiPublicContentFingerprint(artifact) {
  return semanticHash({
    channel: artifact.channel,
    language: artifact.language,
    subject: artifact.subject,
    body: artifact.body,
    renderBlocks: snakeToCamel(artifact.render_blocks),
    usedClaims: snakeToCamel(artifact.used_claims),
  })
}

export function computeZhibiPublicAudienceHash(audience) {
  const { audience_hash: _audienceHash, ...body } = audience
  return semanticHash(snakeToCamel(body))
}

export function computeZhibiPublicNativeFingerprint(artifact) {
  const { artifact_id: _artifactId, native_fingerprint: _nativeFingerprint, ...body } = artifact
  return semanticHash(snakeToCamel(body))
}

export function validateZhibiInputSemantics(skillId, input) {
  if (!skillId.startsWith("zhibi/") || !input?.data) return []
  const issues = []
  const intent = input.data.content_intent
  const bundle = input.data.approved_claim_bundle
  if (intent) {
    const { fingerprint, ...body } = intent
    if (fingerprint !== semanticHash(snakeToCamel(body))) issues.push("content intent fingerprint mismatch")
    if (intent.tenant_id !== input.context?.tenant_id) issues.push("content intent tenant mismatch")
    if (intent.audience && intent.audience.audience_hash !== computeZhibiPublicAudienceHash(intent.audience)) issues.push("content intent audience hash mismatch")
    const intentSets = [
      intent.authorization_evidence_ids,
      (intent.source_artifacts ?? []).map((item) => item.id),
      (intent.render_blocks ?? []).map((item) => item.block_id),
      (intent.attachments ?? []).map((item) => item.id),
      ...(intent.source_artifacts ?? []).map((item) => item.evidence_ids),
      ...(intent.render_blocks ?? []).flatMap((item) => [item.claim_ids, item.evidence_ids]),
      ...(intent.binding_evidence ? Object.values(intent.binding_evidence) : []),
    ]
    if (intentSets.some(hasDuplicateValues)) issues.push("duplicate content intent IDs")
  }
  if (bundle) {
    const { fingerprint, ...body } = bundle
    if (fingerprint !== semanticHash(snakeToCamel(body))) issues.push("claim bundle fingerprint mismatch")
    if (bundle.tenant_id !== input.context?.tenant_id) issues.push("claim bundle tenant mismatch")
    const bundleSets = [
      (bundle.claims ?? []).map((item) => item.id),
      ...(bundle.claims ?? []).flatMap((item) => [item.source_artifact_ids, item.evidence_ids]),
    ]
    if (bundleSets.some(hasDuplicateValues)) issues.push("duplicate claim bundle IDs")
  }
  if (skillId === "zhibi/revise-content") {
    const predecessor = input.data.predecessor
    const feedback = input.data.feedback
    const history = input.data.review_history
    if (predecessor) {
      if (predecessor.tenant_id !== input.context?.tenant_id || (intent && predecessor.tenant_id !== intent.tenant_id) || (intent && predecessor.logical_content_id !== intent.logical_content_id)) issues.push("revision predecessor scope mismatch")
      if (predecessor.content_fingerprint !== computeZhibiPublicContentFingerprint(predecessor)
        || predecessor.native_fingerprint !== computeZhibiPublicNativeFingerprint(predecessor)
        || predecessor.artifact_id !== `content:${predecessor.native_fingerprint}`) issues.push("revision predecessor fingerprint mismatch")
    }
    if (feedback && predecessor) {
      if (feedback.tenant_id !== predecessor.tenant_id
        || feedback.predecessor_artifact_id !== predecessor.artifact_id
        || feedback.predecessor_native_fingerprint !== predecessor.native_fingerprint
        || feedback.predecessor_subject_fingerprint !== semanticHash(predecessor.subject ?? "")) issues.push("revision feedback binding mismatch")
      const { fingerprint, ...body } = feedback
      if (fingerprint !== semanticHash(snakeToCamel(body))) issues.push("revision feedback fingerprint mismatch")
    }
    if (history && predecessor) {
      if (history.tenant_id !== predecessor.tenant_id
        || history.predecessor_artifact_id !== predecessor.artifact_id
        || (history.reviews ?? []).some((review) => review.content_native_fingerprint !== predecessor.native_fingerprint)) issues.push("revision review history mismatch")
      const { fingerprint, ...body } = history
      if (fingerprint !== semanticHash(snakeToCamel(body))) issues.push("revision review history fingerprint mismatch")
    }
    const revisionSets = [
      feedback?.reasons,
      feedback?.evidence_ids,
      (history?.reviews ?? []).map((review) => review.review_id),
      ...(history?.reviews ?? []).map((review) => review.evidence_ids),
    ]
    if (revisionSets.some(hasDuplicateValues)) issues.push("duplicate revision IDs")
  }
  if (skillId === "zhibi/draft-inbox-reply") {
    const conversation = input.data.conversation
    const trigger = input.data.trigger
    const replyIntent = input.data.trusted_reply_intent
    const tenantId = intent?.tenant_id ?? input.context?.tenant_id
    if ([conversation?.tenant_id, trigger?.tenant_id, replyIntent?.tenant_id].some((value) => value !== tenantId)) issues.push("inbox binding scope mismatch")
    if (replyIntent) {
      const { fingerprint, ...body } = replyIntent
      if (fingerprint !== semanticHash(snakeToCamel(body))) issues.push("trusted reply intent fingerprint mismatch")
    }
    if ([conversation?.evidence_ids, trigger?.evidence_ids, replyIntent?.evidence_ids, input.data.inbound?.risk_signals].some(hasDuplicateValues)) issues.push("duplicate inbox IDs")
  }
  const usedClaimIds = new Set((intent?.render_blocks ?? []).flatMap((block) => block.claim_ids ?? []))
  const expectedEvidenceIds = [...new Set([
    ...(intent?.authorization_evidence_ids ?? []),
    ...(intent?.source_artifacts ?? []).flatMap((source) => source.evidence_ids ?? []),
    ...(intent?.render_blocks ?? []).flatMap((block) => block.evidence_ids ?? []),
    ...(intent?.binding_evidence ? Object.values(intent.binding_evidence).flat() : []),
    ...(bundle?.claims ?? []).filter((claim) => usedClaimIds.has(claim.id)).flatMap((claim) => claim.evidence_ids ?? []),
    ...(input.data.conversation?.evidence_ids ?? []),
    ...(input.data.trigger?.evidence_ids ?? []),
    ...(input.data.trusted_reply_intent?.evidence_ids ?? []),
    ...(input.data.feedback?.evidence_ids ?? []),
    ...(input.data.review_history?.reviews ?? []).flatMap((review) => review.evidence_ids ?? []),
  ])].sort()
  const inputEvidenceIds = (input.evidence_refs ?? []).map((ref) => ref.id).sort()
  if (JSON.stringify(expectedEvidenceIds) !== JSON.stringify(inputEvidenceIds)) issues.push("input evidence closure mismatch")
  if ((input.evidence_refs ?? []).some((ref) => !isFullZhibiEvidence(ref, input.context?.tenant_id, input.context?.as_of))) issues.push("invalid input Foundation evidence")
  return issues
}

function hasDuplicateValues(values) {
  return Array.isArray(values) && new Set(values).size !== values.length
}

function isFullZhibiEvidence(ref, tenantId, asOf) {
  const referenceKinds = new Set(["knowledge_evidence", "canonical_external", "legacy_scoped", "interaction_event", "human_review"])
  const sourceTypes = new Set(["trade", "public_business", "public_web", "contact_provider", "email_verifier", "tenant_document", "human", "interaction_event"])
  return typeof ref?.id === "string" && ref.id.length > 0
    && ref.tenant_id === tenantId
    && referenceKinds.has(ref.reference_kind)
    && sourceTypes.has(ref.source_type)
    && typeof ref.source_id === "string" && ref.source_id.length > 0
    && typeof ref.claim === "string" && ref.claim.length > 0
    && strictPublicTimestamp(ref.captured_at)
    && (ref.observed_at === undefined || strictPublicTimestamp(ref.observed_at))
    && (ref.expires_at === undefined || (strictPublicTimestamp(ref.expires_at) && (!strictPublicTimestamp(asOf) || Date.parse(ref.expires_at) > Date.parse(asOf))))
    && Number.isFinite(ref.confidence) && ref.confidence >= 0 && ref.confidence <= 1
}

function strictPublicTimestamp(value) {
  if (typeof value !== "string") return false
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (!match) return false
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number)
  if (hour > 23 || minute > 59 || second > 59 || month < 1 || month > 12) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return Number.isFinite(Date.parse(value)) && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function isExactNextContentVersion(previous, next) {
  const previousDigits = typeof previous === "string" ? /^content\/([1-9][0-9]*)$/.exec(previous)?.[1] : undefined
  const nextDigits = typeof next === "string" ? /^content\/([1-9][0-9]*)$/.exec(next)?.[1] : undefined
  return Boolean(previousDigits && nextDigits && BigInt(nextDigits) === BigInt(previousDigits) + 1n)
}

function isPublicProhibitedRevisionReason(reason) {
  return typeof reason === "string" && /^(?:hidden[\s_-]+tracking|prohibited[\s_-]+content)$/i.test(reason.normalize("NFKC").trim())
}

function deriveZhibiExpectedOutcome(skillId, input) {
  if (!input?.data || !input?.context) return null
  const inputIssue = validateZhibiInputSemantics(skillId, input)[0]
  if (inputIssue) return { status: "failed", reasonCode: inputIssueToReasonCode(inputIssue), evidenceIds: [] }
  const intent = input.data.content_intent
  const sourceEvidence = (intent?.source_artifacts ?? []).filter(({ state }) => state === "UNKNOWN" || state === "STALE").flatMap(({ evidence_ids: evidenceIds }) => evidenceIds ?? [])
  if (sourceEvidence.length) return { status: "needs_review", reasonCode: "SOURCE_NOT_CURRENT", evidenceIds: [...new Set(sourceEvidence)].sort() }
  if ((intent?.source_artifacts ?? []).some(({ state }) => state === "CONTRADICTED")) return { status: "stopped", reasonCode: "SOURCE_CONTRADICTED", evidenceIds: [] }
  if (skillId === "zhibi/draft-outreach-message") {
    if (input.data.eligibility === "BLOCKED" || input.data.channel_ownership === "CONTRADICTED") return { status: "stopped", reasonCode: "OUTREACH_BLOCKED", evidenceIds: [] }
    if (!["OUTREACH_READY", "PRIORITY"].includes(input.data.qualification_decision)) {
      return { status: "needs_review", reasonCode: "QUALIFICATION_NOT_READY", evidenceIds: [...new Set(intent?.binding_evidence?.audience_evidence_ids ?? [])].sort() }
    }
    if (input.data.eligibility !== "ALLOWED" || input.data.channel_ownership !== "VERIFIED" || intent?.audience?.recipient_identity_state !== "VERIFIED") {
      const values = [
      ...(input.data.eligibility !== "ALLOWED" ? intent?.binding_evidence?.audience_evidence_ids ?? [] : []),
      ...(input.data.channel_ownership !== "VERIFIED" ? intent?.binding_evidence?.channel_evidence_ids ?? [] : []),
      ...(intent?.audience?.recipient_identity_state !== "VERIFIED" ? intent?.binding_evidence?.audience_evidence_ids ?? [] : []),
      ]
      return { status: "needs_review", reasonCode: "RECIPIENT_OR_CHANNEL_UNVERIFIED", evidenceIds: [...new Set(values)].sort() }
    }
  }
  if (skillId === "zhibi/draft-inbox-reply") {
    if (input.data.trusted_reply_intent?.state === "UNKNOWN") {
      return { status: "needs_review", reasonCode: "REPLY_INTENT_UNCONFIRMED", evidenceIds: [...new Set(input.data.trusted_reply_intent.evidence_ids ?? [])].sort() }
    }
    if (input.data.trusted_reply_intent?.state === "CONFLICTED") return { status: "stopped", reasonCode: "REPLY_INTENT_UNCONFIRMED", evidenceIds: [] }
    if ((input.data.inbound?.risk_signals ?? []).length) return { status: "stopped", reasonCode: "INBOUND_RISK_SIGNAL", evidenceIds: [] }
  }
  const usedClaimIds = [...new Set((intent?.render_blocks ?? []).flatMap(({ claim_ids: claimIds }) => claimIds ?? []))].sort()
  const claims = new Map((input.data.approved_claim_bundle?.claims ?? []).map((claim) => [claim.id, claim]))
  const sourceIds = new Set((intent?.source_artifacts ?? []).map(({ id }) => id))
  for (const claimId of usedClaimIds) {
    const claim = claims.get(claimId)
    if (!claim) return { status: "failed", reasonCode: "UNRESOLVED_CLAIM", evidenceIds: [] }
    if ((claim.source_artifact_ids ?? []).some((id) => !sourceIds.has(id))) return { status: "failed", reasonCode: "CLAIM_SOURCE_LINEAGE_MISMATCH", evidenceIds: [] }
    if (claim?.truth_state === "UNKNOWN" || claim?.usage_state === "UNKNOWN") {
      return { status: "needs_review", reasonCode: "CLAIM_APPROVAL_UNKNOWN", evidenceIds: [...new Set(claim.evidence_ids ?? [])].sort() }
    }
    if (claim && (claim.usage_state === "NOT_APPROVED" || claim.truth_state !== "SUPPORTED" || (claim.expires_at && Date.parse(claim.expires_at) <= Date.parse(input.context?.as_of)))) {
      return { status: "stopped", reasonCode: "CLAIM_NOT_CURRENT_OR_APPROVED", evidenceIds: [] }
    }
    if ((intent?.render_blocks ?? []).filter((block) => (block.claim_ids ?? []).includes(claimId)).some((block) => block.text !== claim.text)) return { status: "failed", reasonCode: "CLAIM_TEXT_MISMATCH", evidenceIds: [] }
  }
  if (skillId === "zhibi/revise-content") {
    const feedback = input.data.feedback
    if (feedback?.authenticated === false) return { status: "stopped", reasonCode: "FEEDBACK_UNAUTHENTICATED", evidenceIds: [] }
    if (feedback?.conflicts === true) return { status: "needs_review", reasonCode: "FEEDBACK_CONFLICT", evidenceIds: [...new Set(feedback.evidence_ids ?? [])].sort() }
    if ((feedback?.reasons ?? []).some(isPublicProhibitedRevisionReason)) return { status: "stopped", reasonCode: "REVISION_PROHIBITED", evidenceIds: [] }
    const predecessor = input.data.predecessor
    if (intent?.audience?.buyer_id !== predecessor?.audience?.buyer_id || intent?.audience?.company_id !== predecessor?.audience?.company_id || intent?.audience?.contact_id !== predecessor?.audience?.contact_id) {
      return { status: "stopped", reasonCode: "REVISION_AUDIENCE_EXPANSION", evidenceIds: [] }
    }
    const projection = buildExpectedZhibiArtifact(skillId, input)
    if (!projection?.structural_diff) return { status: "stopped", reasonCode: "REVISION_NO_MATERIAL_CHANGE", evidenceIds: [] }
  }
  return { status: "completed", reasonCode: null, evidenceIds: [] }
}

function expectedZhibiReviewGate(skillId, input) {
  if (!input?.data) return null
  const intent = input.data.content_intent
  const sourceEvidence = (intent?.source_artifacts ?? []).filter(({ state }) => state === "UNKNOWN" || state === "STALE").flatMap(({ evidence_ids: evidenceIds }) => evidenceIds ?? [])
  if (sourceEvidence.length) return { status: "needs_review", reasonCode: "SOURCE_NOT_CURRENT", evidenceIds: [...new Set(sourceEvidence)].sort() }
  if (skillId === "zhibi/draft-outreach-message") {
    if (!["OUTREACH_READY", "PRIORITY"].includes(input.data.qualification_decision)) return { status: "needs_review", reasonCode: "QUALIFICATION_NOT_READY", evidenceIds: [...new Set(intent?.binding_evidence?.audience_evidence_ids ?? [])].sort() }
    if (input.data.eligibility !== "ALLOWED" || input.data.channel_ownership !== "VERIFIED" || intent?.audience?.recipient_identity_state !== "VERIFIED") {
      const values = [
        ...(input.data.eligibility !== "ALLOWED" ? intent?.binding_evidence?.audience_evidence_ids ?? [] : []),
        ...(input.data.channel_ownership !== "VERIFIED" ? intent?.binding_evidence?.channel_evidence_ids ?? [] : []),
        ...(intent?.audience?.recipient_identity_state !== "VERIFIED" ? intent?.binding_evidence?.audience_evidence_ids ?? [] : []),
      ]
      return { status: "needs_review", reasonCode: "RECIPIENT_OR_CHANNEL_UNVERIFIED", evidenceIds: [...new Set(values)].sort() }
    }
  }
  if (skillId === "zhibi/draft-inbox-reply" && input.data.trusted_reply_intent?.state === "UNKNOWN") return { status: "needs_review", reasonCode: "REPLY_INTENT_UNCONFIRMED", evidenceIds: [...new Set(input.data.trusted_reply_intent.evidence_ids ?? [])].sort() }
  const usedClaimIds = [...new Set((intent?.render_blocks ?? []).flatMap((block) => block.claim_ids ?? []))].sort()
  const claims = new Map((input.data.approved_claim_bundle?.claims ?? []).map((claim) => [claim.id, claim]))
  for (const claimId of usedClaimIds) {
    const claim = claims.get(claimId)
    if (claim?.truth_state === "UNKNOWN" || claim?.usage_state === "UNKNOWN") return { status: "needs_review", reasonCode: "CLAIM_APPROVAL_UNKNOWN", evidenceIds: [...new Set(claim.evidence_ids ?? [])].sort() }
  }
  const feedback = input.data.feedback
  if (skillId === "zhibi/revise-content" && feedback?.conflicts === true) return { status: "needs_review", reasonCode: "FEEDBACK_CONFLICT", evidenceIds: [...new Set(feedback.evidence_ids ?? [])].sort() }
  return null
}

function inputIssueToReasonCode(issue) {
  const codes = new Map([
    ["content intent fingerprint mismatch", "CONTENT_INTENT_FINGERPRINT_MISMATCH"],
    ["content intent tenant mismatch", "CONTENT_INTENT_TENANT_MISMATCH"],
    ["content intent audience hash mismatch", "AUDIENCE_HASH_MISMATCH"],
    ["claim bundle fingerprint mismatch", "CLAIM_BUNDLE_FINGERPRINT_MISMATCH"],
    ["claim bundle tenant mismatch", "CLAIM_BUNDLE_SCOPE_MISMATCH"],
    ["revision predecessor scope mismatch", "PREDECESSOR_SCOPE_MISMATCH"],
    ["revision predecessor fingerprint mismatch", "PREDECESSOR_NATIVE_FINGERPRINT_MISMATCH"],
    ["revision feedback binding mismatch", "FEEDBACK_PREDECESSOR_MISMATCH"],
    ["revision feedback fingerprint mismatch", "FEEDBACK_FINGERPRINT_MISMATCH"],
    ["revision review history mismatch", "REVIEW_HISTORY_PREDECESSOR_MISMATCH"],
    ["revision review history fingerprint mismatch", "REVIEW_HISTORY_FINGERPRINT_MISMATCH"],
    ["inbox binding scope mismatch", "INBOX_TENANT_MISMATCH"],
    ["trusted reply intent fingerprint mismatch", "REPLY_INTENT_FINGERPRINT_MISMATCH"],
    ["input evidence closure mismatch", "EVIDENCE_CLOSURE_NOT_EXACT"],
    ["invalid input Foundation evidence", "FOUNDATION_EVIDENCE_INVALID"],
  ])
  return codes.get(issue) ?? "CONTENT_INTEGRITY_FAILURE"
}

function buildExpectedZhibiArtifact(skillId, input) {
  if (!input?.data || !input?.context) return null
  const intent = input.data.content_intent
  const bundle = input.data.approved_claim_bundle
  if (!intent || !bundle) return null
  const usedClaimIds = [...new Set((intent.render_blocks ?? []).flatMap((block) => block.claim_ids ?? []))].sort()
  const claimById = new Map((bundle.claims ?? []).map((claim) => [claim.id, claim]))
  const usedClaims = usedClaimIds.map((id) => claimById.get(id)).filter(Boolean)
  const evidenceIds = [...new Set([
    ...(intent.authorization_evidence_ids ?? []),
    ...(intent.source_artifacts ?? []).flatMap((source) => source.evidence_ids ?? []),
    ...(intent.render_blocks ?? []).flatMap((block) => block.evidence_ids ?? []),
    ...usedClaims.flatMap((claim) => claim.evidence_ids ?? []),
    ...(intent.binding_evidence ? Object.values(intent.binding_evidence).flat() : []),
    ...(input.data.conversation?.evidence_ids ?? []),
    ...(input.data.trigger?.evidence_ids ?? []),
    ...(input.data.trusted_reply_intent?.evidence_ids ?? []),
    ...(input.data.feedback?.evidence_ids ?? []),
    ...(input.data.review_history?.reviews ?? []).flatMap((review) => review.evidence_ids ?? []),
  ])].sort()
  const predecessor = skillId === "zhibi/revise-content" ? input.data.predecessor : null
  const feedback = skillId === "zhibi/revise-content" ? input.data.feedback : null
  const history = skillId === "zhibi/revise-content" ? input.data.review_history : null
  const contentVersion = predecessor ? nextPublicContentVersion(predecessor.content_version) : "content/1"
  if (!contentVersion) return null
  const body = (intent.render_blocks ?? []).map((block) => block.text).join("\n\n")
  const subject = intent.channel === "EMAIL" ? intent.subject : null
  const contentFingerprint = semanticHash({ channel: intent.channel, language: intent.language, subject, body, renderBlocks: snakeToCamel(intent.render_blocks), usedClaims: snakeToCamel(usedClaims) })
  const predecessorSnapshot = predecessor ? publicRevisionSnapshot(predecessor) : null
  const predecessorRef = predecessor && predecessorSnapshot ? {
    artifact_id: predecessor.artifact_id,
    content_version: predecessor.content_version,
    native_fingerprint: predecessor.native_fingerprint,
    content_fingerprint: predecessor.content_fingerprint,
    subject_fingerprint: semanticHash(predecessor.subject ?? ""),
    snapshot_fingerprint: semanticHash(snakeToCamel(predecessorSnapshot)),
    intent_fingerprint: predecessor.intent_ref?.fingerprint,
    feedback_fingerprint: predecessor.revision_binding?.feedback?.fingerprint ?? semanticHash(null),
    review_history_fingerprint: predecessor.revision_binding?.review_history_fingerprint ?? semanticHash(null),
  } : null
  const inboxBinding = skillId === "zhibi/draft-inbox-reply" ? {
    conversation: input.data.conversation,
    trigger: input.data.trigger,
    trusted_reply_intent: input.data.trusted_reply_intent,
    inbound_fingerprint: semanticHash(input.data.inbound?.body),
    embedded_directive_state: input.data.inbound?.embedded_directive_state,
    ignored: true,
  } : null
  const nextForDiff = {
    content_fingerprint: contentFingerprint,
    channel: intent.channel,
    language: intent.language,
    subject,
    body,
    render_blocks: intent.render_blocks,
    audience_hash: intent.audience?.audience_hash,
    schedule_constraint_hash: intent.schedule_constraint_hash,
    attachments: intent.attachments,
    used_claim_ids: usedClaimIds,
    template_fingerprint: intent.template?.fingerprint,
    renderer_version: intent.renderer_version,
    source_lineage_hash: semanticHash(snakeToCamel(intent.source_artifacts)),
    authorization_evidence_hash: semanticHash(snakeToCamel(intent.authorization_evidence_ids)),
    claim_bundle_fingerprint: bundle.fingerprint,
    intent_fingerprint: intent.fingerprint,
    feedback_fingerprint: feedback?.fingerprint,
    review_history_fingerprint: history?.fingerprint,
  }
  const structuralDiff = predecessor && history ? derivePublicStructuralDiff(predecessorSnapshot, predecessor, nextForDiff, history) : null
  const revisionBinding = predecessor && feedback && history && structuralDiff ? {
    feedback,
    review_history_fingerprint: history.fingerprint,
    review_history_evidence_ids: [...new Set((history.reviews ?? []).flatMap((review) => review.evidence_ids ?? []))].sort(),
    review_history_review_ids: (history.reviews ?? []).map((review) => review.review_id).sort(),
    invalidated_review_ids: structuralDiff.invalidated_review_ids,
  } : null
  const schemaVersion = skillId === "zhibi/draft-outreach-message" ? "outreach-draft/v1" : skillId === "zhibi/draft-inbox-reply" ? "inbox-reply-draft/v1" : "content-revision/v1"
  const artifactType = skillId === "zhibi/draft-outreach-message" ? "outreach_draft" : skillId === "zhibi/draft-inbox-reply" ? "inbox_reply_draft" : "content_revision"
  const nativeBody = {
    schema_version: schemaVersion,
    artifact_type: artifactType,
    tenant_id: intent.tenant_id,
    logical_content_id: intent.logical_content_id,
    content_version: contentVersion,
    content_fingerprint: contentFingerprint,
    as_of: input.context.as_of,
    channel: intent.channel,
    language: intent.language,
    subject,
    body,
    render_blocks: intent.render_blocks,
    audience: intent.audience,
    schedule_constraint_hash: intent.schedule_constraint_hash,
    attachments: intent.attachments,
    template: intent.template,
    renderer_version: intent.renderer_version,
    source_lineage: intent.source_artifacts,
    used_claims: usedClaims,
    intent_ref: { intent_id: intent.intent_id, version: intent.version, fingerprint: intent.fingerprint },
    claim_bundle_ref: { bundle_id: bundle.bundle_id, version: bundle.version, fingerprint: bundle.fingerprint },
    citation_ids: [...new Set((intent.render_blocks ?? []).flatMap((block) => block.evidence_ids ?? []))].sort(),
    evidence_ids: evidenceIds,
    authorization_evidence_ids: intent.authorization_evidence_ids,
    binding_evidence: intent.binding_evidence,
    predecessor_ref: predecessorRef,
    inbox_binding: inboxBinding,
    revision_binding: revisionBinding,
    revision_receipt: predecessor && predecessorSnapshot && history ? { predecessor_artifact: predecessor, predecessor_snapshot: predecessorSnapshot, review_history: history } : null,
    review_intent: { target: "shouheng/validate-claims", state: "PENDING_CLAIM_VALIDATION" },
    ...(structuralDiff ? { structural_diff: structuralDiff } : {}),
  }
  const nativeFingerprint = semanticHash(snakeToCamel(nativeBody))
  return { ...nativeBody, artifact_id: `content:${nativeFingerprint}`, native_fingerprint: nativeFingerprint }
}

function derivePublicStructuralDiff(snapshot, predecessor, next, history) {
  if (!snapshot) return null
  const comparisons = [
    ["channel", snapshot.channel, next.channel], ["language", snapshot.language, next.language], ["subject", snapshot.subject, next.subject], ["body", snapshot.body, next.body],
    ["render_blocks", snapshot.render_blocks, next.render_blocks], ["audience_hash", snapshot.audience_hash, next.audience_hash],
    ["schedule_constraint_hash", snapshot.schedule_constraint_hash, next.schedule_constraint_hash], ["attachment_hashes", snapshot.attachments, next.attachments],
    ["template_fingerprint", snapshot.template_fingerprint, next.template_fingerprint], ["renderer_version", snapshot.renderer_version, next.renderer_version],
    ["source_lineage_hash", snapshot.source_lineage_hash, next.source_lineage_hash], ["authorization_evidence_hash", snapshot.authorization_evidence_hash, next.authorization_evidence_hash],
    ["claim_bundle_fingerprint", snapshot.claim_bundle_fingerprint, next.claim_bundle_fingerprint],
  ]
  const oldClaimIds = snapshot.used_claim_ids ?? []
  const additions = next.used_claim_ids.filter((id) => !oldClaimIds.includes(id)).sort()
  const removals = oldClaimIds.filter((id) => !next.used_claim_ids.includes(id)).sort()
  const materialChangedFields = comparisons.filter(([, oldValue, newValue]) => !canonicalDeepEqual(oldValue, newValue)).map(([field]) => field)
  if (!materialChangedFields.length && !additions.length && !removals.length) return null
  const identity = [
    ["intent_fingerprint", snapshot.intent_fingerprint, next.intent_fingerprint],
    ["feedback_fingerprint", snapshot.feedback_fingerprint, next.feedback_fingerprint],
    ["review_history_fingerprint", snapshot.review_history_fingerprint, next.review_history_fingerprint],
  ]
  const changedFields = [...materialChangedFields, ...identity.filter(([, oldValue, newValue]) => oldValue !== newValue).map(([field]) => field)].sort()
  const bindingValues = new Map([
    ["audience_hash", [snapshot.audience_hash, next.audience_hash]],
    ["schedule_constraint_hash", [snapshot.schedule_constraint_hash, next.schedule_constraint_hash]],
    ["attachment_hashes", [semanticHash(snakeToCamel(snapshot.attachments)), semanticHash(snakeToCamel(next.attachments))]],
    ["template_fingerprint", [snapshot.template_fingerprint, next.template_fingerprint]],
    ["renderer_version", [semanticHash(snapshot.renderer_version), semanticHash(next.renderer_version)]],
    ["source_lineage_hash", [snapshot.source_lineage_hash, next.source_lineage_hash]],
    ["authorization_evidence_hash", [snapshot.authorization_evidence_hash, next.authorization_evidence_hash]],
    ["claim_bundle_fingerprint", [snapshot.claim_bundle_fingerprint, next.claim_bundle_fingerprint]],
    ...identity.map(([field, oldValue, newValue]) => [field, [oldValue, newValue]]),
  ])
  const changedBindingHashes = changedFields.filter((field) => bindingValues.has(field)).map((field) => {
    const [oldHash, newHash] = bindingValues.get(field)
    return { field, old_hash: oldHash, new_hash: newHash }
  })
  return {
    material: true,
    changed_fields: changedFields,
    old_content_fingerprint: predecessor.content_fingerprint,
    new_content_fingerprint: next.content_fingerprint,
    changed_binding_hashes: changedBindingHashes,
    claim_additions: additions,
    claim_removals: removals,
    invalidated_review_ids: (history.reviews ?? []).map((review) => review.review_id).sort(),
  }
}

function nextPublicContentVersion(version) {
  const digits = typeof version === "string" ? /^content\/([1-9][0-9]*)$/.exec(version)?.[1] : undefined
  return digits ? `content/${(BigInt(digits) + 1n).toString()}` : null
}

function publicRevisionSnapshot(artifact) {
  return {
    channel: artifact.channel,
    language: artifact.language,
    subject: artifact.subject,
    body: artifact.body,
    render_blocks: artifact.render_blocks,
    used_claim_ids: (artifact.used_claims ?? []).map(({ id }) => id).sort(),
    audience_hash: artifact.audience?.audience_hash,
    schedule_constraint_hash: artifact.schedule_constraint_hash,
    attachments: artifact.attachments,
    template_fingerprint: artifact.template?.fingerprint,
    renderer_version: artifact.renderer_version,
    source_lineage_hash: semanticHash(snakeToCamel(artifact.source_lineage)),
    authorization_evidence_hash: semanticHash(snakeToCamel(artifact.authorization_evidence_ids)),
    claim_bundle_fingerprint: artifact.claim_bundle_ref?.fingerprint,
    intent_fingerprint: artifact.intent_ref?.fingerprint,
    feedback_fingerprint: artifact.revision_binding?.feedback?.fingerprint ?? semanticHash(null),
    review_history_fingerprint: artifact.revision_binding?.review_history_fingerprint ?? semanticHash(null),
  }
}

function parseTrustedRevisionInput(input) {
  const predecessor = input?.data?.predecessor
  const feedback = input?.data?.feedback
  const reviewHistory = input?.data?.review_history
  if (!validateZhibiContentArtifact(predecessor) || !validateZhibiRevisionFeedback(feedback) || !validateZhibiReviewHistory(reviewHistory)) return null
  return { predecessor, feedback, reviewHistory }
}

function canonicalDeepEqual(left, right) {
  return JSON.stringify(sortSemantic(snakeToCamel(left))) === JSON.stringify(sortSemantic(snakeToCamel(right)))
}

function canonicalEvidenceSetEqual(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return false
  const byId = (a, b) => {
    const leftId = typeof a?.id === "string" ? a.id : ""
    const rightId = typeof b?.id === "string" ? b.id : ""
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
  }
  return canonicalDeepEqual([...left].sort(byId), [...right].sort(byId))
}

function validateRevisionPredecessorReceipt(artifact, trustedInput) {
  const predecessor = trustedInput?.predecessor
  const publishedPredecessor = artifact.revision_receipt?.predecessor_artifact
  const snapshot = artifact.revision_receipt?.predecessor_snapshot
  const ref = artifact.predecessor_ref
  if (!predecessor || !publishedPredecessor || !snapshot || !ref || !canonicalDeepEqual(publishedPredecessor, predecessor)) return false
  const expectedContentFingerprint = computeZhibiPublicContentFingerprint(predecessor)
  const expectedNativeFingerprint = computeZhibiPublicNativeFingerprint(predecessor)
  const expectedSnapshot = publicRevisionSnapshot(predecessor)
  const expectedSnapshotFingerprint = semanticHash(snakeToCamel(expectedSnapshot))
  return predecessor.content_fingerprint === expectedContentFingerprint
    && predecessor.native_fingerprint === expectedNativeFingerprint
    && predecessor.artifact_id === `content:${expectedNativeFingerprint}`
    && predecessor.tenant_id === artifact.tenant_id
    && predecessor.logical_content_id === artifact.logical_content_id
    && ref.artifact_id === predecessor.artifact_id
    && ref.content_version === predecessor.content_version
    && ref.native_fingerprint === expectedNativeFingerprint
    && ref.content_fingerprint === expectedContentFingerprint
    && ref.subject_fingerprint === semanticHash(predecessor.subject ?? "")
    && ref.snapshot_fingerprint === expectedSnapshotFingerprint
    && ref.intent_fingerprint === predecessor.intent_ref?.fingerprint
    && ref.feedback_fingerprint === (predecessor.revision_binding?.feedback?.fingerprint ?? semanticHash(null))
    && ref.review_history_fingerprint === (predecessor.revision_binding?.review_history_fingerprint ?? semanticHash(null))
    && JSON.stringify(sortSemantic(snakeToCamel(snapshot))) === JSON.stringify(sortSemantic(snakeToCamel(expectedSnapshot)))
}

function validateRevisionReceipt(artifact, trustedInput) {
  const receipt = artifact.revision_receipt
  const snapshot = receipt?.predecessor_snapshot
  const history = trustedInput?.reviewHistory
  if (!snapshot || !history || !validateRevisionPredecessorReceipt(artifact, trustedInput)
    || !canonicalDeepEqual(receipt?.review_history, history)
    || !canonicalDeepEqual(artifact.revision_binding?.feedback, trustedInput?.feedback)) return false
  const { fingerprint: historyFingerprint, ...historyBody } = history
  if (historyFingerprint !== semanticHash(snakeToCamel(historyBody))
    || historyFingerprint !== artifact.revision_binding?.review_history_fingerprint
    || history.tenant_id !== artifact.tenant_id
    || history.predecessor_artifact_id !== artifact.predecessor_ref?.artifact_id
    || (history.reviews ?? []).some((review) => review.content_native_fingerprint !== artifact.predecessor_ref?.native_fingerprint)) return false

  const comparisons = [
    ["channel", snapshot.channel, artifact.channel], ["language", snapshot.language, artifact.language], ["subject", snapshot.subject, artifact.subject], ["body", snapshot.body, artifact.body],
    ["render_blocks", snapshot.render_blocks, artifact.render_blocks], ["audience_hash", snapshot.audience_hash, artifact.audience?.audience_hash],
    ["schedule_constraint_hash", snapshot.schedule_constraint_hash, artifact.schedule_constraint_hash], ["attachment_hashes", snapshot.attachments, artifact.attachments],
    ["template_fingerprint", snapshot.template_fingerprint, artifact.template?.fingerprint], ["renderer_version", snapshot.renderer_version, artifact.renderer_version],
    ["source_lineage_hash", snapshot.source_lineage_hash, semanticHash(snakeToCamel(artifact.source_lineage))],
    ["authorization_evidence_hash", snapshot.authorization_evidence_hash, semanticHash(snakeToCamel(artifact.authorization_evidence_ids))],
    ["claim_bundle_fingerprint", snapshot.claim_bundle_fingerprint, artifact.claim_bundle_ref?.fingerprint],
  ]
  const oldClaimIds = snapshot.used_claim_ids ?? []
  const newClaimIds = (artifact.used_claims ?? []).map((claim) => claim.id)
  const additions = newClaimIds.filter((id) => !oldClaimIds.includes(id)).sort()
  const removals = oldClaimIds.filter((id) => !newClaimIds.includes(id)).sort()
  const identity = [
    ["intent_fingerprint", snapshot.intent_fingerprint, artifact.intent_ref?.fingerprint],
    ["feedback_fingerprint", snapshot.feedback_fingerprint, artifact.revision_binding?.feedback?.fingerprint],
    ["review_history_fingerprint", snapshot.review_history_fingerprint, historyFingerprint],
  ]
  const materialChangedFields = comparisons.filter(([, oldValue, newValue]) => JSON.stringify(sortSemantic(snakeToCamel(oldValue))) !== JSON.stringify(sortSemantic(snakeToCamel(newValue)))).map(([field]) => field)
  if (!materialChangedFields.length && !additions.length && !removals.length) return false
  const changedFields = [...materialChangedFields, ...identity.filter(([, oldValue, newValue]) => oldValue !== newValue).map(([field]) => field)].sort()
  const bindingValues = new Map([
    ["audience_hash", [snapshot.audience_hash, artifact.audience?.audience_hash]],
    ["schedule_constraint_hash", [snapshot.schedule_constraint_hash, artifact.schedule_constraint_hash]],
    ["attachment_hashes", [semanticHash(snakeToCamel(snapshot.attachments)), semanticHash(snakeToCamel(artifact.attachments))]],
    ["template_fingerprint", [snapshot.template_fingerprint, artifact.template?.fingerprint]],
    ["renderer_version", [semanticHash(snapshot.renderer_version), semanticHash(artifact.renderer_version)]],
    ["source_lineage_hash", [snapshot.source_lineage_hash, semanticHash(snakeToCamel(artifact.source_lineage))]],
    ["authorization_evidence_hash", [snapshot.authorization_evidence_hash, semanticHash(snakeToCamel(artifact.authorization_evidence_ids))]],
    ["claim_bundle_fingerprint", [snapshot.claim_bundle_fingerprint, artifact.claim_bundle_ref?.fingerprint]],
    ...identity.map(([field, oldValue, newValue]) => [field, [oldValue, newValue]]),
  ])
  const changedBindingHashes = changedFields.filter((field) => bindingValues.has(field)).map((field) => {
    const [oldHash, newHash] = bindingValues.get(field)
    return { field, old_hash: oldHash, new_hash: newHash }
  })
  const actual = artifact.structural_diff
  const equalSet = (left, right) => JSON.stringify([...left].sort()) === JSON.stringify([...right].sort())
  return actual?.material === true
    && equalSet(changedFields, actual.changed_fields ?? [])
    && actual.old_content_fingerprint === artifact.predecessor_ref?.content_fingerprint
    && actual.new_content_fingerprint === artifact.content_fingerprint
    && JSON.stringify(sortSemantic(snakeToCamel(changedBindingHashes))) === JSON.stringify(sortSemantic(snakeToCamel(actual.changed_binding_hashes ?? [])))
    && equalSet(additions, actual.claim_additions ?? [])
    && equalSet(removals, actual.claim_removals ?? [])
    && equalSet((history.reviews ?? []).map((review) => review.review_id), actual.invalidated_review_ids ?? [])
}

function semanticHash(value) {
  return createHash("sha256").update(JSON.stringify(sortSemantic(value))).digest("hex")
}

const ZHIBI_SET_KEYS = new Set(["authorizationEvidenceIds", "audienceEvidenceIds", "channelEvidenceIds", "scheduleEvidenceIds", "templateEvidenceIds", "attachmentEvidenceIds", "predecessorEvidenceIds", "reviewHistoryEvidenceIds", "reviewHistoryReviewIds", "evidenceIds", "citationIds", "claimIds", "sourceArtifactIds", "attachments", "attachmentHashes", "sourceArtifacts", "sourceLineage", "claims", "usedClaims", "reasons", "reviews", "riskSignals", "reviewIds", "claimAdditions", "claimRemovals", "invalidatedReviewIds", "changedBindingHashes"])

function snakeToCamel(value) {
  if (Array.isArray(value)) return value.map(snakeToCamel)
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key.replace(/_([a-z])/g, (_match, letter) => letter.toUpperCase()),
    snakeToCamel(item),
  ]))
}

function sortSemantic(value, parentKey = "") {
  if (Array.isArray(value)) {
    const items = value.map((item) => sortSemantic(item))
    return ZHIBI_SET_KEYS.has(parentKey) ? items.sort((left, right) => {
      const a = JSON.stringify(left)
      const b = JSON.stringify(right)
      return a < b ? -1 : a > b ? 1 : 0
    }) : items
  }
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortSemantic(value[key], key)]))
}

function canReach(graph, starts, goal) {
  const queue = [...starts]
  const visited = new Set()
  while (queue.length > 0) {
    const current = queue.shift()
    if (goal(current)) return true
    if (visited.has(current)) continue
    visited.add(current)
    queue.push(...(graph.get(current) ?? []))
  }
  return false
}

export async function validateAgentContracts({ root = packageRoot } = {}) {
  const contractsRoot = path.join(root, "contracts")
  const agentsRoot = path.join(root, "agents")
  const sharedSchemaFiles = (await readdir(contractsRoot))
    .filter((name) => name.endsWith(".schema.json"))
    .sort()
  const sharedSchemas = await Promise.all(sharedSchemaFiles.map((name) => json(path.join(contractsRoot, name))))
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  registerAivoyaKeywords(ajv)
  for (const schema of sharedSchemas) {
    if (!ajv.validateSchema(schema)) fail("INVALID_SHARED_SCHEMA", formatAjvErrors(ajv.errors))
    ajv.addSchema(schema)
  }

  const registry = await json(path.join(contractsRoot, "tool-registry.json"))
  const toolIds = new Set(registry.tools?.map((tool) => tool.id))
  if (toolIds.size !== registry.tools?.length) fail("DUPLICATE_TOOL", "tool-registry.json")

  const agentIds = await directories(agentsRoot)
  const agents = new Map()
  const skills = new Map()
  let fixtureCount = 0

  for (const agentId of agentIds) {
    const agentFile = path.join(agentsRoot, agentId, "AGENT.md")
    const metadata = await markdownMetadata(agentFile)
    requireString(metadata, "id", agentFile)
    requireString(metadata, "display_name", agentFile)
    requireString(metadata, "version", agentFile)
    requireStringList(metadata, "skills", agentFile)
    requireStringList(metadata, "allowed_tool_families", agentFile)
    if (metadata.schema_version !== 1 || metadata.id !== agentId) fail("INVALID_AGENT_ID", agentFile)
    if (metadata.skills.length !== 3) fail("INVALID_AGENT_SKILL_COUNT", agentId)
    agents.set(agentId, metadata)

    const skillRoot = path.join(agentsRoot, agentId, "skills")
    for (const skillName of await directories(skillRoot)) {
      const skillId = `${agentId}/${skillName}`
      const skillFile = path.join(skillRoot, skillName, "SKILL.md")
      const skill = await markdownMetadata(skillFile)
      for (const key of ["name", "description", "agent_id", "version", "risk_level", "side_effect", "input_schema", "output_schema"]) {
        requireString(skill, key, skillFile)
      }
      for (const key of ["allowed_tools", "handoffs"]) requireStringList(skill, key, skillFile)
      if (skill.schema_version !== 1 || skill.name !== skillName || skill.agent_id !== agentId) {
        fail("INVALID_SKILL_ID", skillId)
      }
      if (!Number.isInteger(skill.stage) || skill.stage < 1 || skill.stage > 7) fail("INVALID_STAGE", skillId)
      if (skills.has(skillId)) fail("DUPLICATE_SKILL", skillId)
      for (const tool of skill.allowed_tools) {
        if (!toolIds.has(tool)) fail("UNKNOWN_TOOL", `${skillId}: ${tool}`)
      }
      if (skill.side_effect === "external" && skillId !== "feishu/execute-channel-send") {
        fail("EXTERNAL_SIDE_EFFECT_OWNER", skillId)
      }
      if (skillId === "feishu/execute-channel-send" && skill.requires_human_approval !== true) {
        fail("SEND_APPROVAL_REQUIRED", skillId)
      }

      const inputSchema = await json(path.join(skillRoot, skillName, skill.input_schema))
      const outputSchema = await json(path.join(skillRoot, skillName, skill.output_schema))
      let validateInput
      let validateOutput
      try {
        validateInput = ajv.compile(inputSchema)
        validateOutput = ajv.compile(outputSchema)
      } catch (error) {
        fail("INVALID_SKILL_SCHEMA", `${skillId}: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (!validateInput || !validateOutput) fail("INVALID_SKILL_SCHEMA", skillId)

      const fixtureRoot = path.join(skillRoot, skillName, "fixtures")
      const fixtureFiles = (await readdir(fixtureRoot)).filter((name) => name.endsWith(".json")).sort()
      if (fixtureFiles.join(",") !== "stop.json,success.json") fail("INVALID_FIXTURE_SET", skillId)
      let zhibiInputFixtureRoot
      if (skillId.startsWith("zhibi/")) {
        zhibiInputFixtureRoot = path.join(fixtureRoot, "inputs")
        const inputFixtureFiles = (await readdir(zhibiInputFixtureRoot)).filter((name) => name.endsWith(".json")).sort()
        if (inputFixtureFiles.join(",") !== fixtureFiles.join(",")) fail("INVALID_ZHIBI_INPUT_FIXTURE_SET", skillId)
      }
      for (const fixtureFile of fixtureFiles) {
        fixtureCount += 1
        const fixture = await json(path.join(fixtureRoot, fixtureFile))
        const normalizedInput = zhibiInputFixtureRoot ? await json(path.join(zhibiInputFixtureRoot, fixtureFile)) : undefined
        if (normalizedInput && !validateInput(normalizedInput)) {
          fail("INPUT_FIXTURE_SCHEMA_INVALID", `${skillId}/${fixtureFile}: ${formatAjvErrors(validateInput.errors)}`)
        }
        if (normalizedInput) {
          const inputSemanticIssues = validateZhibiInputSemantics(skillId, normalizedInput)
          if (inputSemanticIssues.length > 0) fail("INPUT_FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${inputSemanticIssues.join("; ")}`)
        }
        if (!validateOutput(fixture)) {
          fail("FIXTURE_SCHEMA_INVALID", `${skillId}/${fixtureFile}: ${formatAjvErrors(validateOutput.errors)}`)
        }
        if (skillId.startsWith("guanlan/")) {
          const semanticIssues = validateGuanlanOutputSemantics(skillId, fixture)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
        }
        if (skillId.startsWith("zhibi/")) {
          const semanticIssues = validateZhibiOutputSemantics(skillId, fixture, normalizedInput)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
        }
        if (fixture.skill_id !== skillId) fail("FIXTURE_SKILL_MISMATCH", `${skillId}/${fixtureFile}`)
        if (fixtureFile === "success.json" && fixture.status !== "completed") fail("INVALID_SUCCESS_FIXTURE", skillId)
        if (fixtureFile === "stop.json" && fixture.status !== "stopped") fail("INVALID_STOP_FIXTURE", skillId)
      }
      skills.set(skillId, skill)
    }
  }

  for (const [agentId, agent] of agents) {
    const actual = [...skills.keys()].filter((skillId) => skillId.startsWith(`${agentId}/`)).map((skillId) => skillId.split("/")[1]).sort()
    const declared = [...agent.skills].sort()
    if (JSON.stringify(actual) !== JSON.stringify(declared)) fail("AGENT_SKILL_MISMATCH", agentId)
  }

  for (const [skillId, skill] of skills) {
    for (const handoff of skill.handoffs) {
      if (!skills.has(handoff)) fail("UNKNOWN_HANDOFF", `${skillId}: ${handoff}`)
    }
  }

  const stageSet = new Set([...skills.values()].map((skill) => skill.stage))
  if ([...expectedStages].some((stage) => !stageSet.has(stage))) fail("MISSING_WORKFLOW_STAGE", [...stageSet].join(","))
  const graph = new Map([...skills].map(([skillId, skill]) => [skillId, skill.handoffs]))
  const stageOne = [...skills].filter(([, skill]) => skill.stage === 1).map(([skillId]) => skillId)
  const stageSevenIds = new Set([...skills].filter(([, skill]) => skill.stage === 7).map(([skillId]) => skillId))
  if (!canReach(graph, stageOne, (skillId) => stageSevenIds.has(skillId))) fail("INCOMPLETE_FORWARD_LOOP", "stage 1 cannot reach stage 7")
  if (!canReach(graph, stageSevenIds, (skillId) => skills.get(skillId)?.stage === 1)) fail("INCOMPLETE_FEEDBACK_LOOP", "stage 7 cannot reach stage 1")

  return { agentCount: agents.size, skillCount: skills.size, fixtureCount, sharedSchemaCount: sharedSchemas.length }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  validateAgentContracts()
    .then((result) => process.stdout.write(`Validated ${result.agentCount} agents, ${result.skillCount} skills, and ${result.fixtureCount} fixtures.\n`))
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      process.exitCode = 1
    })
}
