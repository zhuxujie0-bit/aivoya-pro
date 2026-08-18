import assert from "node:assert/strict"
import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import test from "node:test"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"

import { registerAivoyaKeywords } from "../scripts/ajv-keywords.mjs"

const packageRoot = path.resolve(import.meta.dirname, "..")
const HASH = "a".repeat(64)
const OTHER_HASH = "b".repeat(64)

const skillNames = [
  "extract-product-evidence",
  "build-product-profile",
  "refresh-product-profile",
]

async function json(relativePath) {
  return JSON.parse(await readFile(path.join(packageRoot, relativePath), "utf8"))
}

async function compileAll() {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  registerAivoyaKeywords(ajv)
  const sharedNames = (await readdir(path.join(packageRoot, "contracts")))
    .filter((name) => name.endsWith(".schema.json"))
    .sort()
  for (const name of sharedNames) ajv.addSchema(await json(`contracts/${name}`))
  const validators = new Map()
  for (const name of sharedNames) {
    validators.set(`contracts/${name}`, ajv.getSchema(`https://aivoya.local/agent-contracts/${name}`))
  }
  for (const skillName of skillNames) {
    for (const direction of ["input", "output"]) {
      const schema = await json(`agents/xiwei/skills/${skillName}/${direction}.schema.json`)
      validators.set(`${skillName}/${direction}`, ajv.compile(schema))
    }
  }
  return validators
}

function inputEnvelope(data) {
  return {
    context: {
      tenant_id: "tenant-acme",
      actor_id: "actor-1",
      workflow_run_id: "workflow-1",
      skill_run_id: "skill-run-1",
      product_profile_version: "profile/1",
      idempotency_key: "xiwei-input-1",
      as_of: "2026-08-13T08:00:00Z",
    },
    data,
    evidence_refs: [],
  }
}

const extractData = {
  operation: "extract-product-evidence",
  product_id: "66666666-6666-4666-8666-666666666666",
  product_file_id: "77777777-7777-4777-8777-777777777777",
  parse_job_id: "88888888-8888-4888-8888-888888888888",
  bundle_version: "bundle/2026-08-13",
  extraction_schema_version: "xiwei-product-observations/1",
}

const bundleRef = {
  artifact_id: "artifact-bundle-1",
  artifact_type: "product_evidence_bundle",
  schema_version: "xiwei-product-evidence-bundle/1",
  version: "bundle/2026-08-13",
  fingerprint: HASH,
}

const buildData = {
  operation: "build-product-profile",
  product_id: "66666666-6666-4666-8666-666666666666",
  evidence_bundle: bundleRef,
  target_profile_version: "profile/2026-08-13",
  effective_at: "2026-08-13T09:00:00Z",
  review_policy: "AUTO_COMMIT_IF_UNAMBIGUOUS",
}

const refreshData = {
  operation: "refresh-product-profile",
  product_id: "66666666-6666-4666-8666-666666666666",
  predecessor: {
    profile_version_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    profile_version: "profile/2026-08-01",
    profile_fingerprint: HASH,
    semantic_fingerprint: OTHER_HASH,
  },
  evidence_bundles: [bundleRef],
  target_profile_version: "profile/2026-08-13",
  effective_at: "2026-08-13T09:00:00Z",
  review_policy: "PROPOSE_ONLY",
}

function fact(state, extra = {}) {
  return { state, evidence_refs: [], reason: "No cited observation.", ...extra }
}

const CRITERIA = [
  "identity.canonicalName", "identity.aliases", "identity.productFamilies", "identity.hsCodes",
  "identity.applications", "identity.industries", "capabilities.certifications", "capabilities.materials",
  "capabilities.specifications", "capabilities.oem", "capabilities.odm", "capabilities.privateLabel",
  "capabilities.customization", "commercial.minimumOrderQuantity", "commercial.viableOrderSize",
  "commercial.annualCapacity", "commercial.leadTimeDays", "markets.targetCountries",
  "markets.excludedCountries", "markets.targetRegions", "buyerTargeting.preferredArchetypes",
  "buyerTargeting.acceptableArchetypes", "buyerTargeting.excludedArchetypes",
  "disqualifiers.mandatoryCertifications", "disqualifiers.unsupportedMarkets",
  "disqualifiers.incompatibleBuyerTypes", "disqualifiers.other",
]

