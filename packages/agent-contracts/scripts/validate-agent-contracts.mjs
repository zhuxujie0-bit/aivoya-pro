import { readFileSync } from "node:fs"
import { readFile, readdir } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { isDeepStrictEqual } from "node:util"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"
import { parse as parseYaml } from "yaml"

import { registerAivoyaKeywords } from "./ajv-keywords.mjs"

import {
  canonicalizeQualificationV21Input,
  qualificationV21InputSchema,
} from "@aivoya/contracts"

import {
  createTrustedActionPreflightReceipt,
  fromActionPreflightManifest,
  fromShouhengEvidenceRefManifest,
  fromTrustedActionPreflightReceiptManifest,
  shouhengCanonicalHash,
  toActionPreflightManifest,
  toTrustedActionPreflightReceiptManifest,
} from "../../contracts/dist/index.js"
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const expectedStages = new Set([1, 2, 3, 4, 5, 6, 7])
const LIEYING_MODEL_VERSION = "qualification-v2.1/2.1.0"
const LIEYING_MODEL_FINGERPRINT = "83a8e56d3168bd2067486ff22a71e98b246b63daa2d1508bad03c2a382556be7"
const ZHIYIN_MODEL_VERSION = LIEYING_MODEL_VERSION
const ZHIYIN_MODEL_FINGERPRINT = LIEYING_MODEL_FINGERPRINT
const SHA256_PATTERN = /^[a-f0-9]{64}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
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
  for (const [refName, ref] of refs) {
    if (typeof ref.entity_id === "string" && ref.entity_id !== ref.product_id) {
      issues.push(`entity_id lineage mismatch: ${refName}`)
    }
  }
  const profileRef = input.data.profile_ref
  if (profileRef && profileRef.version !== input.context.product_profile_version) issues.push("product_profile_version lineage mismatch")
  if (profileRef && input.context.product_profile_fingerprint && profileRef.fingerprint !== input.context.product_profile_fingerprint) {
    issues.push("product_profile_fingerprint lineage mismatch")
  }
  const declaredEvidenceIds = new Set((input.evidence_refs ?? []).map((ref) => ref.id))
  const unresolvedEvidence = (input.data.evidence_refs ?? []).filter((id) => !declaredEvidenceIds.has(id))
  if (unresolvedEvidence.length > 0) issues.push(`unresolved evidence_refs: ${[...new Set(unresolvedEvidence)].join(",")}`)
  if (skillId === "guanlan/design-buyer-search" || skillId === "guanlan/monitor-market-signals") {
    const envelopeRefs = Array.isArray(input.evidence_refs) ? input.evidence_refs : []
    const envelopeSeen = new Map()
    for (const ref of envelopeRefs) {
      const existing = envelopeSeen.get(ref.id)
      if (existing !== undefined) {
        issues.push(isDeepStrictEqual(existing, ref)
          ? `duplicate envelope evidence id: ${ref.id}`
          : `duplicate envelope evidence content mismatch: ${ref.id}`)
      } else {
        envelopeSeen.set(ref.id, ref)
      }
      if (ref.tenant_id !== input.context.tenant_id) {
        issues.push(`cross-tenant envelope evidence: ${ref.id}`)
      }
      if (typeof ref.reference_kind !== "string") issues.push(`missing reference_kind: ${ref.id}`)
    }

    const referencedIds = []
    const collectIds = (label, values) => {
      if (!Array.isArray(values)) return
      const seen = new Set()
      for (const id of values) {
        if (seen.has(id)) issues.push(`duplicate ${label} evidence id: ${id}`)
        seen.add(id)
        referencedIds.push(id)
      }
    }
    collectIds("input", input.data.evidence_refs)
    collectIds("market_evidence", (input.data.market_evidence ?? []).map((entry) => entry.id))
    if (skillId === "guanlan/monitor-market-signals") {
      for (const signal of input.data.signals ?? []) collectIds(`signal ${signal.id}`, signal.evidence_refs)
    }

    const referencedSet = new Set(referencedIds)
    const missing = [...referencedSet].filter((id) => !envelopeSeen.has(id))
    if (missing.length > 0) issues.push(`missing envelope evidence_refs: ${missing.join(",")}`)
    const extra = [...envelopeSeen.keys()].filter((id) => !referencedSet.has(id))
    if (extra.length > 0) issues.push(`extra envelope evidence_refs: ${extra.join(",")}`)
  }
  if (skillId === "guanlan/monitor-market-signals") {
    const brief = input.data.market_brief_ref
    const strategy = input.data.search_strategy_ref
    if (brief && strategy && (
      strategy.version === brief.version ||
      strategy.fingerprint === brief.fingerprint
    )) {
      issues.push("market brief and strategy identities must remain distinct")
    }
  }
  return issues
}

export function validateGuanlanOutputSemantics(skillId, output, normalizedInput) {
  if (!skillId.startsWith("guanlan/") || !output?.data) return []
  const issues = []
  const strictEvidenceBoundary = skillId === "guanlan/design-buyer-search"
    || skillId === "guanlan/monitor-market-signals"
  const expectedTenantId = strictEvidenceBoundary ? normalizedInput?.context?.tenant_id : undefined
  if (strictEvidenceBoundary && typeof expectedTenantId !== "string") {
    issues.push("paired normalized input required for output tenant scope")
  }
  const monitorPayload = skillId === "guanlan/monitor-market-signals"
    ? output.data.proposal ?? output.data
    : output.data
  const payloadTenantId = skillId === "guanlan/design-buyer-search" && output.status === "completed"
    ? output.data.tenant_id
    : skillId === "guanlan/monitor-market-signals" && output.status === "needs_review"
      ? monitorPayload.tenant_id
      : undefined
  if (typeof expectedTenantId === "string" && payloadTenantId !== undefined && payloadTenantId !== expectedTenantId) {
    issues.push("output payload tenant_id does not match paired input")
  }
  const envelopeRefs = Array.isArray(output.evidence_refs) ? output.evidence_refs : []
  if (strictEvidenceBoundary) {
    const dataEvidenceRefs = []
    const visitDataEvidenceRefs = (value) => {
      if (!value || typeof value !== "object") return
      if (!Array.isArray(value) && typeof value.id === "string" && (
        Object.hasOwn(value, "reference_kind")
        || (Object.hasOwn(value, "source_type") && Object.hasOwn(value, "source_id") && Object.hasOwn(value, "claim"))
      )) {
        dataEvidenceRefs.push(value)
      }
      for (const nested of Array.isArray(value) ? value : Object.values(value)) visitDataEvidenceRefs(nested)
    }
    visitDataEvidenceRefs(output.data)
    for (const ref of [...envelopeRefs, ...dataEvidenceRefs]) {
      if (typeof expectedTenantId === "string" && ref.tenant_id !== expectedTenantId) {
        issues.push(`cross-tenant output evidence: ${ref.id}`)
      }
    }
  }
  if ((output.status === "stopped" || output.status === "failed") && skillId !== "guanlan/research-target-market") {
    if ((output.next_handoffs ?? []).length > 0 || (output.evidence_refs ?? []).length > 0) {
      issues.push("terminal stopped/failed results must not carry evidence or handoffs")
    }
    return issues
  }
  const envelopeById = new Map()
  if (strictEvidenceBoundary) {
    const observedTenants = new Set()
    for (const ref of envelopeRefs) {
      const existing = envelopeById.get(ref.id)
      if (existing !== undefined) {
        issues.push(isDeepStrictEqual(existing, ref)
          ? `duplicate output evidence id: ${ref.id}`
          : `duplicate output evidence content mismatch: ${ref.id}`)
      } else {
        envelopeById.set(ref.id, ref)
      }
      if (typeof ref.tenant_id !== "string") issues.push(`missing output evidence tenant_id: ${ref.id}`)
      else observedTenants.add(ref.tenant_id)
      if (typeof ref.reference_kind !== "string") issues.push(`missing output evidence reference_kind: ${ref.id}`)
    }
    if (observedTenants.size > 1) issues.push("output evidence_refs must belong to one tenant")
  } else {
    for (const ref of envelopeRefs) {
      if (!envelopeById.has(ref.id)) envelopeById.set(ref.id, ref)
    }
  }
  if (skillId === "guanlan/design-buyer-search" && output.status === "needs_review" && output.data.kind !== "strategy_review") {
    issues.push("design needs_review must use strategy_review data")
  }
  if (skillId === "guanlan/design-buyer-search" && output.status === "completed") {
    if (output.data.artifact_type !== "buyer_search_strategy" && output.data.kind !== "strategy") {
      issues.push("design completed must carry a buyer search strategy")
    }
    if (JSON.stringify(output.next_handoffs ?? []) !== JSON.stringify(["lieying/discover-buyers"])) {
      issues.push("design completed must carry the exact lieying/discover-buyers handoff")
    }
  }
  if (skillId === "guanlan/design-buyer-search" && output.status === "needs_review" && (output.next_handoffs ?? []).length > 0) {
    issues.push("design needs_review must not carry handoffs")
  }
  if (skillId === "guanlan/monitor-market-signals" && output.status === "completed") {
    if (output.data.kind !== "no_material_change" || output.data.proposal !== null) {
      issues.push("monitor completed must be no_material_change without a proposal")
    }
    if ((output.next_handoffs ?? []).length > 0) issues.push("no_material_change must not carry handoffs")
  }
  if (skillId === "guanlan/monitor-market-signals" && output.status === "needs_review") {
    if (output.data.kind !== "market_signal_change_proposal") issues.push("monitor needs_review must carry a change proposal")
    if (JSON.stringify(output.next_handoffs ?? []) !== JSON.stringify(["guanlan/design-buyer-search", "fupan/propose-recalibration"])) {
      issues.push("monitor material change must carry the two accepted handoff intents")
    }
  }
  const freshness = monitorPayload.freshness
  if (freshness?.observed_from && freshness?.observed_to && freshness.observed_from > freshness.observed_to) issues.push("observed_from must not be after observed_to")
  if (skillId === "guanlan/monitor-market-signals" && Array.isArray(monitorPayload.affected_artifacts)) {
    const declaredVersions = new Set([
      monitorPayload.product_profile_version,
      monitorPayload.market_brief_version,
      monitorPayload.search_strategy_version,
    ])
    const undeclared = [...new Set(monitorPayload.affected_artifacts)].filter((version) => !declaredVersions.has(version))
    if (undeclared.length > 0) issues.push(`affected_artifacts reference undeclared versions: ${undeclared.join(",")}`)
  }
  const envelopeEvidenceIds = new Set(envelopeById.keys())
  const referencedIds = []
  if (Array.isArray(monitorPayload.evidence_refs)) referencedIds.push(...monitorPayload.evidence_refs)
  for (const collectionName of ["timing_hypotheses", "constraints", "assumptions"]) {
    for (const item of monitorPayload[collectionName] ?? []) referencedIds.push(...(item.evidence_refs ?? []))
  }
  const unresolved = [...new Set(referencedIds)].filter((id) => !envelopeEvidenceIds.has(id))
  if (unresolved.length > 0) issues.push(`unresolved evidence_refs: ${unresolved.join(",")}`)
  const requiresExactClosure = (skillId === "guanlan/design-buyer-search" && output.status === "completed")
    || (skillId === "guanlan/monitor-market-signals" && output.status === "needs_review")
  if (requiresExactClosure) {
    const referencedSet = new Set(referencedIds)
    const extra = [...envelopeEvidenceIds].filter((id) => !referencedSet.has(id))
    if (extra.length > 0) issues.push(`extra output evidence_refs outside exact closure: ${extra.join(",")}`)
  }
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

const LIEYING_COMPONENT_KEYS = [
  "provider_identifiers",
  "name_agreement",
  "domain_agreement",
  "phone_agreement",
  "address_agreement",
  "geography_agreement",
  "operating_status",
  "website_ownership",
  "business_category",
]

function deeplyEqual(left, right) {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => deeplyEqual(value, right[index]))
  }
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key) => Object.hasOwn(right, key) && deeplyEqual(left[key], right[key]))
}

function stableCanonicalValue(value) {
  if (Array.isArray(value)) return value.map(stableCanonicalValue)
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableCanonicalValue(value[key])]))
  }
  return value
}

function computeCanonicalFingerprint(value) {
  return createHash("sha256").update(JSON.stringify(stableCanonicalValue(value)), "utf8").digest("hex")
}

