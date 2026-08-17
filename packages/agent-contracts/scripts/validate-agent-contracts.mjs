import { readFile, readdir } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"
import { parse as parseYaml } from "yaml"
import {
  canonicalizeQualificationV21Input,
  qualificationV21InputSchema,
} from "@aivoya/contracts"

import { registerAivoyaKeywords } from "./ajv-keywords.mjs"

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

// Public semantic validation imports only the built contracts authority.  The
// contracts package owns the V2.1 input schema/canonicalizer; this validator
// must not load evaluator source or reproduce model decisions locally.
const expectedStages = new Set([1, 2, 3, 4, 5, 6, 7])
const LIEYING_MODEL_VERSION = "qualification-v2.1/2.1.0"
const LIEYING_MODEL_FINGERPRINT = "83a8e56d3168bd2067486ff22a71e98b246b63daa2d1508bad03c2a382556be7"
const ZHIYIN_MODEL_VERSION = LIEYING_MODEL_VERSION
const ZHIYIN_MODEL_FINGERPRINT = LIEYING_MODEL_FINGERPRINT
const SHA256_PATTERN = /^[a-f0-9]{64}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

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
const ZHIYIN_VALUE_SKILL_ID = "zhiyin/form-value-hypothesis"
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

function fromSnakeCaseKey(key) {
  if (/^[A-Z0-9_]+$/.test(key)) return key
  return key.replace(/_([a-z])/g, (_match, letter) => letter.toUpperCase())
}

function fromSnakeCaseDeep(value) {
  if (Array.isArray(value)) return value.map(fromSnakeCaseDeep)
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value).map(([key, nested]) => [fromSnakeCaseKey(key), fromSnakeCaseDeep(nested)]))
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

export function validateZhiyinValueInputSemantics(skillId, input) {
  if (skillId !== ZHIYIN_VALUE_SKILL_ID) return []
  const issues = []
  // Public manifests use snake_case while the portable module and persisted
  // fixtures use the runtime camelCase form. Normalize once at this boundary
  // so both representations receive the same strict closure checks.
  const normalizedInput = fromSnakeCaseDeep(input)
  const data = normalizedInput?.data
  const context = normalizedInput?.context
  if (!data || !context) return ["value input context/data are required"]
  if (context.agentId !== "zhiyin") issues.push("value input must belong to zhiyin")
  const qualification = data.qualificationArtifact
  if (!qualification) {
    issues.push("value input qualification artifact is required")
  } else {
    if (qualification.tenantId !== context.tenantId) issues.push("value input qualification tenant mismatch")
    if (qualification.contentFingerprint !== qualification.fingerprint) issues.push("value input qualification content fingerprint mismatch")
  }

  const envelope = normalizedInput.evidenceRefs ?? []
  const envelopeIds = envelope.map((ref) => ref?.id)
  if (new Set(envelopeIds).size !== envelopeIds.length) issues.push("value input evidence ids must be unique")
  if (JSON.stringify(envelopeIds) !== JSON.stringify(sortedUtf16(envelopeIds))) issues.push("value input evidence ids must be sorted by UTF-16 code units")
  if (envelope.some((ref) => ref?.tenantId !== context.tenantId)) issues.push("value input evidence tenant mismatch")
  validateFutureEvidence(envelope, context.asOf, issues, "value input envelope evidence")

  const opportunity = data.opportunityValue
  const valueEvidence = opportunity?.evidence ?? []
  const valueIds = valueEvidence.map((entry) => entry?.id)
  if (new Set(valueIds).size !== valueIds.length) issues.push("value input opportunity evidence ids must be unique")
  if (JSON.stringify(valueIds) !== JSON.stringify(sortedUtf16(valueIds))) issues.push("value input opportunity evidence ids must be sorted by UTF-16 code units")
  if (valueEvidence.some((entry) => entry?.tenantId !== context.tenantId)) issues.push("value input opportunity evidence tenant mismatch")
  validateFutureEvidence(valueEvidence, context.asOf, issues, "value input opportunity evidence")

  const usedValueIds = []
  for (const assertions of Object.values(opportunity?.assertions ?? {})) {
    for (const assertion of assertions ?? []) {
      usedValueIds.push(...(assertion?.evidenceRefs ?? []), ...(assertion?.derivation?.inputEvidenceRefs ?? []))
    }
  }
  for (const field of ["hypothesis", "buyerNeed", "sellerCapability", "outcome"]) usedValueIds.push(...(data[field]?.evidenceIds ?? []))
  for (const field of ["approvedProof", "approvedCta"]) {
    usedValueIds.push(...(data[field]?.evidenceIds ?? []), ...(data[field]?.approvalEvidenceIds ?? []))
  }
  for (const condition of data.invalidationConditions ?? []) usedValueIds.push(...(condition?.evidenceIds ?? []))
  const usedValueSet = new Set(usedValueIds)
  if (!sameSortedIds(valueIds, [...usedValueSet])) issues.push("value input opportunity evidence must exactly close cited value evidence")

  const qualificationEvidenceIds = data.qualificationEvidenceIds ?? []
  const referencedIds = [...qualificationEvidenceIds, ...valueIds, ...usedValueIds]
  if (!sameSortedIds(envelopeIds, [...new Set(referencedIds)])) issues.push("value input evidence closure mismatch")
  const envelopeById = new Map(envelope.map((ref) => [ref?.id, ref]))
  for (const entry of valueEvidence) {
    const ref = envelopeById.get(entry?.id)
    if (!ref || ref.tenantId !== entry.tenantId || ref.confidence !== entry.confidence
      || (ref.observedAt ?? ref.capturedAt) !== entry.observedAt || ref.expiresAt !== entry.expiresAt) {
      issues.push(`value input evidence ${entry?.id ?? "<unknown>"} does not match full AgentEvidenceRef fields`)
    }
  }
  for (const id of [
    ...(data.approvedProof?.approvalEvidenceIds ?? []),
    ...(data.approvedCta?.approvalEvidenceIds ?? []),
  ]) {
    const ref = envelopeById.get(id)
    if (!ref || ref.referenceKind !== "human_review" || ref.sourceType !== "human") {
      issues.push(`value approval evidence must be human_review/human: ${id}`)
    }
  }
  return issues
}