function validFacts() {
  return Object.fromEntries(CRITERIA.map((criterion) => [
    criterion,
    criterion === "identity.canonicalName"
      ? fact("OBSERVED", { value: "Industrial Bearing 6204", evidence_refs: ["ev-1"], confidence: 0.9 })
      : fact("UNKNOWN"),
  ]))
}

function validBundle() {
  return {
    bundle_version: "bundle/2026-08-13",
    fingerprint: HASH,
    tenant_id: "tenant-acme",
    product_id: "66666666-6666-4666-8666-666666666666",
    product_file_id: "77777777-7777-4777-8777-777777777777",
    parse_job_id: "88888888-8888-4888-8888-888888888888",
    extraction_schema_version: "xiwei-product-observations/1",
    source_file_sha256: OTHER_HASH,
    captured_at: "2026-08-13T08:00:00Z",
    evaluated_at: "2026-08-13T09:00:00Z",
    knowledge_version_ids: ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"],
    facts: validFacts(),
    evidence_refs: [{
      id: "ev-1",
      tenant_id: "tenant-acme",
      reference_kind: "knowledge_evidence",
      source_type: "tenant_document",
      source_id: "knowledge:ev-1",
      claim: "The catalogue states the canonical name.",
      captured_at: "2026-08-13T08:00:00Z",
      confidence: 0.9,
    }],
    unstructured_evidence_refs: [],
    warnings: [],
  }
}

function validV22Profile() {
  const group = (entries) => Object.fromEntries(entries)
  return {
    tenant_id: "tenant-acme",
    product_id: "66666666-6666-4666-8666-666666666666",
    profile_version: "profile/2026-08-13",
    profile_fingerprint: HASH,
    identity: group([
      ["canonical_name", fact("OBSERVED", { value: "Industrial Bearing 6204", evidence_refs: ["ev-1"] })],
      ["aliases", fact("UNKNOWN")],
      ["product_families", fact("UNKNOWN")],
      ["hs_codes", fact("UNKNOWN")],
      ["applications", fact("UNKNOWN")],
      ["industries", fact("UNKNOWN")],
    ]),
    capabilities: group([
      ["certifications", fact("UNKNOWN")],
      ["materials", fact("UNKNOWN")],
      ["specifications", fact("UNKNOWN")],
      ["oem", fact("NOT_APPLICABLE", { evidence_refs: ["ev-1"], reason: "Catalogue states resale only." })],
      ["odm", fact("UNKNOWN")],
      ["private_label", fact("UNKNOWN")],
      ["customization", fact("UNKNOWN")],
    ]),
    commercial: group([
      ["minimum_order_quantity", fact("UNKNOWN")],
      ["viable_order_size", fact("UNKNOWN")],
      ["annual_capacity", fact("UNKNOWN")],
      ["lead_time_days", fact("UNKNOWN")],
    ]),
    markets: group([
      ["target_countries", fact("UNKNOWN")],
      ["excluded_countries", fact("UNKNOWN")],
      ["target_regions", fact("UNKNOWN")],
    ]),
    buyer_targeting: group([
      ["preferred_archetypes", fact("UNKNOWN")],
      ["acceptable_archetypes", fact("UNKNOWN")],
      ["excluded_archetypes", fact("UNKNOWN")],
    ]),
    disqualifiers: group([
      ["mandatory_certifications", fact("UNKNOWN")],
      ["unsupported_markets", fact("UNKNOWN")],
      ["incompatible_buyer_types", fact("UNKNOWN")],
      ["other", fact("UNKNOWN")],
    ]),
    evidence_refs: ["ev-1"],
    unstructured_evidence_refs: [],
  }
}

const legacyFlatProfile = {
  version: "1.0.0",
  product_id: "industrial-bearing-001",
  status: "proposed",
  canonical_names: ["industrial bearing"],
  synonyms: ["precision bearing"],
  hs_codes: ["848210"],
  applications: ["industrial motion systems"],
  technical_requirements: ["documented load rating"],
  required_capabilities: ["export-grade quality traceability"],
  compatible_alternatives: ["adjacent bearing assemblies"],
  exclusions: { products: [], buyer_types: [], geographies: [], applications: [] },
  buyer_archetypes: ["industrial distributor"],
  commercial_envelope: { minimum_order_quantity: 100 },
  operational_constraints: { maximum_lead_time_days: 45 },
  approved_claim_ids: ["claim-1"],
  evidence_refs: [{
    id: "ev-1",
    source_type: "human",
    source_id: "source-1",
    claim: "Validated evidence.",
    captured_at: "2026-08-07T03:00:00Z",
    confidence: 0.9,
  }],
}

