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
      for (const fixtureFile of fixtureFiles) {
        fixtureCount += 1
        const fixture = await json(path.join(fixtureRoot, fixtureFile))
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