function validateZhiyinValueArtifact(artifact, envelopeEvidenceRefs, issues, review = false) {
  if (!artifact || typeof artifact !== "object") {
    issues.push("value output artifact is required")
    return
  }
  const expectedType = review ? "value_hypothesis_review" : "value_hypothesis"
  const expectedSchema = review ? "value-hypothesis-review/v1" : "value-hypothesis/v1"
  const prefix = review ? "zhiyin-value-hypothesis-review" : "zhiyin-value-hypothesis"
  if (artifact.artifact_type !== expectedType) issues.push("value artifact type does not match result state")
  if (artifact.schema_version !== expectedSchema) issues.push("value artifact schema version does not match result state")
  if (artifact.version !== "zhiyin-form-value-hypothesis/1") issues.push("value artifact module version mismatch")
  const runtimeArtifact = fromSnakeCaseDeep(artifact)
  const content = { ...runtimeArtifact }
  for (const field of ["artifactId", "artifactType", "schemaVersion", "version", "fingerprint", "contentFingerprint", "tenantId", "entityId"]) delete content[field]
  const recomputed = computeCanonicalFingerprint(content)
  if (artifact.fingerprint !== recomputed || artifact.content_fingerprint !== recomputed) issues.push("value artifact fingerprints do not match canonical content")
  if (artifact.artifact_id !== `${prefix}:${recomputed}`) issues.push("value artifact id does not bind canonical content")
  const envelopeIds = (envelopeEvidenceRefs ?? []).map((ref) => ref.id)
  const artifactIds = artifact.evidence_ids ?? []
  if (!sameSortedIds(artifactIds, envelopeIds)) issues.push("value artifact and envelope evidence closure mismatch")
  const envelopeById = new Map((envelopeEvidenceRefs ?? []).map((ref) => [ref.id, ref]))
  const approvalIds = [
    ...(artifact.approved_proof?.approval_evidence_ids ?? []),
    ...(artifact.approved_cta?.approval_evidence_ids ?? []),
  ]
  for (const id of approvalIds) {
    const ref = envelopeById.get(id)
    if (!ref || ref.reference_kind !== "human_review" || ref.source_type !== "human") {
      issues.push(`value approval evidence must be human_review/human: ${id}`)
    }
  }
  if (artifact.qualification?.tenant_id !== artifact.tenant_id || artifact.qualification?.entity_id !== artifact.entity_id) {
    issues.push("value artifact qualification identity mismatch")
  }
  if (artifact.qualification?.content_fingerprint !== artifact.qualification?.fingerprint) {
    issues.push("value artifact qualification content fingerprint mismatch")
  }
  if (review && artifact.qualification?.decision === "REJECTED") issues.push("rejected qualification cannot emit value review")
  if (!review && ["REJECTED", "NEEDS_ENRICHMENT"].includes(artifact.qualification?.decision)) {
    issues.push("completed value hypothesis cannot bind rejected or needs-enrichment qualification")
  }
}