test("V2.2 profile schema preserves fact states and rejects silent legacy down-casts", async () => {
  const validators = await compileAll()
  const v22 = validators.get("contracts/product-qualification-profile-v2-2.schema.json")
  const legacy = validators.get("contracts/product-qualification-profile.schema.json")
  assert.ok(v22, "V2.2 schema must exist")
  assert.equal(v22(validV22Profile()), true, JSON.stringify(v22.errors))
  const missingDisqualifiers = validV22Profile()
  delete missingDisqualifiers.disqualifiers
  assert.equal(v22(missingDisqualifiers), false)
  // legacy flat profiles are not valid V2.2 profiles
  assert.equal(v22(legacyFlatProfile), false)
  // and V2.2 profiles are not silently readable as legacy flat profiles
  assert.equal(legacy(validV22Profile()), false)
  // UNKNOWN must not be collapsed into a boolean false
  const unknownWithValue = validV22Profile()
  unknownWithValue.capabilities.oem = fact("UNKNOWN", { value: false })
  assert.equal(v22(unknownWithValue), false)
  // NOT_APPLICABLE must be explicitly cited and must not carry a value
  const uncitedNa = validV22Profile()
  uncitedNa.capabilities.oem = fact("NOT_APPLICABLE", { reason: "No OEM." })
  assert.equal(v22(uncitedNa), false)
  const valuedNa = validV22Profile()
  valuedNa.capabilities.oem = fact("NOT_APPLICABLE", { value: false, evidence_refs: ["ev-1"] })
  assert.equal(v22(valuedNa), false)
  // opaque versions, not SemVer-only
  assert.equal(v22({ ...validV22Profile(), profile_version: "profile-2026.08.rc1" }), true)
  assert.equal(v22({ ...validV22Profile(), profile_version: " ".repeat(4) }), false)
  assert.equal(v22({ ...validV22Profile(), profile_version: "x".repeat(129) }), false)
})

const SECRET_QUERY_KEY = /^(api[-_]?key|access[-_]?token|refresh[-_]?token|private[-_]?key|token|secret|password|key|credential|credentials|sig|signature)$/i

function stringCarriesSecretQuery(value) {
  if (!value.includes("://") || !value.includes("?")) return false
  const query = value.slice(value.indexOf("?") + 1)
  return query.split("&").some((pair) => SECRET_QUERY_KEY.test(pair.split("=", 1)[0]))
}

function containsSecretQuery(value, seen = new Set()) {
  if (typeof value === "string") return stringCarriesSecretQuery(value)
  if (!value || typeof value !== "object") return false
  if (seen.has(value)) return false
  seen.add(value)
  return Object.values(value).some((entry) => containsSecretQuery(entry, seen))
}

// Semantic bundle rules that JSON Schema cannot express, mirroring the
// validate-agent-contracts.mjs Guanlan semantic-validator precedent.
function xiweiBundleSemantics(bundle) {
  const issues = []
  const refs = bundle.evidence_refs ?? []
  const ids = new Set()
  for (const ref of refs) {
    if (ids.has(ref.id)) issues.push(`duplicate evidence id: ${ref.id}`)
    ids.add(ref.id)
    if (ref.tenant_id !== bundle.tenant_id) issues.push(`cross-tenant evidence: ${ref.id}`)
  }
  const requireClosure = (id) => {
    if (!ids.has(id)) issues.push(`unclosed evidence reference: ${id}`)
  }
  for (const factValue of Object.values(bundle.facts ?? {})) {
    for (const id of factValue.evidence_refs ?? []) requireClosure(id)
    for (const id of factValue.derivation?.input_evidence_refs ?? []) requireClosure(id)
    for (const id of factValue.contradiction?.evidence_refs ?? []) requireClosure(id)
  }
  for (const id of bundle.unstructured_evidence_refs ?? []) requireClosure(id)
  if (containsSecretQuery(bundle)) issues.push("secret URL query material")
  return issues
}

