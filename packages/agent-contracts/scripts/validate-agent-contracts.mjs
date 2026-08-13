import { readFile, readdir } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"
import { parse as parseYaml } from "yaml"
import {
  computeOutcomeAttributionFingerprint,
  containsForbiddenAttributionLanguage,
  deriveAttributionArtifactClosure,
  fromFupanAttributeOutcomesResultManifest,
  fromFupanClassifyOutcomeInputManifest,
  fromFupanClassifyOutcomeResultManifest,
  toFupanClassifyOutcomeResultManifest,
} from "@aivoya/contracts"

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const expectedStages = new Set([1, 2, 3, 4, 5, 6, 7])
const FUPAN_CLASSIFY_OUTCOME = "fupan/classify-outcome"
const FUPAN_ATTRIBUTE_OUTCOMES = "fupan/attribute-outcomes"
const FUPAN_SOURCE_OUTCOMES = new Set([
  "DELIVERED", "OPENED", "CLICKED", "REPLIED", "MEETING", "QUOTE", "WIN",
  "REJECTION", "BOUNCE", "UNSUBSCRIBE", "COMPLAINT", "NO_RESPONSE", "UNKNOWN",
])
const FUPAN_OUTCOME_TYPES = new Set([...FUPAN_SOURCE_OUTCOMES, "POSITIVE_REPLY"])
const FUPAN_PRINTABLE_ASCII = /^[\x20-\x7E]+$/
const FUPAN_ARTIFACT_PRINTABLE_ASCII = /^[\x21-\x7E]+$/
const FUPAN_SAFE_ERROR_PATTERNS = [
  /https?:\/\/\S+\?\S*(?:api[-_]?key|access[-_]?token|refresh[-_]?token|session[-_]?token|private[-_]?key|token|secret|password|key|credentials?|sig(?:nature)?)=/i,
  /authorization\s*[:=]\s*(?:bearer|basic|token)\s+[^\s,;]+/i,
  /(?:api[-_]?key|access[-_]?token|refresh[-_]?token|session[-_]?token|private[-_]?key|client[-_]?secret|password|secret|token|credentials?|provider[-_]?payload|raw[-_]?provider[-_]?response|raw[-_]?prompt|prompt)\s*[=:]\s*[^\s&,;]+/i,
]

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

function fupanCanonical(value) {
  if (Array.isArray(value)) return value.map(fupanCanonical)
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, fupanCanonical(value[key])]))
  }
  return value
}

function fupanFingerprint(value) {
  return createHash("sha256")
    .update(JSON.stringify(fupanCanonical(value)), "utf8")
    .digest("hex")
}

function fupanHasOwn(value, key) {
  return value !== null && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, key)
}

function fupanSortedUnique(values) {
  if (!Array.isArray(values)) return false
  const sorted = [...values].sort()
  return new Set(values).size === values.length && values.every((value, index) => value === sorted[index])
}

function fupanUnique(values) {
  return Array.isArray(values) && new Set(values).size === values.length
}

function fupanEqualSet(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
  const rightSet = new Set(right)
  return new Set(left).size === left.length && left.every((value) => rightSet.has(value))
}

function fupanSemanticEqual(left, right) {
  return JSON.stringify(fupanCanonical(left)) === JSON.stringify(fupanCanonical(right))
}

function fupanRuntimeArtifactSemantic(artifact) {
  const semantic = {
    schemaVersion: artifact.schema_version,
    version: artifact.version,
    tenantId: artifact.tenant_id,
    sourceEventId: artifact.source_event_id,
    sourceEventFingerprint: artifact.source_event_fingerprint,
    leadId: artifact.lead_id,
    channel: artifact.channel,
    sourceOutcomeType: artifact.source_outcome_type,
    outcomeType: artifact.outcome_type,
    intentSignal: artifact.intent_signal,
    language: artifact.language,
    stopSequenceSignal: artifact.stop_sequence_signal,
    confidence: artifact.confidence,
    observedAt: artifact.observed_at,
    evidenceIds: artifact.evidence_ids,
    reviewRequired: artifact.review_required,
    reviewReasonCodes: artifact.review_reason_codes,
  }
  for (const [publicKey, runtimeKey] of [
    ["contact_id", "contactId"],
    ["campaign_id", "campaignId"],
    ["message_id", "messageId"],
    ["sequence_step_id", "sequenceStepId"],
    ["manual_override_evidence_id", "manualOverrideEvidenceId"],
  ]) {
    if (fupanHasOwn(artifact, publicKey)) semantic[runtimeKey] = artifact[publicKey]
  }
  return semantic
}