export function validateZhiyinValueOutputSemantics(skillId, output) {
  if (skillId !== ZHIYIN_VALUE_SKILL_ID) return []
  const issues = []
  if (JSON.stringify(output?.next_handoffs ?? []) !== "[]") issues.push("value hypothesis never emits a handoff")
  if (output?.status === "failed" && !output.error) issues.push("failed value output requires an error")
  if (output?.status !== "failed" && output?.error) issues.push("non-failed value output cannot carry an error")
  const data = output?.data
  if (!data || typeof data !== "object") return [...issues, "value output data must be an object"]
  if (output.status === "completed") {
    validateZhiyinValueArtifact(data.artifact, output.evidence_refs, issues, false)
    if (data.review_artifact) issues.push("completed value output cannot carry a review artifact")
  } else if (output.status === "needs_review") {
    validateZhiyinValueArtifact(data.review_artifact, output.evidence_refs, issues, true)
    if (data.artifact) issues.push("value review output cannot carry a completed artifact")
  } else {
    if ((output.evidence_refs ?? []).length > 0) issues.push("stopped and failed value outputs cannot project evidence")
    if (Object.keys(data).some((key) => !["reason_code", "summary"].includes(key))) issues.push("terminal value output cannot carry artifacts")
  }
  return issues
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
      for (const fixtureFile of fixtureFiles) {
        fixtureCount += 1
        const fixture = await json(path.join(fixtureRoot, fixtureFile))
        if (!validateOutput(fixture)) {
          fail("FIXTURE_SCHEMA_INVALID", `${skillId}/${fixtureFile}: ${formatAjvErrors(validateOutput.errors)}`)
        }
        if (skillId.startsWith("guanlan/")) {
          const semanticIssues = validateGuanlanOutputSemantics(skillId, fixture)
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
        if (skillId === ZHIYIN_SCORE_SKILL_ID) {
          const semanticIssues = validateZhiyinScoreOutputSemantics(skillId, fixture)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
        }
        if (skillId === ZHIYIN_QUALIFY_SKILL_ID) {
          const semanticIssues = validateZhiyinQualifyOutputSemantics(skillId, fixture)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
        }
        if (skillId === ZHIYIN_VALUE_SKILL_ID) {
          const semanticIssues = validateZhiyinValueOutputSemantics(skillId, fixture)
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
  // Value hypothesis is an intentional terminal evaluator: it emits no
  // handoff or domain mutation. Treat reaching it as a valid forward
  // completion while retaining the stage-seven path for the rest of the
  // workflow. This keeps the graph check aligned with the skill contract.
  const terminalWorkflowIds = new Set([ZHIYIN_VALUE_SKILL_ID])
  if (!canReach(graph, stageOne, (skillId) => stageSevenIds.has(skillId) || terminalWorkflowIds.has(skillId))) {
    fail("INCOMPLETE_FORWARD_LOOP", "stage 1 cannot reach stage 7 or an intentional terminal skill")
  }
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