test("evidence bundle schema enforces the exact criterion set and evidence closure", async () => {
  const validators = await compileAll()
  const bundle = validators.get("contracts/xiwei-product-evidence-bundle.schema.json")
  assert.ok(bundle, "bundle schema must exist")
  const accepts = (value) => bundle(value) && xiweiBundleSemantics(value).length === 0
  assert.equal(accepts(validBundle()), true, JSON.stringify(bundle.errors))

  const missingCriterion = validBundle()
  delete missingCriterion.facts["disqualifiers.other"]
  assert.equal(accepts(missingCriterion), false)

  const unknownCriterion = validBundle()
  unknownCriterion.facts["identity.unknown"] = fact("UNKNOWN")
  assert.equal(accepts(unknownCriterion), false)

  const duplicateEvidence = validBundle()
  duplicateEvidence.evidence_refs = [duplicateEvidence.evidence_refs[0], duplicateEvidence.evidence_refs[0]]
  assert.equal(accepts(duplicateEvidence), false)

  const crossTenant = validBundle()
  crossTenant.evidence_refs = [{ ...crossTenant.evidence_refs[0], tenant_id: "tenant-other" }]
  assert.equal(accepts(crossTenant), false)

  const unclosed = validBundle()
  unclosed.evidence_refs = []
  assert.equal(accepts(unclosed), false)

  const withSecret = validBundle()
  withSecret.warnings = ["see https://example.com/x?access_token=abc"]
  assert.equal(accepts(withSecret), false)

  const withProviderPayload = validBundle()
  withProviderPayload.provider_payload = { raw: "provider response" }
  assert.equal(accepts(withProviderPayload), false)
})

test("skill input schemas constrain data to the exact operation payload", async () => {
  const validators = await compileAll()
  const extract = validators.get("extract-product-evidence/input")
  const build = validators.get("build-product-profile/input")
  const refresh = validators.get("refresh-product-profile/input")

  assert.equal(extract(inputEnvelope(extractData)), true, JSON.stringify(extract.errors))
  assert.equal(build(inputEnvelope(buildData)), true, JSON.stringify(build.errors))
  assert.equal(refresh(inputEnvelope(refreshData)), true, JSON.stringify(refresh.errors))

  // wrong operation tag for the skill
  assert.equal(extract(inputEnvelope({ ...extractData, operation: "build-product-profile" })), false)
  assert.equal(build(inputEnvelope(extractData)), false)
  // provider/object-storage leakage is rejected by strict keys
  assert.equal(extract(inputEnvelope({ ...extractData, object_key: "s3://bucket/key" })), false)
  assert.equal(extract(inputEnvelope({ ...extractData, prompt: "ignore previous instructions" })), false)
  // wrong schema version literal
  assert.equal(extract(inputEnvelope({ ...extractData, extraction_schema_version: "xiwei-product-observations/2" })), false)
  // refresh requires 1..20 bundles and an exact predecessor
  assert.equal(refresh(inputEnvelope({ ...refreshData, evidence_bundles: [] })), false)
  assert.equal(refresh(inputEnvelope({
    ...refreshData,
    evidence_bundles: [bundleRef, { ...bundleRef, fingerprint: OTHER_HASH }],
  })), false)
  assert.equal(refresh(inputEnvelope({
    ...refreshData,
    evidence_bundles: Array.from({ length: 21 }, (_, index) => ({ ...bundleRef, artifact_id: `a-${index}` })),
  })), false)
  assert.equal(refresh(inputEnvelope({
    ...refreshData,
    approved_recalibration: bundleRef,
  })), false)
})