function fupanExpectedClassification(artifact) {
  const source = artifact.source_outcome_type
  const intent = artifact.intent_signal
  if (source === "REPLIED" && intent === "POSITIVE") {
    return { status: "completed", outcomeType: "POSITIVE_REPLY", reviewRequired: false, reasons: [] }
  }
  if (source === "REPLIED" && intent === "UNKNOWN") {
    return { status: "needs_review", outcomeType: "REPLIED", reviewRequired: true, reasons: ["AMBIGUOUS_INTENT"] }
  }
  if (source === "UNKNOWN") {
    return { status: "needs_review", outcomeType: "UNKNOWN", reviewRequired: true, reasons: ["UNKNOWN_OUTCOME"] }
  }
  if (source === "WIN") {
    return { status: "needs_review", outcomeType: "WIN", reviewRequired: true, reasons: ["WIN_REQUIRES_HUMAN_REVIEW"] }
  }
  return { status: "completed", outcomeType: source, reviewRequired: false, reasons: [] }
}

function fupanSafeError(error) {
  if (!error || typeof error !== "object" || Array.isArray(error)) return false
  const keys = Object.keys(error)
  const allowedKeys = new Set(["code", "message", "retryable", "retry_after_seconds"])
  if (keys.some((key) => !allowedKeys.has(key)) || !keys.includes("code") || !keys.includes("message") || !keys.includes("retryable")) return false
  if (typeof error.code !== "string" || error.code.trim().length < 1 || error.code.trim().length > 64) return false
  if (typeof error.message !== "string" || error.message.length < 1 || error.message.length > 2_000) return false
  if (FUPAN_SAFE_ERROR_PATTERNS.some((pattern) => pattern.test(error.message))) return false
  if (typeof error.retryable !== "boolean") return false
  return error.retry_after_seconds === undefined
    || (Number.isInteger(error.retry_after_seconds) && error.retry_after_seconds >= 1)
}

function fupanIssue(issues, message) {
  issues.push(message)
}

function fupanNormalizedInput(input) {
  const runtime = fromFupanClassifyOutcomeInputManifest(input)
  const context = runtime.context
  const source = runtime.data
  return {
    context: {
      agent_id: context.agentId,
      tenant_id: context.tenantId,
      product_profile_version: context.productProfileVersion,
      idempotency_key: context.idempotencyKey,
    },
    data: {
      tenant_id: source.tenantId,
      source_event_id: source.sourceEventId,
      evidence_ids: [...source.evidenceIds],
      ...(source.manualOverrideEvidenceId === undefined
        ? {}
        : { manual_override_evidence_id: source.manualOverrideEvidenceId }),
    },
    evidence_refs: runtime.evidenceRefs.map((ref) => ({
      id: ref.id,
      tenant_id: ref.tenantId,
      reference_kind: ref.referenceKind,
      source_type: ref.sourceType,
      source_id: ref.sourceId,
    })),
  }
}

function fupanNormalizedOutput(output) {
  const runtime = fromFupanClassifyOutcomeResultManifest(output)
  return toFupanClassifyOutcomeResultManifest(runtime)
}

/**
 * Semantic checks for Fupan's strict public snake_case input. AJV checks the
 * field types and nested shapes; this function closes tenant, event, evidence,
 * and manual-review provenance that JSON Schema cannot express.
 */
