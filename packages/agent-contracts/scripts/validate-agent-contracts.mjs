import { readFile, readdir } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { isDeepStrictEqual } from "node:util"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"
import { parse as parseYaml } from "yaml"

import { registerAivoyaKeywords } from "./ajv-keywords.mjs"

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
        if (fixture.skill_id !== skillId) fail("FIXTURE_SKILL_MISMATCH", `${skillId}/${fixtureFile}`)
        if (fixtureFile === "success.json" && fixture.status !== "completed") fail("INVALID_SUCCESS_FIXTURE", skillId)
        if (fixtureFile === "needs-review.json" && fixture.status !== "needs_review") fail("INVALID_REVIEW_FIXTURE", skillId)
        if (fixtureFile === "stop.json" && fixture.status !== "stopped") fail("INVALID_STOP_FIXTURE", skillId)
        if (fixtureFile === "failed.json" && fixture.status !== "failed") fail("INVALID_FAILED_FIXTURE", skillId)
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