function authoritativeQualificationInputFingerprint(input, issues, label) {
  if (!input || typeof input !== "object") {
    issues.push(`${label} canonical input is missing`)
    return null
  }
  const parsed = qualificationV21InputSchema.safeParse(input)
  if (!parsed.success) {
    issues.push(`${label} canonical input does not satisfy the authoritative V2.1 input schema`)
    return null
  }
  try {
    return computeCanonicalFingerprint(canonicalizeQualificationV21Input(parsed.data))
  } catch (error) {
    issues.push(`${label} authoritative V2.1 canonicalizer rejected canonical input: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

function duplicateIds(values) {
  const seen = new Set()
  const duplicates = new Set()
  for (const value of values ?? []) {
    if (seen.has(value)) duplicates.add(value)
    seen.add(value)
  }
  return [...duplicates]
}

function validateLieyingEvaluationEvidence(evaluation, envelopeEvidenceIds, label, issues) {
  if (!evaluation || typeof evaluation !== "object") return
  for (const [field, values] of [
    ["supportingEvidenceIds", evaluation.supportingEvidenceIds],
    ["ignoredEvidenceIds", evaluation.ignoredEvidenceIds],
  ]) {
    const duplicates = duplicateIds(values)
    if (duplicates.length > 0) issues.push(`duplicate ${label} ${field}: ${duplicates.join(",")}`)
    for (const id of values ?? []) {
      if (!envelopeEvidenceIds.has(id)) issues.push(`unresolved ${label} ${field} id: ${id}`)
    }
  }
  const components = evaluation.components ?? []
  const componentKeys = components.map((component) => component?.key)
  if (JSON.stringify(componentKeys) !== JSON.stringify(LIEYING_COMPONENT_KEYS)) {
    issues.push(`${label} components must use the fixed nine keys in order`)
  }
  for (const component of components) {
    const refs = component?.evidenceRefs ?? []
    const refDuplicates = duplicateIds(refs)
    if (refDuplicates.length > 0) issues.push(`duplicate ${label} component evidence id: ${refDuplicates.join(",")}`)
    for (const id of refs) {
      if (!envelopeEvidenceIds.has(id)) {
        issues.push(label === "top-level evaluation"
          ? `unresolved component evidence id (${label}): ${id}`
          : `unresolved ${label} evidence id: ${id}`)
      }
    }
    const ignored = component?.ignoredEvidence ?? []
    const ignoredDuplicates = duplicateIds(ignored.map((entry) => entry?.id))
    if (ignoredDuplicates.length > 0) issues.push(`duplicate ${label} component ignored evidence id: ${ignoredDuplicates.join(",")}`)
    for (const entry of ignored) {
      if (!envelopeEvidenceIds.has(entry?.id)) issues.push(`unresolved ${label} component ignored evidence id: ${entry?.id}`)
    }
  }
  for (const gap of evaluation.evidenceGaps ?? []) {
    const refs = gap?.evidenceRefs ?? []
    const duplicates = duplicateIds(refs)
    if (duplicates.length > 0) issues.push(`duplicate ${label} gap evidence id: ${duplicates.join(",")}`)
    for (const id of refs) {
      if (!envelopeEvidenceIds.has(id)) issues.push(`unresolved ${label} gap evidence id: ${id}`)
    }
  }
  for (const conflict of evaluation.conflicts ?? []) {
    const ids = conflict?.evidenceIds ?? []
    const duplicates = duplicateIds(ids)
    if (duplicates.length > 0) issues.push(`duplicate ${label} conflict evidence id: ${duplicates.join(",")}`)
    for (const id of ids) {
      if (!envelopeEvidenceIds.has(id)) issues.push(`unresolved ${label} conflict evidence id: ${id}`)
    }
  }
  for (const fact of evaluation.unmappedFacts ?? []) {
    const refs = fact?.evidenceRefs ?? []
    const duplicates = duplicateIds(refs)
    if (duplicates.length > 0) issues.push(`duplicate ${label} unmapped fact evidence id: ${duplicates.join(",")}`)
    for (const id of refs) {
      if (!envelopeEvidenceIds.has(id)) issues.push(`unresolved ${label} unmapped fact evidence id: ${id}`)
    }
  }
}

export function validateLieyingVerifyOutputSemantics(skillId, output) {
  if (skillId !== "lieying/verify-company-identity") return []
  const issues = []
  const envelopeEvidenceRefs = output?.evidence_refs ?? []
  const duplicateEnvelopeIds = duplicateIds(envelopeEvidenceRefs.map((ref) => ref.id))
  if (duplicateEnvelopeIds.length > 0) issues.push(`duplicate envelope evidence id: ${duplicateEnvelopeIds.join(",")}`)
  const evidenceIds = new Set(envelopeEvidenceRefs.map((ref) => ref.id))
  const data = output?.data
  if (!data || typeof data !== "object") return ["data must be an object"]
  if (output.status === "completed" || output.status === "needs_review") {
    if (envelopeEvidenceRefs.length === 0) issues.push("successful verification must project evidence")
    if (output.status === "completed" && JSON.stringify(output.next_handoffs ?? []) !== JSON.stringify(["lieying/enrich-buyer-contacts"])) {
      issues.push("completed verification requires the enrich-buyer-contacts output intent")
    }
    if (output.status === "needs_review" && (output.next_handoffs ?? []).length > 0) {
      issues.push("review verification cannot hand off")
    }
    const artifact = output.status === "completed" ? data.artifact : data.reviewArtifact
    const artifactEvidenceValues = artifact?.evidenceIds ?? []
    const duplicateArtifactIds = duplicateIds(artifactEvidenceValues)
    if (duplicateArtifactIds.length > 0) issues.push(`duplicate artifact evidence id: ${duplicateArtifactIds.join(",")}`)
    if (artifactEvidenceValues.length === 0) issues.push("successful verification artifact must project evidence")
    const artifactEvidenceIds = new Set(artifactEvidenceValues)
    const evaluation = data.evaluation
    if (!UUID_PATTERN.test(artifact?.tenantId ?? "")) issues.push("artifact tenant identity must be a UUID")
    if (artifact?.artifactType !== (output.status === "completed" ? "verified_company_identity" : "company_identity_review")) {
      issues.push("artifact type does not match verification state")
    }
    if (artifact?.schemaVersion !== (output.status === "completed" ? "verified-company-identity/v1" : "company-identity-review/v1")) {
      issues.push("artifact schema version does not match verification state")
    }
    if (artifact?.scoringModelVersion !== LIEYING_MODEL_VERSION) issues.push("artifact scoring model version mismatch")
    if (artifact?.scoringModelFingerprint !== LIEYING_MODEL_FINGERPRINT) issues.push("artifact scoring model fingerprint mismatch")
    for (const [label, value] of [
      ["artifact fingerprint", artifact?.fingerprint],
      ["artifact content fingerprint", artifact?.contentFingerprint],
      ["candidate fingerprint", data.candidateFingerprint],
      ["artifact candidate fingerprint", artifact?.candidateFingerprint],
    ]) {
      if (typeof value !== "string" || !SHA256_PATTERN.test(value)) issues.push(`${label} must be a lowercase SHA-256 fingerprint`)
    }
    if (artifact && typeof artifact === "object") {
      const contentPayload = { ...artifact }
      for (const identityField of ["artifactId", "artifactType", "schemaVersion", "version", "fingerprint", "contentFingerprint", "tenantId", "entityId"]) {
        delete contentPayload[identityField]
      }
      const recomputed = computeCanonicalFingerprint(contentPayload)
      if (artifact.fingerprint !== recomputed || artifact.contentFingerprint !== recomputed) {
        issues.push("artifact fingerprints do not match canonical content")
      }
    }
    const evidenceTenants = new Set(envelopeEvidenceRefs.map((ref) => ref.tenant_id).filter((tenantId) => typeof tenantId === "string"))
    if (evidenceTenants.size > 0 && (evidenceTenants.size !== 1 || !evidenceTenants.has(artifact?.tenantId))) {
      issues.push("artifact and envelope tenant identity mismatch")
    }
    if (artifact?.candidateId !== data.candidateId) issues.push("artifact candidate identity mismatch")
    if (artifact?.candidateFingerprint !== data.candidateFingerprint) issues.push("artifact candidate fingerprint mismatch")
    if (output.status === "completed" && artifact?.resolvedCompanyId !== data.resolvedCompanyId) issues.push("verified artifact resolved company mismatch")
    if (output.status === "completed" && artifact?.entityId !== data.resolvedCompanyId) issues.push("verified artifact entity mismatch")
    if (output.status === "needs_review" && artifact?.entityId !== data.candidateId) issues.push("review artifact entity must remain the Candidate")
    if (artifact?.evaluation && !deeplyEqual(artifact.evaluation, evaluation)) {
      issues.push("artifact evaluation must match top-level evaluation")
    }
    if (data.identityStrength !== evaluation?.identityStrength) issues.push("top-level evaluation score mismatch")
    if (data.evidenceCoverage !== evaluation?.evidenceCoverage) issues.push("top-level evaluation coverage mismatch")
    if (data.evidenceConfidence !== evaluation?.evidenceConfidence) issues.push("top-level evaluation confidence mismatch")
    for (const id of artifactEvidenceValues) {
      if (!evidenceIds.has(id)) issues.push(`unresolved artifact evidence id: ${id}`)
    }
    validateLieyingEvaluationEvidence(evaluation, evidenceIds, "top-level evaluation", issues)
    validateLieyingEvaluationEvidence(artifact?.evaluation, evidenceIds, "artifact evaluation", issues)
    if (artifactEvidenceIds.size !== evidenceIds.size || [...artifactEvidenceIds].some((id) => !evidenceIds.has(id))) {
      issues.push("artifact and envelope evidence closure mismatch")
    }
  }
  if (output.status === "stopped" || output.status === "failed") {
    if ((output.evidence_refs ?? []).length > 0) issues.push("stopped and failed verification cannot project evidence")
    if ((output.next_handoffs ?? []).length > 0) issues.push("stopped and failed verification cannot hand off")
    if (Object.keys(data).some((key) => !["reasonCode", "summary"].includes(key))) issues.push("terminal verification data cannot carry identity artifacts")
  }
  return issues
}

export function validateLieyingVerifyInputSemantics(skillId, input) {
  if (skillId !== "lieying/verify-company-identity") return []
  const ids = input?.data?.candidate_artifact?.raw_evidence_ids
  if (!Array.isArray(ids) || ids.length === 0) return ["candidate raw_evidence_ids must be non-empty"]
  if (new Set(ids).size !== ids.length) return ["candidate raw_evidence_ids must be unique"]
  const sorted = [...ids].sort()
  const issues = ids.some((id, index) => id !== sorted[index])
    ? ["candidate raw_evidence_ids must be sorted by UTF-16 code units"]
    : []
  const declaredEvidenceIds = (input?.evidence_refs ?? []).map((ref) => ref.id)
  if (new Set(declaredEvidenceIds).size !== declaredEvidenceIds.length) issues.push("input evidence_refs must be unique")
  const declaredSorted = [...declaredEvidenceIds].sort()
  if (JSON.stringify(declaredSorted) !== JSON.stringify(sorted)) issues.push("candidate raw_evidence_ids must exactly close input evidence_refs")
  const tenantId = input?.data?.candidate_artifact?.tenant_id
  if (tenantId) {
    const tenantById = new Map((input.evidence_refs ?? []).map((ref) => [ref.id, ref.tenant_id]))
    if ([...new Set(tenantById.values())].some((refTenantId) => refTenantId !== tenantId)) {
      issues.push("candidate and input evidence tenant lineage mismatch")
    }
  }
  return issues
}

const ZHIYIN_SCORE_SKILL_ID = "zhiyin/score-buyer-opportunity"
const ZHIYIN_QUALIFY_SKILL_ID = "zhiyin/qualify-buyer"
const ZHIYIN_SCORE_STOPPED_REASONS = new Set(["no_usable_current_evidence", "critical_evidence_stale"])
const ZHIYIN_QUALIFY_STOPPED_REASONS = new Set(["score_as_of_not_applicable", "score_profile_not_applicable"])
const ZHIYIN_EVALUATOR_DECISION_BINDING_SCHEMA_VERSION = "qualification-v2.1/decision-binding/v1"
const ZHIYIN_IDENTITY_FIELDS = new Set([
  "artifactId", "artifactType", "schemaVersion", "version", "fingerprint",
  "contentFingerprint", "tenantId", "entityId",
])

function sortedUtf16(values) {
  return [...values].sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
}

function sameSortedIds(left, right) {
  const a = sortedUtf16(left)
  const b = sortedUtf16(right)
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function artifactContent(artifact) {
  const content = { ...artifact }
  for (const field of ZHIYIN_IDENTITY_FIELDS) delete content[field]
  return content
}

function normalizeInstant(value) {
  const timestamp = Date.parse(value ?? "")
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null
}

function refValue(ref, snake, camel = snake) {
  return ref?.[snake] ?? ref?.[camel]
}

function pushSelfBindingIssue(artifact, prefix, label, issues) {
  if (!artifact || typeof artifact !== "object") {
    issues.push(`${label} artifact is missing`)
    return
  }
  const recomputed = computeCanonicalFingerprint(artifactContent(artifact))
  if (artifact.fingerprint !== recomputed || artifact.contentFingerprint !== recomputed) {
    issues.push(`${label} fingerprints do not match canonical content`)
  }
  if (artifact.artifactId !== `${prefix}:${recomputed}`) {
    issues.push(`${label} artifact id does not bind canonical content`)
  }
}

function collectSignalEvidenceIds(signals) {
  const ids = []
  const walk = (value) => {
    if (Array.isArray(value)) {
      value.forEach(walk)
      return
    }
    if (!value || typeof value !== "object") return
    for (const [key, nested] of Object.entries(value)) {
      if (key === "evidenceIds" || key === "evidenceRefs" || key === "inputEvidenceIds") {
        if (Array.isArray(nested)) ids.push(...nested)
      } else {
        walk(nested)
      }
    }
  }
  walk(signals)
  return ids
}

function collectBuyerEvidenceKeys(buyer) {
  const keys = []
  const walk = (value) => {
    if (Array.isArray(value)) {
      value.forEach(walk)
      return
    }
    if (!value || typeof value !== "object") return
    for (const [key, nested] of Object.entries(value)) {
      if (key === "evidenceKeys" && Array.isArray(nested)) keys.push(...nested)
      else if (key === "evidenceKey" && typeof nested === "string") keys.push(nested)
      else walk(nested)
    }
  }
  walk(buyer)
  return keys
}

function validateFutureEvidence(evidence, asOf, issues, label = "evidence") {
  const asOfMs = Date.parse(asOf ?? "")
  for (const entry of evidence ?? []) {
    for (const field of ["capturedAt", "observedAt"]) {
      const value = entry?.[field] ?? entry?.[field === "capturedAt" ? "captured_at" : "observed_at"]
      if (value && Date.parse(value) > asOfMs) {
        issues.push(`${label} ${entry.id ?? "<unknown>"} has future ${field}`)
      }
    }
  }
}

function normalizePublicEvidenceRef(ref) {
  if (!ref || typeof ref !== "object") return null
  const normalized = {
    id: ref.id,
    tenantId: ref.tenant_id ?? ref.tenantId,
    referenceKind: ref.reference_kind ?? ref.referenceKind,
    sourceType: ref.source_type ?? ref.sourceType,
    sourceId: ref.source_id ?? ref.sourceId,
    claim: ref.claim,
    capturedAt: ref.captured_at ?? ref.capturedAt,
    confidence: ref.confidence,
  }
  // `critical` is optional on Foundation AgentEvidenceRef. Preserve its
  // presence exactly: omitted and explicit false are distinct evidence bytes.
  if (Object.hasOwn(ref, "critical")) normalized.critical = ref.critical
  for (const [key, value] of [
    ["observedAt", ref.observed_at ?? ref.observedAt],
    ["expiresAt", ref.expires_at ?? ref.expiresAt],
  ]) {
    if (value !== undefined) normalized[key] = value
  }
  return normalized
}

// The canonical input stores a reduced evidence descriptor.  This explicit
// mapping is only for closure comparison; every Foundation AgentEvidenceRef
// field remains present and is compared without flattening reference kind.
function foundationEvidenceRefForCanonicalEvidence(entry) {
  const expected = {
    id: entry.id,
    tenantId: entry.tenantId,
    referenceKind: entry.referenceKind === "canonical" ? "canonical_external" : "legacy_scoped",
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    claim: entry.claim,
    capturedAt: entry.capturedAt,
    ...(entry.observedAt !== undefined ? { observedAt: entry.observedAt } : {}),
    ...(entry.expiresAt !== undefined ? { expiresAt: entry.expiresAt } : {}),
    confidence: entry.confidence,
  }
  if (Object.hasOwn(entry, "critical")) expected.critical = entry.critical
  return expected
}

function validateEvidenceByteClosure(canonicalEvidence, envelopeEvidenceRefs, issues, label) {
  const byId = new Map((envelopeEvidenceRefs ?? []).map((ref) => [ref?.id, normalizePublicEvidenceRef(ref)]))
  for (const entry of canonicalEvidence ?? []) {
    const actual = byId.get(entry?.id)
    const expected = foundationEvidenceRefForCanonicalEvidence(entry)
    if (!actual || !deeplyEqual(actual, expected)) {
      issues.push(`${label} evidence ${entry?.id ?? "<unknown>"} does not match the full AgentEvidenceRef bytes`)
    }
  }
}

function validateScoreBindingReceipt(source, receipt, artifact, issues) {
  if (!source || typeof source !== "object") {
    issues.push("qualification source score identity is missing")
    return
  }
  if (!receipt || typeof receipt !== "object") {
    issues.push("qualification score binding receipt is missing")
    return
  }
  const receiptContent = { ...receipt }
  for (const field of ["receiptId", "schemaVersion", "fingerprint"]) delete receiptContent[field]
  const receiptFingerprint = computeCanonicalFingerprint(receiptContent)
  if (receipt.schemaVersion !== "zhiyin-score-binding-receipt/v1"
    || receipt.fingerprint !== receiptFingerprint
    || receipt.receiptId !== `zhiyin-score-binding-receipt:${receiptFingerprint}`) {
    issues.push("qualification score binding receipt fingerprint/id does not bind canonical content")
  }
  if (source.artifactId !== artifact.sourceScore?.artifactId
    || source.artifactType !== "buyer_opportunity_score"
    || source.schemaVersion !== "buyer-opportunity-score/v1"
    || source.version !== ZHIYIN_MODEL_VERSION
    || source.contentFingerprint !== source.fingerprint
    || source.tenantId !== artifact.tenantId
    || source.entityId !== artifact.entityId) {
    issues.push("qualification source score identity is invalid")
  }
  if (!deeplyEqual(receipt.sourceScore, source)) {
    issues.push("qualification score binding receipt does not preserve the original score artifact identity")
  }
  const expectedSourceScoreFingerprint = computeCanonicalFingerprint({
    ...(receipt.scoreProjection ?? {}),
    evaluatorDecisionBinding: receipt.evaluatorDecisionBinding,
    canonicalInput: receipt.canonicalInput,
    upstream: receipt.upstream,
    evidenceIds: receipt.evidenceIds,
  })
  if (source.artifactId !== `zhiyin-score:${expectedSourceScoreFingerprint}`
    || source.fingerprint !== expectedSourceScoreFingerprint
    || source.contentFingerprint !== expectedSourceScoreFingerprint) {
    issues.push("qualification source score identity does not bind canonical score receipt content")
  }
  for (const [field, label] of [
    ["canonicalInput", "canonical input"],
    ["scoreProjection", "score projection"],
    ["evaluatorDecisionBinding", "evaluator decision binding"],
    ["evidenceIds", "evidence closure"],
  ]) {
    if (!deeplyEqual(receipt[field], artifact[field])) {
      issues.push(`qualification score binding receipt ${label} does not match qualification artifact`)
    }
  }
  if (!sameSortedIds(receipt.evidenceIds ?? [], artifact.evidenceIds ?? [])) {
    issues.push("qualification score binding receipt evidence closure does not match qualification artifact")
  }
}

function validateScoreArtifactSemantics(artifact, envelopeEvidenceRefs, issues) {
  pushSelfBindingIssue(artifact, "zhiyin-score", "score artifact", issues)
  if (!artifact || typeof artifact !== "object") return
  if (artifact.version !== ZHIYIN_MODEL_VERSION || artifact.scoringModelVersion !== ZHIYIN_MODEL_VERSION) {
    issues.push("score model version mismatch")
  }
  if (artifact.scoringModelFingerprint !== ZHIYIN_MODEL_FINGERPRINT) issues.push("score model fingerprint mismatch")
  const decisionBinding = artifact.evaluatorDecisionBinding
  if (!decisionBinding || typeof decisionBinding !== "object") {
    issues.push("score evaluator decision binding is missing")
  } else {
    if (decisionBinding.schemaVersion !== ZHIYIN_EVALUATOR_DECISION_BINDING_SCHEMA_VERSION) issues.push("score evaluator decision binding schema mismatch")
    if (!new Set(["completed", "needs_review"]).has(decisionBinding.status)) issues.push("score evaluator decision binding status is invalid")
    if (!SHA256_PATTERN.test(decisionBinding.fingerprint ?? "")) issues.push("score evaluator decision binding fingerprint is invalid")
    if (decisionBinding.evaluatorInputFingerprint !== artifact.inputFingerprint) issues.push("score evaluator decision binding input mismatch")
  }
  const input = artifact.canonicalInput
  if (!input || typeof input !== "object") {
    issues.push("score canonical input is missing")
    return
  }
  if (artifact.tenantId !== input.tenantId || artifact.entityId !== input.companyId) issues.push("score scope does not bind canonical input")
  if (artifact.evaluatedAt !== input.evaluatedAt) issues.push("score evaluatedAt does not bind canonical input")
  if (artifact.productQualificationProfileVersion !== input.productQualificationProfileVersion
    || artifact.productQualificationProfileFingerprint !== input.productQualificationProfileFingerprint) {
    issues.push("score profile binding does not bind canonical input")
  }
  const inputEvidenceIds = (input.evidence ?? []).map((entry) => entry.id)
  if (!sameSortedIds(artifact.evidenceIds ?? [], inputEvidenceIds)) issues.push("score artifact and canonical input evidence closure mismatch")
  const envelopeIds = (envelopeEvidenceRefs ?? []).map((ref) => ref.id)
  if (new Set(envelopeIds).size !== envelopeIds.length) issues.push("duplicate score envelope evidence id")
  if (!sameSortedIds(envelopeIds, artifact.evidenceIds ?? [])) issues.push("score artifact and envelope evidence closure mismatch")
  validateEvidenceByteClosure(input.evidence, envelopeEvidenceRefs, issues, "score")
  const closed = new Set(artifact.evidenceIds ?? [])
  for (const id of collectSignalEvidenceIds(input.signals)) {
    if (!closed.has(id)) issues.push(`unresolved score signal evidence id: ${id}`)
  }
  for (const id of artifact.supportingEvidenceRefs ?? []) {
    if (!closed.has(id)) issues.push(`unresolved score supporting evidence id: ${id}`)
  }
  for (const entry of artifact.ignoredEvidence ?? []) {
    if (entry.reason !== "MISSING_REFERENCE" && !closed.has(entry.id)) issues.push(`unresolved score ignored evidence id: ${entry.id}`)
  }
  validateFutureEvidence(input.evidence, input.evaluatedAt, issues, "score evidence")
  const profileRef = artifact.upstream?.profileRef
  const identityRef = artifact.upstream?.companyIdentityRef
  if (!profileRef || profileRef.tenantId !== input.tenantId || profileRef.entityId !== input.productId
    || profileRef.version !== input.productQualificationProfileVersion
    || profileRef.fingerprint !== input.productQualificationProfileFingerprint) {
    issues.push("score profile upstream reference mismatch")
  }
  if (profileRef?.effectiveAt && normalizeInstant(profileRef.effectiveAt) > normalizeInstant(input.evaluatedAt)) {
    issues.push("score profile upstream effectiveAt is newer than the canonical input as-of")
  }
  if (!identityRef || identityRef.tenantId !== input.tenantId || identityRef.entityId !== input.companyId) {
    issues.push("score company identity upstream reference mismatch")
  }
  if (identityRef?.evaluatedAt && normalizeInstant(identityRef.evaluatedAt) > normalizeInstant(input.evaluatedAt)) {
    issues.push("score company identity upstream evaluatedAt is newer than the canonical input as-of")
  }
  const authoritativeInputFingerprint = authoritativeQualificationInputFingerprint(input, issues, "score")
  if (authoritativeInputFingerprint) {
    if (artifact.inputFingerprint !== authoritativeInputFingerprint) {
      issues.push("score authoritative input fingerprint mismatch")
    }
    if (decisionBinding?.evaluatorInputFingerprint !== authoritativeInputFingerprint) {
      issues.push("score decision binding authoritative input fingerprint mismatch")
    }
  }
}

function expectedZhiyinHandoffsForDecision(decision) {
  if (decision === "REJECTED") return []
  if (decision === "QUALIFIED_COMPANY") return ["lieying/enrich-buyer-contacts", "zhiyin/form-value-hypothesis"]
  if (["NURTURE", "OUTREACH_READY", "PRIORITY"].includes(decision)) return ["zhiyin/form-value-hypothesis"]
  return []
}

function expectedZhiyinEnrichmentHandoffs(result) {
  const identity = (result?.evidenceGaps ?? []).some((gap) => gap.pillar === "companyIdentity")
    || (result?.conflicts ?? []).some((conflict) => conflict.resolution !== "visible")
  const contact = (result?.evidenceGaps ?? []).some((gap) => gap.pillar === "contactConfidence")
  return sortedUtf16([
    ...(identity ? ["lieying/verify-company-identity"] : []),
    ...(contact ? ["lieying/enrich-buyer-contacts"] : []),
  ])
}

function validateZhiyinTerminalEnvelope(output, reasons, label) {
  const issues = []
  const data = output?.data
  if (!data || typeof data !== "object") return [`${label} data must be an object`]
  if (output.status === "failed" && !output.error) issues.push(`${label} failed output requires an error`)
  if (output.status !== "failed" && output.error) issues.push(`${label} non-failed output cannot carry an error`)
  if (output.status === "stopped" || output.status === "failed") {
    if ((output.evidence_refs ?? []).length > 0) issues.push(`${label} stopped and failed cannot project evidence`)
    if ((output.next_handoffs ?? []).length > 0) issues.push(`${label} stopped and failed cannot hand off`)
    if (Object.keys(data).some((key) => !["reasonCode", "summary"].includes(key))) issues.push(`${label} terminal data cannot carry artifacts`)
    if (output.status === "stopped" && !reasons.has(data.reasonCode)) issues.push(`${label} stopped reasonCode is invalid`)
  }
  return issues
}

export function validateZhiyinScoreOutputSemantics(skillId, output) {
  if (skillId !== ZHIYIN_SCORE_SKILL_ID) return []
  const issues = validateZhiyinTerminalEnvelope(output, ZHIYIN_SCORE_STOPPED_REASONS, "score")
  if (output?.status === "completed" || output?.status === "needs_review") {
    const artifact = output.data?.artifact
    if (!artifact) return [...issues, "successful score output requires an artifact"]
    if ((output.evidence_refs ?? []).length === 0) issues.push("successful score output must project evidence")
    validateScoreArtifactSemantics(artifact, output.evidence_refs, issues)
    if (artifact.evaluatorDecisionBinding?.status !== output.status) {
      issues.push("score output status does not match evaluator decision binding")
    }
    if (output.status === "completed" && JSON.stringify(output.next_handoffs ?? []) !== JSON.stringify(["zhiyin/qualify-buyer"])) {
      issues.push("completed score output requires only qualify-buyer intent")
    }
    if (output.status === "needs_review") {
      const expected = expectedZhiyinEnrichmentHandoffs(artifact)
      if (!sameSortedIds(output.next_handoffs ?? [], expected)) issues.push("needs_review score handoffs do not match enrichment gaps")
    }
  }
  return issues
}

export function validateZhiyinQualifyOutputSemantics(skillId, output) {
  if (skillId !== ZHIYIN_QUALIFY_SKILL_ID) return []
  const issues = validateZhiyinTerminalEnvelope(output, ZHIYIN_QUALIFY_STOPPED_REASONS, "qualify")
  if (output?.status === "completed" || output?.status === "needs_review") {
    const artifact = output.data?.artifact
    if (!artifact) return [...issues, "successful qualify output requires an artifact"]
    if ((output.evidence_refs ?? []).length === 0) issues.push("successful qualify output must project evidence")
    pushSelfBindingIssue(artifact, "zhiyin-qualification", "qualification", issues)
    if (artifact.version !== ZHIYIN_MODEL_VERSION) issues.push("qualification model version mismatch")
    const envelopeIds = (output.evidence_refs ?? []).map((ref) => ref.id)
    if (new Set(envelopeIds).size !== envelopeIds.length) issues.push("duplicate qualification envelope evidence id")
    if (!sameSortedIds(envelopeIds, artifact.evidenceIds ?? [])) issues.push("qualification artifact and envelope evidence closure mismatch")
    validateEvidenceByteClosure(artifact.canonicalInput?.evidence, output.evidence_refs, issues, "qualification")
    const closed = new Set(artifact.evidenceIds ?? [])
    for (const id of artifact.result?.supportingEvidenceRefs ?? []) if (!closed.has(id)) issues.push(`unresolved qualification supporting evidence id: ${id}`)
    for (const entry of artifact.result?.ignoredEvidence ?? []) if (entry.reason !== "MISSING_REFERENCE" && !closed.has(entry.id)) issues.push(`unresolved qualification ignored evidence id: ${entry.id}`)
    const decision = artifact.result?.decision
    if (output.status === "completed" && decision === "NEEDS_ENRICHMENT") issues.push("completed qualification cannot carry NEEDS_ENRICHMENT")
    if (output.status === "needs_review" && decision !== "NEEDS_ENRICHMENT") issues.push("needs_review qualification requires NEEDS_ENRICHMENT")
    const expected = output.status === "completed" ? expectedZhiyinHandoffsForDecision(decision) : expectedZhiyinEnrichmentHandoffs(artifact.result)
    if (!sameSortedIds(output.next_handoffs ?? [], expected)) issues.push("qualification handoffs do not match adopted decision")
    const source = artifact.sourceScore
    const receipt = artifact.scoreBindingReceipt
    validateScoreBindingReceipt(source, receipt, artifact, issues)
    if (artifact.result?.scoringModelFingerprint !== ZHIYIN_MODEL_FINGERPRINT) issues.push("qualification model fingerprint mismatch")
    const input = artifact.canonicalInput
    if (input && (artifact.tenantId !== input.tenantId || artifact.entityId !== input.companyId)) {
      issues.push("qualification canonical input scope mismatch")
    }
    if (input && receipt?.upstream) {
      const profileRef = receipt.upstream.profileRef
      const identityRef = receipt.upstream.companyIdentityRef
      if (!profileRef || profileRef.tenantId !== input.tenantId || profileRef.entityId !== input.productId
        || profileRef.version !== input.productQualificationProfileVersion
        || profileRef.fingerprint !== input.productQualificationProfileFingerprint) {
        issues.push("qualification profile upstream reference mismatch")
      }
      if (profileRef?.effectiveAt && normalizeInstant(profileRef.effectiveAt) > normalizeInstant(input.evaluatedAt)) {
        issues.push("qualification profile upstream effectiveAt is newer than canonical input as-of")
      }
      if (!identityRef || identityRef.tenantId !== input.tenantId || identityRef.entityId !== input.companyId) {
        issues.push("qualification company identity upstream reference mismatch")
      }
      if (identityRef?.evaluatedAt && normalizeInstant(identityRef.evaluatedAt) > normalizeInstant(input.evaluatedAt)) {
        issues.push("qualification company identity upstream evaluatedAt is newer than canonical input as-of")
      }
    }
    const authoritativeInputFingerprint = authoritativeQualificationInputFingerprint(input, issues, "qualification")
    if (authoritativeInputFingerprint) {
      if (artifact.result?.inputFingerprint !== authoritativeInputFingerprint) {
        issues.push("qualification authoritative input fingerprint mismatch")
      }
      if (artifact.scoreProjection?.inputFingerprint !== authoritativeInputFingerprint) {
        issues.push("qualification score projection authoritative input fingerprint mismatch")
      }
      if (artifact.evaluatorDecisionBinding?.evaluatorInputFingerprint !== authoritativeInputFingerprint) {
        issues.push("qualification decision binding authoritative input fingerprint mismatch")
      }
      if (receipt?.scoreProjection?.inputFingerprint !== authoritativeInputFingerprint) {
        issues.push("qualification score binding receipt authoritative input fingerprint mismatch")
      }
      if (receipt?.evaluatorDecisionBinding?.evaluatorInputFingerprint !== authoritativeInputFingerprint) {
        issues.push("qualification score binding receipt decision binding authoritative input fingerprint mismatch")
      }
    }
  }
  return issues
}

export function validateZhiyinScoreInputSemantics(skillId, input) {
  if (skillId !== ZHIYIN_SCORE_SKILL_ID) return []
  const issues = []
  const data = input?.data
  const context = input?.context
  if (!data || !context) return ["score input context/data are required"]
  const qualification = data.qualification_input
  const profileRef = data.profile_ref
  const profileArtifact = data.profile_artifact
  const identityRef = data.company_identity_ref
  const identityArtifact = data.company_identity_artifact
  const buyer = data.buyer
  const sourceEvidence = data.source_evidence
  const envelope = input.evidence_refs ?? []
  const inputEvidence = qualification?.evidence ?? []
  const inputIds = inputEvidence.map((entry) => entry.id)
  if (new Set(inputIds).size !== inputIds.length) issues.push("score input evaluator evidence ids must be unique")
  if (!sameSortedIds(inputIds, envelope.map((ref) => ref.id))) issues.push("score input evidence closure mismatch")
  validateEvidenceByteClosure(inputEvidence, envelope, issues, "score input")
  if (envelope.some((ref) => ref.tenant_id !== context.tenant_id)) issues.push("score input evidence tenant mismatch")
  if (qualification?.tenantId !== context.tenant_id || qualification?.companyId !== refValue(identityRef, "entity_id", "entityId")) issues.push("score input scope mismatch")
  if (!buyer || !Array.isArray(sourceEvidence) || sourceEvidence.length === 0) {
    issues.push("score input raw buyer and source evidence are required for judgement derivation")
  } else {
    if (buyer.tenantId !== context.tenant_id || buyer.company?.id !== qualification?.companyId) {
      issues.push("score input raw buyer scope mismatch")
    }
    const sourceKeys = sourceEvidence.map((entry) => entry?.key)
    if (new Set(sourceKeys).size !== sourceKeys.length) issues.push("score input source evidence keys must be unique")
    if (sourceEvidence.some((entry) => entry?.tenantId !== context.tenant_id)) issues.push("score input source evidence tenant mismatch")
    const declaredKeys = new Set(sourceKeys)
    for (const key of collectBuyerEvidenceKeys(buyer)) {
      if (!declaredKeys.has(key)) issues.push(`score input unresolved raw evidence key: ${key}`)
    }
  }
  if (!context.as_of) issues.push("score input context as-of is required")
  else if (normalizeInstant(context.as_of) !== normalizeInstant(qualification?.evaluatedAt)) issues.push("score input context as-of does not bind qualification evaluatedAt")
  if (!context.product_profile_version) issues.push("score input context profile version is required")
  else if (context.product_profile_version !== qualification?.productQualificationProfileVersion
    || context.product_profile_version !== refValue(profileRef, "version")) issues.push("score input context profile version does not bind qualification/profile reference")
  if (!context.product_profile_fingerprint) issues.push("score input context profile fingerprint is required")
  else if (context.product_profile_fingerprint !== qualification?.productQualificationProfileFingerprint
    || context.product_profile_fingerprint !== refValue(profileRef, "fingerprint")) issues.push("score input context profile fingerprint does not bind qualification/profile reference")
  validateFutureEvidence(inputEvidence, qualification?.evaluatedAt, issues, "score input evidence")
  validateFutureEvidence(envelope, context.as_of ?? qualification?.evaluatedAt, issues, "score input envelope evidence")
  if (profileRef && profileArtifact) {
    if (!profileArtifact.profile || typeof profileArtifact.profile !== "object" || Array.isArray(profileArtifact.profile)) {
      issues.push("score input profile artifact must contain the derivation profile")
    }
    if (refValue(profileRef, "tenant_id", "tenantId") !== context.tenant_id
      || refValue(profileRef, "entity_id", "entityId") !== qualification?.productId
      || refValue(profileRef, "version") !== qualification?.productQualificationProfileVersion
      || refValue(profileRef, "fingerprint") !== qualification?.productQualificationProfileFingerprint) {
      issues.push("score input profile reference identity mismatch")
    }
    if (profileArtifact.tenantId !== refValue(profileRef, "tenant_id", "tenantId")
      || profileArtifact.productId !== refValue(profileRef, "entity_id", "entityId")
      || profileArtifact.profileVersion !== refValue(profileRef, "version")
      || profileArtifact.profileFingerprint !== refValue(profileRef, "fingerprint")) {
      issues.push("score input profile artifact identity mismatch")
    }
    if (refValue(profileRef, "content_fingerprint", "contentFingerprint") !== computeCanonicalFingerprint(profileArtifact)) issues.push("score input profile content fingerprint mismatch")
    const profileAsOf = context.as_of ?? qualification?.evaluatedAt
    if (profileArtifact.effectiveAt && profileAsOf && normalizeInstant(profileArtifact.effectiveAt) > normalizeInstant(profileAsOf)) {
      issues.push("score input Xiwei profile effectiveAt is newer than invocation as-of")
    }
    if (refValue(profileRef, "effective_at", "effectiveAt") && profileArtifact.effectiveAt
      && normalizeInstant(refValue(profileRef, "effective_at", "effectiveAt")) !== normalizeInstant(profileArtifact.effectiveAt)) {
      issues.push("score input profile effectiveAt reference mismatch")
    }
  } else {
    issues.push("score input profile reference and artifact are required")
  }
  if (identityRef && identityArtifact) {
    const identityFingerprint = computeCanonicalFingerprint(artifactContent(identityArtifact))
    if (identityArtifact.fingerprint !== identityFingerprint || identityArtifact.contentFingerprint !== identityFingerprint) issues.push("score input company identity native fingerprint mismatch")
    const identityMappings = [
      ["artifact_id", "artifactId"], ["artifact_type", "artifactType"], ["schema_version", "schemaVersion"],
      ["version", "version"], ["fingerprint", "fingerprint"], ["content_fingerprint", "contentFingerprint"],
      ["tenant_id", "tenantId"], ["entity_id", "entityId"],
    ]
    for (const [snake, camel] of identityMappings) {
      if (refValue(identityRef, snake, camel) !== identityArtifact[camel]) issues.push("score input company identity reference mismatch")
    }
    if (identityArtifact.tenantId !== context.tenant_id
      || identityArtifact.entityId !== qualification?.companyId
      || identityArtifact.resolvedCompanyId !== qualification?.companyId
      || refValue(identityRef, "tenant_id", "tenantId") !== context.tenant_id
      || refValue(identityRef, "entity_id", "entityId") !== qualification?.companyId) {
      issues.push("score input company identity scope mismatch")
    }
    const closed = new Set(inputIds)
    for (const id of identityArtifact.evidenceIds ?? []) if (!closed.has(id)) issues.push(`score input unresolved identity evidence id: ${id}`)
    const evaluation = identityArtifact.evaluation
    const referencedIdentityEvidenceIds = [
      ...(evaluation?.components ?? []).flatMap((component) => [
        ...(component?.evidenceRefs ?? []),
        ...(component?.ignoredEvidence ?? []).map((entry) => entry?.id),
      ]),
      ...(evaluation?.conflicts ?? []).flatMap((conflict) => conflict?.evidenceIds ?? []),
      ...(evaluation?.evidenceGaps ?? []).flatMap((gap) => gap?.evidenceRefs ?? []),
      ...(evaluation?.supportingEvidenceIds ?? []),
      ...(evaluation?.ignoredEvidenceIds ?? []),
      ...(evaluation?.unmappedFacts ?? []).flatMap((fact) => fact?.evidenceRefs ?? []),
    ]
    for (const id of referencedIdentityEvidenceIds) if (!closed.has(id)) issues.push(`score input unresolved identity evaluation evidence id: ${id}`)
    const identityAsOf = context.as_of ?? qualification?.evaluatedAt
    if (identityArtifact.evaluatedAt && identityAsOf && normalizeInstant(identityArtifact.evaluatedAt) > normalizeInstant(identityAsOf)) {
      issues.push("score input Lieying company identity evaluatedAt is newer than invocation as-of")
    }
    if (refValue(identityRef, "evaluated_at", "evaluatedAt") && identityArtifact.evaluatedAt
      && normalizeInstant(refValue(identityRef, "evaluated_at", "evaluatedAt")) !== normalizeInstant(identityArtifact.evaluatedAt)) {
      issues.push("score input company identity evaluatedAt reference mismatch")
    }
  } else {
    issues.push("score input company identity reference and artifact are required")
  }
  return issues
}

export function validateZhiyinQualifyInputSemantics(skillId, input) {
  if (skillId !== ZHIYIN_QUALIFY_SKILL_ID) return []
  const issues = []
  const score = input?.data?.score_artifact
  if (!score) return ["qualify input score artifact is required"]
  if (score.tenantId !== input?.context?.tenant_id) issues.push("qualify input score tenant mismatch")
  if (!sameSortedIds(score.evidenceIds ?? [], (input.evidence_refs ?? []).map((ref) => ref.id))) issues.push("qualify input evidence closure mismatch")
  validateScoreArtifactSemantics(score, input.evidence_refs, issues)
  return issues
}

const SHOUHENG_CONTROL_KEYS = [
  "CLAIM_VALIDATION", "BUYER_QUALIFICATION", "COMPANY_IDENTITY", "CONTACT_CHANNEL_OWNERSHIP",
  "SUPPRESSION", "UNSUBSCRIBE", "COMPLAINT", "HARD_BOUNCE", "REPLY_STOP", "CONSENT",
  "ACCOUNT_HEALTH", "TRANSPORT_AVAILABILITY", "DAILY_CAP", "QUIET_HOURS", "SCHEDULE",
  "ATTACHMENTS", "AUDIENCE_SCOPE", "CHANNEL_POLICY",
]
const sha256 = /^[a-f0-9]{64}$/u
const forbiddenShouhengKeys = /(?:approval|approved|rejected|revoked|token|send|provider|payload|credential|secret)/iu
function compareUtf16(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}
function isSortedUnique(values) {
  if (!Array.isArray(values)) return false
  for (let index = 1; index < values.length; index += 1) {
    if (typeof values[index - 1] !== "string" || typeof values[index] !== "string" || compareUtf16(values[index - 1], values[index]) >= 0) return false
  }
  return true
}
function isNumberSortedUnique(values) {
  if (!Array.isArray(values)) return false
  for (let index = 1; index < values.length; index += 1) if (values[index - 1] >= values[index]) return false
  return true
}
function attachmentCompositeKey(attachment) {
  return `${attachment.id}\u0000${attachment.version}\u0000${attachment.sha256}`
}
function isAttachmentSortedUnique(values) {
  if (!Array.isArray(values)) return false
  for (let index = 1; index < values.length; index += 1) {
    if (compareUtf16(attachmentCompositeKey(values[index - 1]), attachmentCompositeKey(values[index])) >= 0) return false
  }
  return true
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
  return value
}
function hash(value) {
  return shouhengCanonicalHash(value)
}
function toCamelSchedule(schedule) {
  return {
    kind: schedule.kind,
    ...(schedule.run_at !== undefined ? { runAt: schedule.run_at } : {}),
    ...(schedule.time_zone !== undefined ? { timeZone: schedule.time_zone } : {}),
    ...(schedule.local_time !== undefined ? { localTime: schedule.local_time } : {}),
    ...(schedule.iso_weekdays !== undefined ? { isoWeekdays: schedule.iso_weekdays } : {}),
    ...(schedule.window_start !== undefined ? { windowStart: schedule.window_start } : {}),
    ...(schedule.window_end !== undefined ? { windowEnd: schedule.window_end } : {}),
  }
}
function toCamelSubject(subject) {
  return {
    schemaVersion: subject.schema_version,
    tenantId: subject.tenant_id,
    actionKind: subject.action_kind,
    contentArtifact: {
      artifactId: subject.content_artifact.artifact_id,
      schemaVersion: subject.content_artifact.schema_version,
      version: subject.content_artifact.version,
      contentFingerprint: subject.content_artifact.content_fingerprint,
    },
    audience: { buyerIds: subject.audience.buyer_ids, contactIds: subject.audience.contact_ids },
    audienceHash: subject.audience_hash,
    channel: subject.channel,
    schedule: toCamelSchedule(subject.schedule),
    scheduleHash: subject.schedule_hash,
    attachments: subject.attachments,
    attachmentsHash: subject.attachments_hash,
    idempotencyKeyHash: subject.idempotency_key_hash,
    subjectFingerprint: subject.subject_fingerprint,
  }
}
function toCamelControl(control) {
  const base = { key: control.key, state: control.state }
  if (control.state === "CURRENT") return { ...base, decision: control.decision, evidenceRefs: control.evidence_refs, observedAt: control.observed_at, ...(control.expires_at !== undefined ? { expiresAt: control.expires_at } : {}) }
  if (control.state === "UNKNOWN") return { ...base, evidenceRefs: [], ...(control.reason !== undefined ? { reason: control.reason } : {}) }
  if (control.state === "STALE") return { ...base, evidenceRefs: control.evidence_refs, observedAt: control.observed_at, expiresAt: control.expires_at }
  return { ...base, error: control.error }
}
function toCamelPreflight(preflight) {
  return {
    schemaVersion: preflight.schema_version,
    artifactType: preflight.artifact_type,
    tenantId: preflight.tenant_id,
    subjectFingerprint: preflight.subject_fingerprint,
    status: preflight.status,
    controls: preflight.controls.map(toCamelControl),
    blockedControls: preflight.blocked_controls,
    evidenceRefs: preflight.evidence_refs,
    ...(preflight.summary !== undefined ? { summary: preflight.summary } : {}),
    ...(preflight.error !== undefined ? { error: preflight.error } : {}),
    ...(preflight.risk_policy_version !== undefined ? { riskPolicyVersion: preflight.risk_policy_version } : {}),
    preflightFingerprint: preflight.preflight_fingerprint,
  }
}
function toCamelItem(item) {
  return {
    schemaVersion: item.schema_version,
    artifactType: item.artifact_type,
    id: item.id,
    tenantId: item.tenant_id,
    state: item.state,
    subjectFingerprint: item.subject_fingerprint,
    reviewSubject: toCamelSubject(item.review_subject),
    preflightFingerprint: item.preflight_fingerprint,
    trustedEvaluationFingerprint: item.trusted_evaluation_fingerprint,
    evidenceRefs: item.evidence_refs,
    ...(item.risk_summary !== undefined ? { riskSummary: item.risk_summary } : {}),
    reviewItemFingerprint: item.review_item_fingerprint,
  }
}

function parseTime(value) {
  if (typeof value !== "string") return Number.NaN
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : Number.NaN
}

function isCanonicalAsOf(value) {
  return typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)
    && new Date(value).toISOString() === value
}

function expectedPreflightStatus(preflight) {
  const controls = preflight.controls ?? []
  if (controls.some((control) => control.state === "ERROR")) return "FAILED"
  if (controls.some((control) => control.state !== "CURRENT" || control.decision === "BLOCK")) return "STOPPED"
  if (preflight.risk_policy_version !== undefined) return "NEEDS_REVIEW"
  return "PASSED"
}

function validateSubjectSemantics(subject, issues, pathPrefix = "subject") {
  if (!subject || subject.schema_version !== "review-subject/v1") return
  if (!isSortedUnique(subject.audience?.buyer_ids)) issues.push(`${pathPrefix} buyer_ids must be unique and UTF-16 sorted`)
  if (!isSortedUnique(subject.audience?.contact_ids)) issues.push(`${pathPrefix} contact_ids must be unique and UTF-16 sorted`)
  if (!isAttachmentSortedUnique(subject.attachments)) issues.push(`${pathPrefix} attachments must be unique and composite UTF-16 sorted`)
  if (subject.schedule?.iso_weekdays !== undefined && !isNumberSortedUnique(subject.schedule.iso_weekdays)) issues.push(`${pathPrefix} iso_weekdays must be unique and sorted`)
  if (!sha256.test(subject.subject_fingerprint)) issues.push(`${pathPrefix} fingerprint is invalid`)
  const camelSubject = toCamelSubject(subject)
  if (hash(camelSubject.audience) !== subject.audience_hash) issues.push(`${pathPrefix} audience hash mismatch`)
  if (hash(camelSubject.schedule) !== subject.schedule_hash) issues.push(`${pathPrefix} schedule hash mismatch`)
  if (hash(subject.attachments) !== subject.attachments_hash) issues.push(`${pathPrefix} attachments hash mismatch`)
  if (hash(Object.fromEntries(Object.entries(camelSubject).filter(([key]) => key !== "subjectFingerprint"))) !== subject.subject_fingerprint) issues.push(`${pathPrefix} fingerprint mismatch`)
}

function validateFullEvidenceRefs(refs, tenantId, asOf, issues, pathPrefix = "evidence_refs") {
  if (!Array.isArray(refs)) {
    issues.push(`${pathPrefix} must be a full evidence reference array`)
    return new Map()
  }
  const byId = new Map()
  const ids = refs.map((ref) => ref?.id)
  if (!isSortedUnique(ids)) issues.push(`${pathPrefix} ids must be unique and UTF-16 sorted`)
  const allowedKeys = new Set(["id", "tenant_id", "reference_kind", "source_type", "source_id", "claim", "captured_at", "observed_at", "expires_at", "confidence", "critical"])
  const referenceKinds = new Set(["knowledge_evidence", "canonical_external", "legacy_scoped", "interaction_event", "human_review"])
  const sourceTypes = new Set(["trade", "public_business", "public_web", "contact_provider", "email_verifier", "tenant_document", "human", "interaction_event"])
  for (const [index, ref] of refs.entries()) {
    if (!ref || typeof ref !== "object") {
      issues.push(`${pathPrefix}[${index}] must be a full evidence reference`)
      continue
    }
    if (typeof ref.id !== "string" || ref.id.length === 0) issues.push(`${pathPrefix}[${index}] missing id`)
    const unknown = Object.keys(ref).filter((key) => !allowedKeys.has(key)).sort(compareUtf16)
    if (unknown.length > 0) issues.push(`${pathPrefix}[${index}] contains unknown fields: ${unknown.join(", ")}`)
    if (ref.tenant_id !== tenantId) issues.push(`${pathPrefix}[${index}] tenant mismatch`)
    for (const key of ["source_type", "source_id", "claim", "captured_at"]) {
      if (typeof ref[key] !== "string" || ref[key].length === 0) issues.push(`${pathPrefix}[${index}] missing ${key}`)
    }
    if (typeof ref.confidence !== "number" || ref.confidence < 0 || ref.confidence > 1) issues.push(`${pathPrefix}[${index}] confidence is invalid`)
    if (ref.reference_kind !== undefined && !referenceKinds.has(ref.reference_kind)) issues.push(`${pathPrefix}[${index}] reference_kind is invalid`)
    if (!sourceTypes.has(ref.source_type)) issues.push(`${pathPrefix}[${index}] source_type is invalid`)
    if (ref.observed_at !== undefined && !Number.isFinite(parseTime(ref.observed_at))) issues.push(`${pathPrefix}[${index}] observed_at is invalid`)
    if (ref.expires_at !== undefined && !Number.isFinite(parseTime(ref.expires_at))) issues.push(`${pathPrefix}[${index}] expires_at is invalid`)
    if (ref.critical !== undefined && typeof ref.critical !== "boolean") issues.push(`${pathPrefix}[${index}] critical is invalid`)
    const capturedAt = parseTime(ref.captured_at)
    if (!Number.isFinite(capturedAt)) issues.push(`${pathPrefix}[${index}] captured_at is invalid`)
    const observedAt = ref.observed_at === undefined ? capturedAt : parseTime(ref.observed_at)
    const expiresAt = ref.expires_at === undefined ? Number.POSITIVE_INFINITY : parseTime(ref.expires_at)
    if (Number.isFinite(asOf) && Number.isFinite(capturedAt) && capturedAt > asOf) issues.push(`${pathPrefix}[${index}] is future evidence relative to as_of`)
    if (Number.isFinite(asOf) && Number.isFinite(observedAt) && observedAt > asOf) issues.push(`${pathPrefix}[${index}] observed_at is future evidence relative to as_of`)
    if (Number.isFinite(capturedAt) && Number.isFinite(expiresAt) && expiresAt < capturedAt) issues.push(`${pathPrefix}[${index}] expires before captured_at`)
    if (Number.isFinite(observedAt) && Number.isFinite(expiresAt) && expiresAt < observedAt) issues.push(`${pathPrefix}[${index}] expires before observed_at`)
    if (typeof ref.id === "string") {
      if (byId.has(ref.id)) issues.push(`${pathPrefix} contains duplicate id ${ref.id}`)
      byId.set(ref.id, ref)
    }
  }
  return byId
}

function validateEvidenceRefsExact(expectedRefs, actualRefs, issues, label) {
  if (!Array.isArray(expectedRefs) || !Array.isArray(actualRefs)) {
    issues.push(`${label} requires two full evidence reference arrays`)
    return
  }
  const expectedById = new Map(expectedRefs.filter((ref) => ref && typeof ref.id === "string").map((ref) => [ref.id, ref]))
  const actualById = new Map(actualRefs.filter((ref) => ref && typeof ref.id === "string").map((ref) => [ref.id, ref]))
  for (const [refs, side] of [[expectedRefs, "expected"], [actualRefs, "actual"]]) {
    if (!isSortedUnique(refs.map((ref) => ref?.id))) issues.push(`${label} ${side} evidence ids must be unique and UTF-16 sorted`)
    const seen = new Set()
    for (const ref of refs) {
      if (!ref || typeof ref.id !== "string") continue
      if (seen.has(ref.id)) issues.push(`${label} ${side} evidence contains duplicate id ${ref.id}`)
      seen.add(ref.id)
    }
  }
  const expectedIds = [...expectedById.keys()].sort(compareUtf16)
  const actualIds = [...actualById.keys()].sort(compareUtf16)
  if (JSON.stringify(expectedIds) !== JSON.stringify(actualIds)) {
    issues.push(`${label} evidence id closure mismatch`)
  }
  for (const id of expectedIds) {
    if (!actualById.has(id)) continue
    if (JSON.stringify(canonical(expectedById.get(id))) !== JSON.stringify(canonical(actualById.get(id)))) {
      issues.push(`${label} evidence ${id} must be a full-object exact match`)
    }
  }
}

function validateTrustedReceipt(receipt, issues, contextTenant, contextAsOf, expectedReceiptId) {
  let parsed
  try {
    parsed = fromTrustedActionPreflightReceiptManifest(receipt)
    const canonicalManifest = toTrustedActionPreflightReceiptManifest(parsed)
    if (JSON.stringify(canonical(canonicalManifest)) !== JSON.stringify(canonical(receipt))) {
      issues.push("paired trusted receipt does not exactly round-trip through the canonical contracts adapter")
    }
  } catch (error) {
    issues.push(`paired trusted receipt is invalid: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
  if (typeof expectedReceiptId !== "string" || !/^trusted-evaluation:[a-f0-9]{64}$/u.test(expectedReceiptId)) {
    issues.push("independently paired expected receipt identity is required")
  } else if (parsed.receiptId !== expectedReceiptId) {
    issues.push("paired trusted receipt does not match the independently expected receipt identity")
  }
  if (contextTenant !== undefined && parsed.tenantId !== contextTenant) issues.push("paired trusted preflight tenant does not match outer context")
  if (typeof contextAsOf !== "string" || parsed.asOf !== contextAsOf) issues.push("paired trusted preflight as_of does not exactly match canonical outer context bytes")
  const preflight = receipt.preflight
  validatePreflightAuthority(preflight, issues, {
    outerEvidenceRefs: receipt.evidence_refs,
    contextTenant: parsed.tenantId,
    asOf: parseTime(parsed.asOf),
    requirePassed: true,
  })
  return preflight
}

function validatePreflightAuthority(preflight, issues, {
  outerEvidenceRefs = [],
  contextTenant,
  asOf,
  requirePassed = false,
} = {}) {
  if (!preflight || preflight.schema_version !== "action-preflight/v1") return new Map()
  try {
    const canonicalPreflight = toActionPreflightManifest(fromActionPreflightManifest(preflight))
    if (JSON.stringify(canonical(canonicalPreflight)) !== JSON.stringify(canonical(preflight))) {
      issues.push("preflight does not exactly round-trip through the canonical contracts adapter")
    }
  } catch (error) {
    const detail = Array.isArray(error?.issues)
      ? error.issues.map((issue) => issue.message).join("; ")
      : error instanceof Error ? error.message : String(error)
    issues.push(`preflight canonical contract is invalid: ${detail}`)
  }
  if (contextTenant !== undefined && preflight.tenant_id !== contextTenant) issues.push("preflight tenant does not match context tenant")
  if (!Array.isArray(preflight.controls)) {
    issues.push("preflight controls must be an array")
    return new Map()
  }
  if (preflight.controls.length !== SHOUHENG_CONTROL_KEYS.length) issues.push("preflight control cardinality mismatch")
  const keys = preflight.controls.map((control) => control.key)
  if (new Set(keys).size !== SHOUHENG_CONTROL_KEYS.length || SHOUHENG_CONTROL_KEYS.some((key) => !keys.includes(key))) issues.push("preflight control key closure mismatch")
  if (!isSortedUnique(keys)) issues.push("preflight controls must be UTF-16 sorted")
  const controlEvidenceIds = []
  for (const control of preflight.controls) {
    if (control.state === "CURRENT") {
      if (!control.decision || !Array.isArray(control.evidence_refs) || control.evidence_refs.length === 0) issues.push(`CURRENT control ${control.key} is incomplete`)
    } else if (control.state === "UNKNOWN") {
      if (control.decision !== undefined || (control.evidence_refs ?? []).length > 0) issues.push(`UNKNOWN control ${control.key} must not carry decision/evidence`)
    } else if (control.state === "STALE") {
      if (!control.expires_at || !Number.isFinite(parseTime(control.expires_at))) issues.push(`STALE control ${control.key} must carry expiry`)
    } else if (control.state === "ERROR") {
      if (!control.error?.code || !control.error?.summary) issues.push(`ERROR control ${control.key} must carry a sanitized error`)
    }
    if (Array.isArray(control.evidence_refs) && !isSortedUnique(control.evidence_refs)) {
      issues.push(`control ${control.key} evidence_refs must be unique and UTF-16 sorted`)
    }
    controlEvidenceIds.push(...(control.evidence_refs ?? []))
  }
  if (new Set(controlEvidenceIds).size !== controlEvidenceIds.length) issues.push("preflight contains duplicate internal evidence_refs")
  const blocked = preflight.controls.filter((control) => control.state !== "CURRENT" || control.decision === "BLOCK").map((control) => control.key).sort(compareUtf16)
  if (!isSortedUnique(preflight.blocked_controls)) issues.push("preflight blocked_controls must be unique and UTF-16 sorted")
  if (JSON.stringify(blocked) !== JSON.stringify(preflight.blocked_controls)) issues.push("preflight blocked controls mismatch")
  if (preflight.status === "PASSED" && blocked.length > 0) issues.push("PASSED preflight has blocked controls")
  const expectedStatus = expectedPreflightStatus(preflight)
  if (preflight.status !== expectedStatus) issues.push(`preflight status ${preflight.status} does not match derived status ${expectedStatus}`)
  if (requirePassed && preflight.status !== "PASSED") issues.push("open-review input requires a PASSED preflight")
  if (preflight.status === "NEEDS_REVIEW" && (!preflight.risk_policy_version || typeof preflight.summary !== "string" || preflight.summary.length === 0)) issues.push("NEEDS_REVIEW requires complete risk version and reason")
  if (preflight.status === "NEEDS_REVIEW" && typeof preflight.summary === "string" && /(?:https?:\/\/|provider|payload|response|authorization|bearer|password|secret|credential|api[_-]?key|stack\s*trace)/iu.test(preflight.summary)) issues.push("NEEDS_REVIEW reason must be sanitized and provider-neutral")
  if (preflight.status !== "NEEDS_REVIEW" && preflight.risk_policy_version !== undefined) issues.push("risk policy is only valid for NEEDS_REVIEW")
  const errorControl = preflight.controls.find((control) => control.state === "ERROR")
  if (preflight.status === "FAILED") {
    if (!errorControl || JSON.stringify(canonical(preflight.error)) !== JSON.stringify(canonical(errorControl.error))) issues.push("FAILED preflight error does not match ERROR control")
  } else if (preflight.error !== undefined) issues.push("only FAILED preflights may carry an error")
  const camelPreflight = toCamelPreflight(preflight)
  const expectedPreflightFingerprint = hash(Object.fromEntries(Object.entries(camelPreflight).filter(([key]) => key !== "preflightFingerprint")))
  if (preflight.preflight_fingerprint !== expectedPreflightFingerprint) issues.push("preflight fingerprint mismatch")
  const outerById = validateFullEvidenceRefs(outerEvidenceRefs, preflight.tenant_id, asOf, issues)
  const expectedEvidence = [...new Set(controlEvidenceIds)].sort(compareUtf16)
  const outerIds = [...outerById.keys()].sort(compareUtf16)
  if (!isSortedUnique(preflight.evidence_refs)) issues.push("preflight evidence_refs must be unique and UTF-16 sorted")
  if (JSON.stringify(expectedEvidence) !== JSON.stringify(preflight.evidence_refs ?? [])) issues.push("preflight evidence_refs do not close over control evidence")
  if (JSON.stringify(outerIds) !== JSON.stringify(expectedEvidence)) issues.push("outer evidence_refs must exactly equal the internal evidence union")
  if (Number.isFinite(asOf)) {
    for (const control of preflight.controls) {
      if (control.state === "CURRENT" && control.expires_at !== undefined && parseTime(control.expires_at) <= asOf) issues.push(`CURRENT control ${control.key} is stale for context as_of`)
      if (control.state === "STALE" && parseTime(control.expires_at) > asOf) issues.push(`STALE control ${control.key} is not stale for context as_of`)
    }
    for (const evidenceId of controlEvidenceIds) {
      const ref = outerById.get(evidenceId)
      if (ref?.expires_at !== undefined && parseTime(ref.expires_at) <= asOf) issues.push(`evidence ${evidenceId} is stale for context as_of`)
    }
  }
  return outerById
}

function validatePreflightInputSemantics(input, issues) {
  const context = input.context ?? {}
  const data = input.data ?? {}
  if (typeof context.tenant_id !== "string" || context.tenant_id.length === 0) issues.push("preflight input context tenant_id is required")
  const asOf = parseTime(context.as_of)
  if (!Number.isFinite(asOf)) issues.push("preflight input context as_of is required")
  else if (!isCanonicalAsOf(context.as_of)) issues.push("preflight input context as_of must use canonical UTC millisecond bytes")
  const subject = data.review_subject
  validateSubjectSemantics(subject, issues, "review_subject")
  if (subject?.tenant_id !== context.tenant_id) issues.push("preflight input subject tenant does not match context tenant")
  const controls = data.controls
  if (!Array.isArray(controls)) {
    issues.push("preflight input controls must be an array")
    return
  }
  if (controls.length !== SHOUHENG_CONTROL_KEYS.length) issues.push("preflight input control cardinality mismatch")
  const controlKeys = controls.map((control) => control?.key)
  if (new Set(controlKeys).size !== SHOUHENG_CONTROL_KEYS.length || SHOUHENG_CONTROL_KEYS.some((key) => !controlKeys.includes(key))) issues.push("preflight input control key closure mismatch")
  if (!isSortedUnique(controlKeys)) issues.push("preflight input controls must be UTF-16 sorted")
  const controlEvidenceIds = []
  for (const [index, control] of controls.entries()) {
    if (!control || typeof control !== "object") {
      issues.push(`preflight input controls[${index}] must be an object`)
      continue
    }
    const allowed = control.state === "CURRENT"
      ? new Set(["key", "state", "decision", "evidence_refs", "observed_at", "expires_at"])
      : control.state === "UNKNOWN"
        ? new Set(["key", "state", "evidence_refs", "reason"])
        : control.state === "STALE"
          ? new Set(["key", "state", "evidence_refs", "observed_at", "expires_at"])
          : new Set(["key", "state", "error"])
    const unknown = Object.keys(control).filter((key) => !allowed.has(key))
    if (unknown.length > 0) issues.push(`preflight input controls[${index}] contains unknown fields: ${unknown.join(", ")}`)
    if (!Array.isArray(control.evidence_refs)) {
      if (control.state !== "ERROR") issues.push(`preflight input control ${control.key} evidence_refs must be an array`)
    } else {
      controlEvidenceIds.push(...control.evidence_refs)
      if (!isSortedUnique(control.evidence_refs)) issues.push(`preflight input control ${control.key} evidence_refs must be unique and UTF-16 sorted`)
      if (control.state === "CURRENT" && control.evidence_refs.length === 0) issues.push(`CURRENT control ${control.key} is incomplete`)
      if (control.state === "UNKNOWN" && control.evidence_refs.length > 0) issues.push(`UNKNOWN control ${control.key} must not carry evidence`)
    }
    if (control.state === "CURRENT" || control.state === "STALE") {
      const observedAt = parseTime(control.observed_at)
      const expiresAt = parseTime(control.expires_at)
      if (!Number.isFinite(observedAt)) issues.push(`preflight input control ${control.key} observed_at is invalid`)
      if (control.state === "STALE" && !Number.isFinite(expiresAt)) issues.push(`preflight input control ${control.key} expires_at is invalid`)
      if (control.state === "CURRENT" && control.expires_at !== undefined && !Number.isFinite(expiresAt)) issues.push(`preflight input control ${control.key} expires_at is invalid`)
      if (Number.isFinite(asOf) && Number.isFinite(observedAt) && observedAt > asOf) issues.push(`preflight input control ${control.key} is future evidence`)
      if (Number.isFinite(observedAt) && Number.isFinite(expiresAt) && expiresAt < observedAt) issues.push(`preflight input control ${control.key} expires before observed_at`)
      if (control.state === "CURRENT" && Number.isFinite(asOf) && Number.isFinite(expiresAt) && expiresAt <= asOf) issues.push(`CURRENT control ${control.key} is stale for context as_of`)
      if (control.state === "STALE" && Number.isFinite(asOf) && Number.isFinite(expiresAt) && expiresAt > asOf) issues.push(`STALE control ${control.key} is not stale for context as_of`)
    }
    if (control.state === "ERROR" && (!control.error?.code || !control.error?.summary || /(?:https?:\/\/|provider|payload|response|authorization|bearer|password|secret|credential|api[_-]?key|stack\s*trace)/iu.test(`${control.error?.code ?? ""} ${control.error?.summary ?? ""}`))) issues.push(`ERROR control ${control.key} must carry a sanitized error`)
  }
  if (new Set(controlEvidenceIds).size !== controlEvidenceIds.length) issues.push("preflight input controls contain duplicate evidence_refs")
  const expectedEvidence = [...new Set(controlEvidenceIds)].sort(compareUtf16)
  if (!isSortedUnique(data.evidence_refs)) issues.push("preflight input data evidence_refs must be unique and UTF-16 sorted")
  const declaredEvidence = Array.isArray(data.evidence_refs) ? data.evidence_refs : []
  if (JSON.stringify(declaredEvidence) !== JSON.stringify(expectedEvidence)) issues.push("preflight input data evidence_refs do not close over controls")
  const outerById = validateFullEvidenceRefs(input.evidence_refs, context.tenant_id, asOf, issues, "preflight input evidence_refs")
  const outerIds = [...outerById.keys()].sort(compareUtf16)
  if (JSON.stringify(outerIds) !== JSON.stringify(expectedEvidence)) issues.push("preflight input outer evidence_refs must exactly equal the control evidence union")
  if (data.elevated_risk !== undefined) {
    const elevatedRisk = data.elevated_risk
    if (!elevatedRisk || typeof elevatedRisk !== "object" || Array.isArray(elevatedRisk)) issues.push("preflight input elevated_risk must be an object")
    else {
      const unknown = Object.keys(elevatedRisk).filter((key) => key !== "version" && key !== "reason").sort(compareUtf16)
      if (unknown.length > 0) issues.push(`preflight input elevated_risk contains unknown fields: ${unknown.join(", ")}`)
      if (typeof elevatedRisk.version !== "string" || elevatedRisk.version.length === 0) issues.push("preflight input elevated_risk version is required")
      if (typeof elevatedRisk.reason !== "string" || elevatedRisk.reason.length === 0) issues.push("preflight input elevated_risk reason is required")
      else if (/(?:https?:\/\/|provider|payload|response|authorization|bearer|password|secret|credential|api[_-]?key|stack\s*trace)/iu.test(elevatedRisk.reason)) issues.push("preflight input elevated_risk reason must be sanitized and provider-neutral")
    }
  }
}

function derivePreflightProjectionFromInput(input) {
  const controls = input.data.controls
  const errorControl = controls.find((control) => control.state === "ERROR")
  const blockedControls = controls
    .filter((control) => control.state !== "CURRENT" || control.decision === "BLOCK")
    .map((control) => control.key)
    .sort(compareUtf16)
  const evidenceRefs = [...new Set(controls.flatMap((control) => control.evidence_refs ?? []))].sort(compareUtf16)
  const elevatedRisk = input.data.elevated_risk
  const status = errorControl ? "FAILED" : blockedControls.length > 0 ? "STOPPED" : elevatedRisk ? "NEEDS_REVIEW" : "PASSED"
  const summary = errorControl
    ? errorControl.error.summary
    : blockedControls.length > 0
      ? "Preflight stopped because one or more required controls are not current and allowed."
      : elevatedRisk
        ? elevatedRisk.reason
        : "All required controls are current and allowed."
  return {
    schema_version: "action-preflight/v1",
    artifact_type: "action_preflight",
    tenant_id: input.context.tenant_id,
    subject_fingerprint: input.data.review_subject.subject_fingerprint,
    status,
    controls,
    blocked_controls: blockedControls,
    evidence_refs: evidenceRefs,
    summary,
    ...(errorControl ? { error: errorControl.error } : {}),
    ...(elevatedRisk ? { risk_policy_version: elevatedRisk.version } : {}),
  }
}

/** Validate Shouheng inputs against raw snake_case schemas and an independent trusted receipt. */
export function validateShouhengInputSemantics(skillId, input, trustedReceipt, expectedReceiptId) {
  if (skillId !== "shouheng/open-review-gate" && skillId !== "shouheng/preflight-action") return []
  const issues = []
  if (!input?.context || !input?.data) {
    issues.push(`${skillId} input requires context and data`)
    return issues
  }
  if (skillId === "shouheng/preflight-action") {
    validatePreflightInputSemantics(input, issues)
    return issues
  }
  const context = input.context
  const subject = input.data.review_subject
  const submittedPreflight = input.data.preflight
  const asOf = parseTime(context.as_of)
  validateSubjectSemantics(subject, issues, "review_subject")
  if (subject?.tenant_id !== context.tenant_id) issues.push("open-review subject tenant does not match outer context tenant")
  if (input.data.risk_summary !== undefined && (typeof input.data.risk_summary !== "string" || input.data.risk_summary.trim().length === 0)) issues.push("open-review risk_summary must be a non-empty string")
  if (typeof input.data.risk_summary === "string" && /(?:https?:\/\/|provider|payload|response|authorization|bearer|password|secret|credential|api[_-]?key|stack\s*trace)/iu.test(input.data.risk_summary)) issues.push("open-review risk_summary must be sanitized and provider-neutral")
  const trustedPreflight = validateTrustedReceipt(trustedReceipt, issues, context.tenant_id, context.as_of, expectedReceiptId)
  validatePreflightAuthority(submittedPreflight, issues, {
    outerEvidenceRefs: input.evidence_refs,
    contextTenant: context.tenant_id,
    asOf,
    requirePassed: true,
  })
  if (!trustedPreflight) return issues
  if (JSON.stringify(canonical(submittedPreflight)) !== JSON.stringify(canonical(trustedPreflight))) issues.push("submitted preflight does not exactly match paired trusted preflight")
  validateEvidenceRefsExact(input.evidence_refs, trustedReceipt.evidence_refs, issues, "open-review trusted pairing")
  if (subject?.subject_fingerprint !== submittedPreflight?.subject_fingerprint) issues.push("open-review subject/preflight fingerprint mismatch")
  return issues
}

/** Compare two workflow outputs by complete evidence object, not merely by id. */
export function validateShouhengEvidencePair(preflightOutput, openReviewOutput) {
  const issues = []
  validateEvidenceRefsExact(preflightOutput?.evidence_refs, openReviewOutput?.evidence_refs, issues, "preflight/open-review")
  return issues
}

export function validateShouhengOutputSemantics(skillId, output, pairedInput, trustedReceipt, expectedReceiptId) {
  if (!skillId.startsWith("shouheng/") || !output?.data) return []
  const issues = []
  const rejectForbiddenKeys = (value, currentPath = "data") => {
    if (Array.isArray(value)) value.forEach((item, index) => rejectForbiddenKeys(item, `${currentPath}[${index}]`))
    else if (value && typeof value === "object") for (const [key, nested] of Object.entries(value)) {
      const claimReference = skillId === "shouheng/validate-claims" && key === "approved_claim_id"
      if (!claimReference && forbiddenShouhengKeys.test(key)) issues.push(`forbidden field ${currentPath}/${key}`)
      rejectForbiddenKeys(nested, `${currentPath}/${key}`)
    }
  }
  rejectForbiddenKeys(output.data)
  const data = output.data
  const subject = data.review_subject ?? (data.schema_version === "review-subject/v1" ? data : null)
  validateSubjectSemantics(subject, issues)
  const preflight = data.schema_version === "action-preflight/v1" ? data : data.preflight
  const outputAsOf = parseTime(output.context?.as_of ?? pairedInput?.context?.as_of ?? trustedReceipt?.as_of)
  if (output.context?.as_of !== undefined && !isCanonicalAsOf(output.context.as_of)) {
    issues.push("public output context as_of must use canonical UTC millisecond bytes")
  }
  if (preflight?.schema_version === "action-preflight/v1") {
    validatePreflightAuthority(preflight, issues, {
      outerEvidenceRefs: output.evidence_refs,
      contextTenant: preflight.tenant_id,
      asOf: outputAsOf,
      requirePassed: skillId === "shouheng/open-review-gate",
    })
  }
  if (data.schema_version === "human-review-item/v1" && data.state === "PENDING" && data.review_subject) {
    if (data.tenant_id !== data.review_subject.tenant_id || data.subject_fingerprint !== data.review_subject.subject_fingerprint) issues.push("review item lineage mismatch")
    if (data.risk_summary !== undefined && (typeof data.risk_summary !== "string" || data.risk_summary.trim().length === 0)) issues.push("review item risk_summary must be a non-empty string")
    if (typeof data.risk_summary === "string" && /(?:https?:\/\/|provider|payload|response|authorization|bearer|password|secret|credential|api[_-]?key|stack\s*trace)/iu.test(data.risk_summary)) issues.push("review item risk_summary must be sanitized and provider-neutral")
    const camelItem = toCamelItem(data)
    const expectedItemFingerprint = hash(Object.fromEntries(Object.entries(camelItem).filter(([key]) => key !== "reviewItemFingerprint")))
    if (data.review_item_fingerprint !== expectedItemFingerprint) issues.push("review item fingerprint mismatch")
    if (!sha256.test(data.trusted_evaluation_fingerprint)) issues.push("review item trusted evaluation fingerprint is invalid")
    const expectedId = `review-item:${hash({ tenantId: data.tenant_id, subjectFingerprint: data.subject_fingerprint, preflightFingerprint: data.preflight_fingerprint, trustedEvaluationFingerprint: data.trusted_evaluation_fingerprint })}`
    if (data.id !== expectedId) issues.push("review item identity mismatch")
  }

  const artifactStatus = preflight?.schema_version === "action-preflight/v1"
    ? expectedPreflightStatus(preflight)
    : (data.schema_version === "human-review-item/v1" ? data.state : undefined)
  const expectedOuterStatus = skillId === "shouheng/preflight-action"
    ? ({ PASSED: "completed", STOPPED: "stopped", FAILED: "failed", NEEDS_REVIEW: "needs_review" }[artifactStatus])
    : skillId === "shouheng/open-review-gate"
      ? (data.schema_version === "human-review-item/v1" && data.state === "PENDING" ? "completed" : data.status === "STOPPED" ? "stopped" : undefined)
      : undefined
  if (expectedOuterStatus && output.status !== expectedOuterStatus) issues.push(`artifact status ${artifactStatus} must map to outer status ${expectedOuterStatus}`)
  if (preflight?.schema_version === "action-preflight/v1" && preflight.status === "FAILED") {
    const expectedOuterError = preflight.error
      ? { code: preflight.error.code, message: preflight.error.summary, retryable: false }
      : undefined
    if (!expectedOuterError || JSON.stringify(canonical(output.error)) !== JSON.stringify(canonical(expectedOuterError))) {
      issues.push("FAILED preflight outer result.error must exactly close to data.error and the ERROR control")
    }
  }

  if (skillId === "shouheng/preflight-action" || skillId === "shouheng/open-review-gate") {
    const internalEvidenceIds = []
    const preflightControlEvidenceIds = preflight?.schema_version === "action-preflight/v1"
      ? preflight.controls.flatMap((control) => control.evidence_refs ?? [])
      : []
    if (preflight?.schema_version === "action-preflight/v1") internalEvidenceIds.push(...preflight.evidence_refs, ...preflightControlEvidenceIds)
    if (data.schema_version === "human-review-item/v1") internalEvidenceIds.push(...(data.evidence_refs ?? []))
    const outerRefs = output.evidence_refs ?? []
    validateFullEvidenceRefs(outerRefs, data.tenant_id, outputAsOf, issues)
    const outerIds = outerRefs.map((ref) => ref?.id)
    if (outerIds.some((id) => typeof id !== "string" || id.length === 0)) issues.push("outer evidence_refs must contain full refs with ids")
    if (new Set(outerIds).size !== outerIds.length) issues.push("outer evidence_refs contain duplicate ids")
    if (outerRefs.some((ref) => ref?.tenant_id !== data.tenant_id)) issues.push("outer evidence_refs require an exact tenant_id")
    if (preflight?.schema_version === "action-preflight/v1" && !isSortedUnique(preflight.evidence_refs)) issues.push("preflight evidence_refs must be unique and UTF-16 sorted")
    if (new Set(preflightControlEvidenceIds).size !== preflightControlEvidenceIds.length) issues.push("control evidence_refs contain duplicate ids")
    if (data.schema_version === "human-review-item/v1" && !isSortedUnique(data.evidence_refs ?? [])) issues.push("review item evidence_refs must be unique and UTF-16 sorted")
    const expectedEvidence = [...new Set(internalEvidenceIds)].sort(compareUtf16)
    const actualEvidence = [...new Set(outerIds.filter((id) => typeof id === "string"))].sort(compareUtf16)
    if (JSON.stringify(actualEvidence) !== JSON.stringify(expectedEvidence)) issues.push("outer evidence_refs must exactly equal the internal evidence union")
  }
  if (skillId === "shouheng/validate-claims") {
    const claimsArtifact = data.schema_version === "claim-validation/v1" && data.artifact_type === "claim_validation" ? data : null
    if (output.status === "completed") {
      if (!claimsArtifact) issues.push("completed validate-claims output requires claim-validation/v1 artifact")
      if (claimsArtifact && !isSortedUnique(claimsArtifact.evidence_ids ?? [])) issues.push("claim validation evidence_ids must be UTF-16 sorted and unique")
      const claimEvidence = (claimsArtifact?.claims ?? []).flatMap((claim) => claim.evidence_ids ?? [])
      const expectedIds = [...new Set(claimEvidence)].sort(compareUtf16)
      if (claimsArtifact && JSON.stringify(expectedIds) !== JSON.stringify(claimsArtifact.evidence_ids ?? [])) issues.push("claim validation evidence closure mismatch")
      const outerIds = (output.evidence_refs ?? []).map((ref) => ref.id).sort(compareUtf16)
      if (claimsArtifact && JSON.stringify(expectedIds) !== JSON.stringify(outerIds)) issues.push("claim validation outer evidence closure mismatch")
      if ((claimsArtifact?.claims ?? []).some((claim) => claim.material === true && claim.decision !== "PASS")) issues.push("material claim must be PASS in completed validate-claims output")
      if (claimsArtifact) {
        const canonicalClaims = {
          schemaVersion: claimsArtifact.schema_version,
          artifactType: claimsArtifact.artifact_type,
          contentArtifactId: claimsArtifact.content_artifact_id,
          contentFingerprint: claimsArtifact.content_fingerprint,
          policyVersion: claimsArtifact.policy_version,
          claims: claimsArtifact.claims.map((claim) => ({
            id: claim.id,
            claim: claim.claim,
            material: claim.material,
            decision: claim.decision,
            ...(claim.approved_claim_id !== undefined ? { approvedClaimId: claim.approved_claim_id } : {}),
            evidenceIds: claim.evidence_ids,
            ...(claim.reason_code !== undefined ? { reasonCode: claim.reason_code } : {}),
          })),
          evidenceIds: claimsArtifact.evidence_ids,
        }
        const expectedValidationFingerprint = shouhengCanonicalHash(canonicalClaims)
        if (claimsArtifact.validation_fingerprint !== expectedValidationFingerprint) issues.push("claim validation fingerprint mismatch")
        if (claimsArtifact.artifact_id !== `claim-validation:${expectedValidationFingerprint}`) issues.push("claim validation artifact identity mismatch")
      }
      if (JSON.stringify(output.next_handoffs ?? []) !== JSON.stringify(["shouheng/preflight-action"])) issues.push("completed validate-claims must handoff to preflight-action")
    } else {
      if (claimsArtifact) issues.push("non-completed validate-claims output cannot emit an artifact")
      if ((output.next_handoffs ?? []).length > 0) issues.push("non-completed validate-claims output cannot handoff")
    }
  }
  if (skillId === "shouheng/preflight-action" && pairedInput !== undefined) {
    const inputIssues = validateShouhengInputSemantics(skillId, pairedInput)
    issues.push(...inputIssues.map((issue) => `paired input: ${issue}`))
    if (inputIssues.length === 0) {
      const expectedProjection = derivePreflightProjectionFromInput(pairedInput)
      const actualProjection = Object.fromEntries(Object.entries(data).filter(([key]) => key !== "preflight_fingerprint"))
      if (JSON.stringify(canonical(actualProjection)) !== JSON.stringify(canonical(expectedProjection))) {
        issues.push(`paired input derives ${expectedProjection.status}; preflight output does not exactly match the derived projection`)
      }
      validateEvidenceRefsExact(pairedInput.evidence_refs, output.evidence_refs, issues, "paired preflight input/output")
    }
  }
  if (skillId === "shouheng/open-review-gate" && pairedInput !== undefined) {
    const inputIssues = validateShouhengInputSemantics(skillId, pairedInput, trustedReceipt, expectedReceiptId)
    issues.push(...inputIssues.map((issue) => `paired input: ${issue}`))
    if (inputIssues.length === 0 && data.schema_version === "human-review-item/v1") {
      const expectedItemBinding = {
        tenant_id: pairedInput.context.tenant_id,
        subject_fingerprint: pairedInput.data.review_subject.subject_fingerprint,
        review_subject: pairedInput.data.review_subject,
        preflight_fingerprint: pairedInput.data.preflight.preflight_fingerprint,
        trusted_evaluation_fingerprint: trustedReceipt.receipt_fingerprint,
        evidence_refs: pairedInput.data.preflight.evidence_refs,
        ...(pairedInput.data.risk_summary !== undefined ? { risk_summary: pairedInput.data.risk_summary } : {}),
      }
      const actualItemBinding = {
        tenant_id: data.tenant_id,
        subject_fingerprint: data.subject_fingerprint,
        review_subject: data.review_subject,
        preflight_fingerprint: data.preflight_fingerprint,
        trusted_evaluation_fingerprint: data.trusted_evaluation_fingerprint,
        evidence_refs: data.evidence_refs,
        ...(data.risk_summary !== undefined ? { risk_summary: data.risk_summary } : {}),
      }
      if (JSON.stringify(canonical(actualItemBinding)) !== JSON.stringify(canonical(expectedItemBinding))) issues.push("pending review item does not exactly bind the paired trusted preflight identity")
      validateEvidenceRefsExact(pairedInput.evidence_refs, output.evidence_refs, issues, "paired open-review input/output")
    }
  }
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
  const shouhengSuccessFixtures = new Map()
  const shouhengInputValidators = new Map()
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
      if (skillId.startsWith("shouheng/")) shouhengInputValidators.set(skillId, validateInput)

      const fixtureRoot = path.join(skillRoot, skillName, "fixtures")
      const fixtureFiles = (await readdir(fixtureRoot)).filter((name) => name.endsWith(".json")).sort()
      const expectedFixtureSet = skillId === "guanlan/design-buyer-search" || skillId === "guanlan/monitor-market-signals"
        ? "failed.json,needs-review.json,stop.json,success.json"
        : "stop.json,success.json"
      if (fixtureFiles.join(",") !== expectedFixtureSet) fail("INVALID_FIXTURE_SET", skillId)
      const requiresPairedInput = skillId === "guanlan/design-buyer-search" || skillId === "guanlan/monitor-market-signals"
      let pairedInputFiles = []
      if (requiresPairedInput) {
        try {
          pairedInputFiles = (await readdir(path.join(fixtureRoot, "inputs")))
            .filter((name) => name.endsWith(".json"))
            .sort()
        } catch {
          fail("INVALID_GUANLAN_INPUT_FIXTURE_SET", skillId)
        }
        if (pairedInputFiles.join(",") !== expectedFixtureSet) fail("INVALID_GUANLAN_INPUT_FIXTURE_SET", skillId)
      }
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
          let normalizedInput
          if (requiresPairedInput) {
            normalizedInput = await json(path.join(fixtureRoot, "inputs", fixtureFile))
            if (!validateInput(normalizedInput)) {
              fail("GUANLAN_INPUT_FIXTURE_SCHEMA_INVALID", `${skillId}/${fixtureFile}: ${formatAjvErrors(validateInput.errors)}`)
            }
            const inputSemanticIssues = validateGuanlanInputSemantics(skillId, normalizedInput)
            if (inputSemanticIssues.length > 0) {
              fail("GUANLAN_INPUT_FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${inputSemanticIssues.join("; ")}`)
            }
          }
          const semanticIssues = validateGuanlanOutputSemantics(skillId, fixture, normalizedInput)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
        }
        if (skillId === "lieying/verify-company-identity") {
          const semanticIssues = validateLieyingVerifyOutputSemantics(skillId, fixture)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
          const artifact = fixture.status === "completed" ? fixture.data?.artifact : fixture.data?.reviewArtifact
          if (artifact && Array.isArray(fixture.evidence_refs) && fixture.evidence_refs.length > 0) {
            const inputSemanticIssues = validateLieyingVerifyInputSemantics(skillId, {
              data: {
                candidate_artifact: {
                  tenant_id: artifact.tenantId,
                  raw_evidence_ids: artifact.evidenceIds,
                },
              },
              evidence_refs: fixture.evidence_refs,
            })
            if (inputSemanticIssues.length > 0) {
              fail("FIXTURE_INPUT_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${inputSemanticIssues.join("; ")}`)
            }
          }
        }
        if (skillId === "lieying/verify-company-identity") {
          const semanticIssues = validateLieyingVerifyOutputSemantics(skillId, fixture)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
          const artifact = fixture.status === "completed" ? fixture.data?.artifact : fixture.data?.reviewArtifact
          if (artifact && Array.isArray(fixture.evidence_refs) && fixture.evidence_refs.length > 0) {
            const inputSemanticIssues = validateLieyingVerifyInputSemantics(skillId, {
              data: {
                candidate_artifact: {
                  tenant_id: artifact.tenantId,
                  raw_evidence_ids: artifact.evidenceIds,
                },
              },
              evidence_refs: fixture.evidence_refs,
            })
            if (inputSemanticIssues.length > 0) {
              fail("FIXTURE_INPUT_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${inputSemanticIssues.join("; ")}`)
            }
          }
        }
        if (skillId.startsWith("zhibi/")) {
          const normalizedInput = zhibiInputFixtureRoot ? await json(path.join(zhibiInputFixtureRoot, fixtureFile)) : undefined
          if (normalizedInput && !validateInput(normalizedInput)) {
            fail("INPUT_FIXTURE_SCHEMA_INVALID", `${skillId}/${fixtureFile}: ${formatAjvErrors(validateInput.errors)}`)
          }
          if (normalizedInput) {
            const inputSemanticIssues = validateZhibiInputSemantics(skillId, normalizedInput)
            if (inputSemanticIssues.length > 0) fail("INPUT_FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${inputSemanticIssues.join("; ")}`)
          }
          const semanticIssues = validateZhibiOutputSemantics(skillId, fixture, normalizedInput)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
        }
        if (skillId === ZHIYIN_SCORE_SKILL_ID) {
          const semanticIssues = validateZhiyinScoreOutputSemantics(skillId, fixture)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
        }
        if (skillId === ZHIYIN_QUALIFY_SKILL_ID) {
          const semanticIssues = validateZhiyinQualifyOutputSemantics(skillId, fixture)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
        }
        if (skillId.startsWith("shouheng/")) {
          const semanticIssues = validateShouhengOutputSemantics(skillId, fixture)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
          if (fixtureFile === "success.json") shouhengSuccessFixtures.set(skillId, fixture)
        }
        if (fixture.skill_id !== skillId) fail("FIXTURE_SKILL_MISMATCH", `${skillId}/${fixtureFile}`)
        if (fixtureFile === "success.json" && fixture.status !== "completed") fail("INVALID_SUCCESS_FIXTURE", skillId)
        if (fixtureFile === "needs-review.json" && fixture.status !== "needs_review") fail("INVALID_REVIEW_FIXTURE", skillId)
        if (fixtureFile === "stop.json" && fixture.status !== "stopped") fail("INVALID_STOP_FIXTURE", skillId)
        if (fixtureFile === "failed.json" && fixture.status !== "failed") fail("INVALID_FAILED_FIXTURE", skillId)
      }
      skills.set(skillId, skill)
    }
  }

  const preflightSuccess = shouhengSuccessFixtures.get("shouheng/preflight-action")
  const openReviewSuccess = shouhengSuccessFixtures.get("shouheng/open-review-gate")
  if (preflightSuccess && openReviewSuccess) {
    const pairIssues = validateShouhengEvidencePair(preflightSuccess, openReviewSuccess)
    if (pairIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `shouheng evidence pairing: ${pairIssues.join("; ")}`)
    const pairedAuthority = await json(path.join(agentsRoot, "shouheng/skills/open-review-gate/fixtures/paired/authority.json"))
    const receipt = createTrustedActionPreflightReceipt({
      tenantId: pairedAuthority.context.tenant_id,
      asOf: pairedAuthority.context.as_of,
      preflight: fromActionPreflightManifest(preflightSuccess.data),
      evidenceRefs: preflightSuccess.evidence_refs.map(fromShouhengEvidenceRefManifest),
    })
    const receiptManifest = toTrustedActionPreflightReceiptManifest(receipt)
    if (receipt.receiptId !== pairedAuthority.expected_receipt_id) {
      fail("FIXTURE_SEMANTIC_INVALID", "shouheng paired preflight output does not match its frozen expected receipt identity")
    }
    const openInput = {
      context: pairedAuthority.context,
      data: {
        review_subject: openReviewSuccess.data.review_subject,
        preflight: preflightSuccess.data,
      },
      evidence_refs: preflightSuccess.evidence_refs,
    }
    const validateOpenInput = shouhengInputValidators.get("shouheng/open-review-gate")
    if (!validateOpenInput?.(openInput)) {
      fail("FIXTURE_SCHEMA_INVALID", `shouheng/open-review-gate paired input: ${formatAjvErrors(validateOpenInput?.errors)}`)
    }
    const openPairIssues = validateShouhengOutputSemantics(
      "shouheng/open-review-gate",
      openReviewSuccess,
      openInput,
      receiptManifest,
      pairedAuthority.expected_receipt_id,
    )
    if (openPairIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `shouheng open-review pairing: ${openPairIssues.join("; ")}`)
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
  // The only intentionally terminal stage-5 node is Shouheng's immutable
  // PENDING review gate. It is a narrow boundary exception, not a general
  // early-terminal allowance; all other stage-5 nodes still require stage 7.
  if (!canReach(graph, stageOne, (skillId) => stageSevenIds.has(skillId) || skillId === "shouheng/open-review-gate")) fail("INCOMPLETE_FORWARD_LOOP", "stage 1 cannot reach stage 7 or the Shouheng pending review gate")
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