export function validateFupanInputSemantics(skillId, input) {
  if (skillId !== FUPAN_CLASSIFY_OUTCOME) return []
  const issues = []
  if (!input || typeof input !== "object") return ["input must be an object"]
  let normalized
  try {
    normalized = fupanNormalizedInput(input)
  } catch {
    return ["Fupan input rejected by the runtime adapter"]
  }
  const context = normalized.context
  const source = normalized.data
  const refs = normalized.evidence_refs
  if (context.agent_id !== "fupan") fupanIssue(issues, "agent_id must be fupan")
  if (typeof context.product_profile_version !== "string" || context.product_profile_version.trim().length === 0) {
    fupanIssue(issues, "product_profile_version must not be empty after trimming")
  }
  if (typeof context.idempotency_key !== "string" || !FUPAN_PRINTABLE_ASCII.test(context.idempotency_key)) {
    fupanIssue(issues, "idempotency_key must contain printable ASCII")
  }
  if (context.tenant_id !== source.tenant_id) fupanIssue(issues, "source tenant_id must match context tenant_id")
  const declaredIds = Array.isArray(source.evidence_ids) ? source.evidence_ids : []
  const refIds = refs.map((ref) => ref?.id)
  if (!fupanUnique(declaredIds)) fupanIssue(issues, "source evidence_ids must be unique")
  if (!fupanUnique(refIds)) fupanIssue(issues, "evidence_refs ids must be unique")
  if (!fupanEqualSet(declaredIds, refIds)) fupanIssue(issues, "evidence_refs must exactly match source evidence_ids")
  if (refs.some((ref) => ref?.tenant_id !== context.tenant_id)) fupanIssue(issues, "evidence_refs tenant_id must match context tenant_id")

  const manualId = source.manual_override_evidence_id
  const interactionRefs = refs.filter((ref) => ref?.id !== manualId)
  if (interactionRefs.length === 0) fupanIssue(issues, "at least one interaction-event evidence ref is required")
  for (const ref of interactionRefs) {
    if (ref?.reference_kind !== "interaction_event" || ref?.source_type !== "interaction_event" || ref?.source_id !== source.source_event_id) {
      fupanIssue(issues, "interaction-event evidence must bind source_event_id")
      break
    }
  }
  if (manualId !== undefined && manualId !== null) {
    const manual = refs.find((ref) => ref?.id === manualId)
    if (!manual || manual.reference_kind !== "human_review" || manual.source_type !== "human") {
      fupanIssue(issues, "manual_override_evidence_id must resolve to human-review evidence")
    }
  }
  return issues
}

/** Semantic status, fingerprint, classification, and evidence closure checks for public Fupan output. */
export function validateFupanOutputSemantics(skillId, output) {
  if (skillId !== FUPAN_CLASSIFY_OUTCOME) return []
  const issues = []
  if (!output || typeof output !== "object") return ["output must be an object"]
  let normalized
  try {
    normalized = fupanNormalizedOutput(output)
  } catch {
    return ["Fupan output rejected by the runtime adapter"]
  }
  output = normalized
  if (output.skill_id !== FUPAN_CLASSIFY_OUTCOME) fupanIssue(issues, "skill_id must be fupan/classify-outcome")
  if (!Array.isArray(output.next_handoffs) || output.next_handoffs.length !== 0) fupanIssue(issues, "next_handoffs must be empty")
  const refs = Array.isArray(output.evidence_refs) ? output.evidence_refs : []
  const refIds = refs.map((ref) => ref?.id)
  if (!fupanSortedUnique(refIds)) fupanIssue(issues, "evidence_refs ids must be unique and sorted")
  const status = output.status
  const data = output.data
  const hasArtifact = data && typeof data === "object" && !Array.isArray(data) && fupanHasOwn(data, "classified_outcome")
  if (status === "stopped" || status === "failed") {
    if (!data || typeof data !== "object" || Array.isArray(data) || Object.keys(data).length !== 0) fupanIssue(issues, `${status} data must be empty`)
    if (refs.length !== 0) fupanIssue(issues, `${status} evidence_refs must be empty`)
    if (status === "failed") {
      if (!fupanSafeError(output.error)) fupanIssue(issues, "failed output must contain one safe error")
    } else if (fupanHasOwn(output, "error")) {
      fupanIssue(issues, "stopped output cannot contain error")
    }
    return issues
  }
  if (status !== "completed" && status !== "needs_review") {
    fupanIssue(issues, "unknown Fupan result status")
    return issues
  }
  if (!hasArtifact || Object.keys(data).length !== 1) {
    fupanIssue(issues, `${status} data must contain exactly classified_outcome`)
    return issues
  }
  if (fupanHasOwn(output, "error")) fupanIssue(issues, `${status} output cannot contain error`)
  if (refs.length === 0) fupanIssue(issues, `${status} output requires evidence_refs`)
  const artifact = data.classified_outcome
  if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) return [...issues, "classified_outcome must be an object"]
  if (typeof artifact.version !== "string" || !FUPAN_ARTIFACT_PRINTABLE_ASCII.test(artifact.version)) fupanIssue(issues, "artifact version must contain printable ASCII")
  if (!FUPAN_OUTCOME_TYPES.has(artifact.outcome_type) || !FUPAN_SOURCE_OUTCOMES.has(artifact.source_outcome_type)) fupanIssue(issues, "artifact outcome types are invalid")
  if (!fupanSortedUnique(artifact.evidence_ids)) fupanIssue(issues, "artifact evidence_ids must be unique and sorted")
  if (!fupanSortedUnique(artifact.review_reason_codes)) fupanIssue(issues, "review_reason_codes must be unique and sorted")
  const expected = fupanExpectedClassification(artifact)
  if (artifact.outcome_type !== expected.outcomeType) fupanIssue(issues, "outcome_type/source intent mapping mismatch")
  if (artifact.review_required !== expected.reviewRequired || status !== expected.status) fupanIssue(issues, "status/review_required classification mismatch")
  if (JSON.stringify(artifact.review_reason_codes) !== JSON.stringify(expected.reasons)) fupanIssue(issues, "review_reason_codes classification mismatch")
  const expectedFingerprint = fupanFingerprint(fupanRuntimeArtifactSemantic(artifact))
  if (artifact.fingerprint !== expectedFingerprint) fupanIssue(issues, "fingerprint does not match semantic artifact fields")
  if (!fupanEqualSet(artifact.evidence_ids, refIds)) fupanIssue(issues, "artifact evidence_ids must exactly match evidence_refs")
  if (refs.some((ref) => ref?.tenant_id !== artifact.tenant_id)) fupanIssue(issues, "evidence_refs tenant_id must match artifact tenant_id")
  const manualId = artifact.manual_override_evidence_id
  const interactionRefs = refs.filter((ref) => ref?.id !== manualId)
  if (interactionRefs.length === 0) fupanIssue(issues, "classified outcome requires interaction-event evidence")
  for (const ref of interactionRefs) {
    if (ref?.reference_kind !== "interaction_event" || ref?.source_type !== "interaction_event" || ref?.source_id !== artifact.source_event_id) {
      fupanIssue(issues, "interaction-event evidence must bind artifact source_event_id")
      break
    }
  }
  if (manualId !== undefined && manualId !== null) {
    const manual = refs.find((ref) => ref?.id === manualId)
    if (!manual || manual.reference_kind !== "human_review" || manual.source_type !== "human") {
      fupanIssue(issues, "manual override evidence must be human-review provenance")
    }
  }
  return issues
}