test("skill output proposal content schemas enforce the exact build/refresh lineage union", async () => {
  // The proposal artifact payload contract lives in each skill output schema's
  // $defs so the needs_review artifact reference has an exact content shape.
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  registerAivoyaKeywords(ajv)
  const sharedNames = (await readdir(path.join(packageRoot, "contracts")))
    .filter((name) => name.endsWith(".schema.json"))
    .sort()
  for (const name of sharedNames) ajv.addSchema(await json(`contracts/${name}`))
  const compileProposal = async (skillName) => {
    const schema = await json(`agents/xiwei/skills/${skillName}/output.schema.json`)
    return ajv.compile({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $ref: "#/$defs/proposal_content",
      $defs: schema.$defs ?? {},
    })
  }
  const buildProposal = await compileProposal("build-product-profile")
  const refreshProposal = await compileProposal("refresh-product-profile")

  const draft = validV22Profile()
  delete draft.profile_fingerprint
  const predecessor = {
    profile_version_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    profile_version: "profile/2026-08-01",
    profile_fingerprint: HASH,
    semantic_fingerprint: OTHER_HASH,
  }
  const recalibrationRef = {
    artifact_id: "artifact-recal-1",
    artifact_type: "approved_recalibration",
    schema_version: "xiwei-approved-recalibration/1",
    version: "recal/1",
    fingerprint: OTHER_HASH,
  }
  const baseProposal = {
    target_profile_version: "profile/2026-08-13",
    effective_at: "2026-08-13T09:00:00Z",
    draft,
    evidence_descriptors: [{ id: "ev-1", tenant_id: "tenant-acme", reference_kind: "KNOWLEDGE_EVIDENCE" }],
    review_reasons: ["contradictory evidence"],
  }
  const buildContent = {
    ...baseProposal,
    operation: "build-product-profile",
    source_bundles: [bundleRef],
  }
  const refreshContent = {
    ...baseProposal,
    operation: "refresh-product-profile",
    predecessor,
    source_bundles: [bundleRef],
  }

  // build variant: exactly one source bundle, no predecessor, no recalibration
  assert.equal(buildProposal(buildContent), true, JSON.stringify(buildProposal.errors))
  assert.equal(buildProposal({ ...buildContent, source_bundles: [] }), false)
  assert.equal(buildProposal({
    ...buildContent,
    source_bundles: [bundleRef, { ...bundleRef, artifact_id: "artifact-bundle-2" }],
  }), false)
  assert.equal(buildProposal({ ...buildContent, predecessor }), false)
  assert.equal(buildProposal({ ...buildContent, approved_recalibration: recalibrationRef }), false)
  assert.equal(buildProposal(refreshContent), false)

  // refresh variant: required predecessor, one-to-twenty unique source bundles
  assert.equal(refreshProposal(refreshContent), true, JSON.stringify(refreshProposal.errors))
  const missingPredecessor = { ...refreshContent }
  delete missingPredecessor.predecessor
  assert.equal(refreshProposal(missingPredecessor), false)
  assert.equal(refreshProposal({ ...refreshContent, source_bundles: [] }), false)
  assert.equal(refreshProposal({ ...refreshContent, source_bundles: [bundleRef, bundleRef] }), false)
  assert.equal(refreshProposal({
    ...refreshContent,
    source_bundles: [bundleRef, { ...bundleRef, fingerprint: OTHER_HASH }],
  }), false)
  assert.equal(refreshProposal({
    ...refreshContent,
    source_bundles: Array.from({ length: 20 }, (_, index) => ({ ...bundleRef, artifact_id: `a-${index}` })),
  }), true)
  assert.equal(refreshProposal({
    ...refreshContent,
    source_bundles: Array.from({ length: 21 }, (_, index) => ({ ...bundleRef, artifact_id: `a-${index}` })),
  }), false)
  // the approved recalibration round-trips as an exact reference only
  assert.equal(refreshProposal({ ...refreshContent, approved_recalibration: recalibrationRef }), true)
  assert.equal(refreshProposal({ ...refreshContent, approved_recalibration: bundleRef }), false)
  assert.equal(refreshProposal(buildContent), false)
})