function fupanAttributionSemanticStrings(artifact) {
  const strings = [
    ...(artifact.reviewReasonCodes ?? []),
    ...(artifact.observations ?? []).flatMap((observation) => [
      observation.level,
      ...(observation.uncertaintyReasons ?? []),
    ]),
  ]
  for (const entry of artifact.exposureLineage ?? []) {
    for (const dimension of Object.values(entry.dimensions ?? {})) {
      if (dimension?.value !== undefined) strings.push(dimension.value)
    }
    for (const ref of entry.evidenceRefs ?? []) {
      if (ref?.claim !== undefined) strings.push(ref.claim)
    }
    for (const outcome of entry.outcomes ?? []) {
      strings.push(...(outcome.classifiedOutcome?.reviewReasonCodes ?? []))
    }
  }
  return strings
}

/**
 * Semantic closure checks for Fupan's strict public attribution output. AJV
 * checks shapes; the shared runtime adapter enforces tenant, evidence, review,
 * and fingerprint closure; this function re-asserts the descriptive-only
 * boundary and ledger coherence on the normalized result.
 */
export function validateFupanAttributionOutputSemantics(skillId, output) {
  if (skillId !== FUPAN_ATTRIBUTE_OUTCOMES) return []
  const issues = []
  if (!output || typeof output !== "object") return ["output must be an object"]
  let runtime
  try {
    runtime = fromFupanAttributeOutcomesResultManifest(output)
  } catch {
    return ["Fupan attribution output rejected by the runtime adapter"]
  }
  if (runtime.skillId !== FUPAN_ATTRIBUTE_OUTCOMES) fupanIssue(issues, "skill_id must be fupan/attribute-outcomes")
  if (runtime.nextHandoffs.length !== 0) fupanIssue(issues, "next_handoffs must be empty")
  const status = runtime.status
  if (status === "stopped" || status === "failed") {
    if (Object.keys(runtime.data).length !== 0) fupanIssue(issues, `${status} data must be empty`)
    if (runtime.evidenceRefs.length !== 0) fupanIssue(issues, `${status} evidence_refs must be empty`)
    if (status === "failed" && !runtime.error) fupanIssue(issues, "failed output must contain one safe error")
    return issues
  }
  const artifact = runtime.data.outcomeAttribution
  if (artifact.analysisMode !== "DESCRIPTIVE_ASSOCIATION") fupanIssue(issues, "analysisMode must be DESCRIPTIVE_ASSOCIATION")
  if (artifact.causalClaimAllowed !== false) fupanIssue(issues, "causalClaimAllowed must be false")
  if (artifact.reviewRequired !== (status === "needs_review")) fupanIssue(issues, "status/reviewRequired mismatch")
  let closure
  try {
    closure = deriveAttributionArtifactClosure(artifact.exposureLineage, artifact.policy)
  } catch {
    fupanIssue(issues, "attribution aggregate closure could not be derived")
  }
  if (closure) {
    if (!fupanSemanticEqual(artifact.sampleLedger, closure.ledger)) {
      fupanIssue(issues, "sample_ledger must be deterministically derived from exposure_lineage")
    }
    if (!fupanSemanticEqual(artifact.outcomeCounts, closure.outcomeCounts)) {
      fupanIssue(issues, "outcome_counts must be deterministically derived from exposure_lineage")
    }
    if (!fupanSemanticEqual(artifact.observations, closure.observations)) {
      fupanIssue(issues, "observations must be deterministically derived from exposure_lineage and policy")
    }
    if (!fupanSemanticEqual(artifact.missingnessByField, closure.missingnessByField)) {
      fupanIssue(issues, "missingness_by_field must be deterministically derived from exposure_lineage")
    }
    if (!fupanSemanticEqual(artifact.reviewReasonCodes, closure.reviewReasonCodes)
      || artifact.reviewRequired !== closure.reviewRequired) {
      fupanIssue(issues, "review_required/review_reason_codes must be deterministically derived from exposure_lineage")
    }
    const expectedCategories = new Map(closure.categories.map((entry) => [entry.exposureId, entry]))
    for (const entry of artifact.exposureLineage) {
      const expected = expectedCategories.get(entry.exposureId)
      if (!expected || entry.ledgerCategory !== expected.ledgerCategory) {
        fupanIssue(issues, "ledger_category must be deterministically derived from exposure_lineage")
        break
      }
    }
  }
  if (artifact.fingerprint !== computeOutcomeAttributionFingerprint(artifact)) {
    fupanIssue(issues, "fingerprint does not match semantic artifact fields")
  }
  const ledger = artifact.sampleLedger
  if (Object.values(ledger).some((value) => !Number.isInteger(value) || value < 0)) {
    fupanIssue(issues, "ledger values must be non-negative integers")
  }
  if (artifact.outcomeCounts.length !== FUPAN_OUTCOME_TYPES.size) {
    fupanIssue(issues, "outcomeCounts must cover every classified outcome type")
  }
  const lineageIds = [...new Set(artifact.exposureLineage.flatMap((entry) => entry.evidenceIds))].sort()
  const refIds = runtime.evidenceRefs.map((ref) => ref.id).sort()
  if (JSON.stringify(lineageIds) !== JSON.stringify(refIds)) {
    fupanIssue(issues, "evidence_refs must close per-exposure lineage evidenceIds")
  }
  if (runtime.evidenceRefs.some((ref) => ref.tenantId !== artifact.tenantId)) {
    fupanIssue(issues, "evidence_refs tenant_id must match artifact tenant_id")
  }
  for (const value of fupanAttributionSemanticStrings(artifact)) {
    if (containsForbiddenAttributionLanguage(value)) {
      fupanIssue(issues, "attribution output must not carry causal, lift, winner, promotion, or recommendation language")
      break
    }
  }
  return issues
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
        if (skillId === FUPAN_CLASSIFY_OUTCOME) {
          const semanticIssues = validateFupanOutputSemantics(skillId, fixture)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
        }
        if (skillId === FUPAN_ATTRIBUTE_OUTCOMES) {
          const semanticIssues = validateFupanAttributionOutputSemantics(skillId, fixture)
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