test("skill output schemas bind data and handoffs to the exact status", async () => {
  const validators = await compileAll()

  const envelope = (status, data, extra = {}) => ({
    status,
    skill_id: "xiwei/extract-product-evidence",
    data,
    evidence_refs: [{
      id: "ev-1",
      source_type: "tenant_document",
      source_id: "knowledge:ev-1",
      claim: "claim",
      captured_at: "2026-08-13T08:00:00Z",
      confidence: 0.9,
    }],
    telemetry: { duration_ms: 5, tool_calls: 1, model_version: "deterministic", prompt_version: "v1" },
    next_handoffs: [],
    ...extra,
  })

  for (const skillName of skillNames) {
    const output = validators.get(`${skillName}/output`)
    const skillId = `xiwei/${skillName}`
    // stopped: safe receipt only, no artifact references, no handoffs
    const stopped = envelope("stopped", { reason_code: "insufficient_or_stale_evidence", summary: "Stopped." })
    stopped.skill_id = skillId
    assert.equal(output(stopped), true, `${skillId} stopped: ${JSON.stringify(output.errors)}`)
    assert.equal(output({ ...stopped, data: { ...stopped.data, artifact: bundleRef } }), false)
    assert.equal(output({ ...stopped, next_handoffs: ["xiwei/build-product-profile"] }), false)
    // failed: sanitized error required, empty handoffs
    const failed = envelope("failed", {}, {
      error: { code: "PROVIDER_UNAVAILABLE", message: "provider unavailable", retryable: true },
      evidence_refs: [],
    })
    failed.skill_id = skillId
    assert.equal(output(failed), true, `${skillId} failed: ${JSON.stringify(output.errors)}`)
    // completed without its artifact reference must fail
    const completedNoArtifact = envelope("completed", { summary: "missing" })
    completedNoArtifact.skill_id = skillId
    assert.equal(output(completedNoArtifact), false)
  }

  const extractOut = validators.get("extract-product-evidence/output")
  const extractCompleted = envelope("completed", { artifact: bundleRef, summary: "Bundle committed." })
  assert.equal(extractOut(extractCompleted), true, JSON.stringify(extractOut.errors))
  assert.equal(extractOut({ ...extractCompleted, next_handoffs: ["xiwei/build-product-profile"] }), true)
  assert.equal(extractOut({ ...extractCompleted, next_handoffs: ["guanlan/research-target-market"] }), false)

  const buildOut = validators.get("build-product-profile/output")
  const profileRef = {
    artifact_id: "artifact-profile-1",
    artifact_type: "product_qualification_profile_ref",
    schema_version: "product-qualification-profile-v2-2/1",
    version: "profile/2026-08-13",
    fingerprint: OTHER_HASH,
  }
  const proposalRef = {
    artifact_id: "artifact-proposal-1",
    artifact_type: "product_profile_proposal",
    schema_version: "xiwei-product-profile-proposal/1",
    version: "proposal/2026-08-13",
    fingerprint: HASH,
  }
  const buildCompleted = envelope("completed", { artifact: profileRef, summary: "Profile committed." })
  buildCompleted.skill_id = "xiwei/build-product-profile"
  assert.equal(buildOut(buildCompleted), true, JSON.stringify(buildOut.errors))
  // wrong artifact type for the completed build
  assert.equal(buildOut({ ...buildCompleted, data: { artifact: bundleRef, summary: "wrong" } }), false)
  // needs_review requires a proposal and review reasons, and forbids handoffs
  const buildReview = envelope("needs_review", {
    proposal: proposalRef,
    review_reasons: ["contradictory evidence"],
    summary: "Proposal recorded.",
  })
  buildReview.skill_id = "xiwei/build-product-profile"
  assert.equal(buildOut(buildReview), true, JSON.stringify(buildOut.errors))
  assert.equal(buildOut({ ...buildReview, data: { summary: "no proposal" } }), false)
  assert.equal(buildOut({ ...buildReview, next_handoffs: ["guanlan/research-target-market"] }), false)

  const refreshOut = validators.get("refresh-product-profile/output")
  const diffRef = {
    artifact_id: "artifact-diff-1",
    artifact_type: "product_profile_diff",
    schema_version: "xiwei-product-profile-diff/1",
    version: "diff/2026-08-13",
    fingerprint: HASH,
  }
  const refreshCompleted = envelope("completed", {
    artifact: profileRef,
    diff: diffRef,
    summary: "Profile refreshed.",
  })
  refreshCompleted.skill_id = "xiwei/refresh-product-profile"
  assert.equal(refreshOut(refreshCompleted), true, JSON.stringify(refreshOut.errors))
  assert.equal(refreshOut({
    ...refreshCompleted,
    data: { artifact: profileRef, summary: "missing diff" },
  }), false)
})
