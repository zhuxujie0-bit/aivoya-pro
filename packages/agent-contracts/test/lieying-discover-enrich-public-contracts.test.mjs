import assert from "node:assert/strict"
import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import test from "node:test"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"

import {
  lieyingCandidateCompanySetArtifactSchema,
  lieyingDiscoverBuyersInputSchema,
  lieyingDiscoverBuyersResultSchema,
  lieyingEnrichedContactSetArtifactSchema,
  lieyingEnrichBuyerContactsInputSchema,
  lieyingEnrichBuyerContactsResultSchema,
  toLieyingDiscoverBuyersInputManifest,
  toLieyingDiscoverBuyersResultManifest,
  toLieyingEnrichBuyerContactsInputManifest,
  toLieyingEnrichBuyerContactsResultManifest,
} from "@aivoya/contracts"

const packageRoot = path.resolve(import.meta.dirname, "..")

async function ajvWithSharedContracts() {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  const contractRoot = path.join(packageRoot, "contracts")
  for (const file of await readdir(contractRoot)) {
    if (file.endsWith(".schema.json")) {
      const schema = JSON.parse(await readFile(path.join(contractRoot, file), "utf8"))
      ajv.addSchema(schema, schema.$id)
    }
  }
  return ajv
}

async function publicSkillValidator(ajv, skill) {
  const schema = JSON.parse(await readFile(path.join(packageRoot, "agents", "lieying", "skills", skill, "output.schema.json"), "utf8"))
  return ajv.compile(schema)
}

const TENANT = "11111111-1111-4111-8111-111111111111"
const CONTEXT = {
  tenantId: TENANT,
  actorId: "22222222-2222-4222-8222-222222222222",
  agentId: "lieying",
  agentRunId: "33333333-3333-4333-8333-333333333333",
  skillRunId: "44444444-4444-4444-8444-444444444444",
  productProfileVersion: "product-profile/1.0.0",
  productProfileFingerprint: "b".repeat(64),
  idempotencyKey: "public-parity",
  asOf: "2026-08-14T00:00:00.000Z",
}
const TELEMETRY = { durationMs: 0, toolCalls: 0, modelVersion: "lieying-discover-enrich-deterministic/1", promptVersion: "none/1" }
const EVIDENCE_REF = {
  id: "ev-1",
  tenantId: TENANT,
  referenceKind: "canonical_external",
  sourceType: "public_business",
  sourceId: "normalized",
  claim: "Normalized observation.",
  capturedAt: "2026-08-14T00:00:00.000Z",
  confidence: 0.8,
  critical: false,
}

function discoverArtifact() {
  return lieyingCandidateCompanySetArtifactSchema.parse({
    artifactId: "candidate-company-set:" + "a".repeat(64),
    artifactType: "candidate_company_set",
    schemaVersion: "candidate-company-set/v1",
    version: "1.0.0",
    fingerprint: "a".repeat(64),
    contentFingerprint: "a".repeat(64),
    tenantId: TENANT,
    entityId: "discovery-run-1",
    productProfileVersion: "product-profile/1.0.0",
    productProfileFingerprint: "b".repeat(64),
    searchStrategyVersion: "buyer-search-strategy/1.0.0",
    searchStrategyFingerprint: "c".repeat(64),
    discoveryRunId: "discovery-run-1",
    candidates: [{
      id: "candidate-1", fingerprint: "d".repeat(64), tenantId: TENANT, companyName: "Northstar Pumps",
      domains: ["northstar.example"], providerIdentityKeys: ["trade-index:buyer-1"], sourceCandidateIds: ["candidate-1"], evidenceIds: ["ev-1"],
      facts: [{ key: "country", state: "OBSERVED", value: "US", evidenceIds: ["ev-1"] }],
    }],
    deduplicationGroups: [],
    conflicts: [],
    providerUsage: [{ providerId: "trade-index", providerRequestId: "request-1", adapterId: "trade-index-normalized/1", usage: { providerCalls: 1, resultCount: 1, credits: 1, state: "OK" } }],
    evidenceIds: ["ev-1"],
    warnings: [],
  })
}

function enrichArtifact() {
  return lieyingEnrichedContactSetArtifactSchema.parse({
    artifactId: "enriched-contact-set:" + "e".repeat(64),
    artifactType: "enriched_contact_set",
    schemaVersion: "enriched-contact-set/v1",
    version: "1.0.0",
    fingerprint: "e".repeat(64),
    contentFingerprint: "e".repeat(64),
    tenantId: TENANT,
    entityId: "company-1",
    productProfileVersion: "product-profile/1.0.0",
    productProfileFingerprint: "b".repeat(64),
    resolvedCompanyId: "company-1",
    verifiedCompanyArtifactId: "verified-company-1",
    verifiedCompanyFingerprint: "f".repeat(64),
    companyDomain: "northstar.example",
    providerIdentityKeys: ["contact-index:company-1"],
    suppression: { state: "UNKNOWN", evidenceIds: [] },
    contacts: [{
      contactId: "contact-1", providerContactId: "provider-contact-1", displayName: "Riley Chen", title: "Procurement Director",
      role: "purchasing", employerState: "CURRENT",
      reachability: [{ type: "email", state: "CURRENT", verified: true, addressFingerprint: "1".repeat(64), evidenceIds: ["ev-1"] }],
      evidenceIds: ["ev-1"], warnings: [],
    }],
    conflicts: [],
    evidenceIds: ["ev-1"],
    warnings: [],
  })
}

function runtimeResultFor(skillId, status) {
  const completed = skillId === "lieying/discover-buyers"
    ? { artifact: discoverArtifact(), discoveryRunId: "discovery-run-1", warnings: [] }
    : { artifact: enrichArtifact(), resolvedCompanyId: "company-1", warnings: [] }
  const data = status === "completed"
    ? completed
    : status === "needs_review"
      ? { reasonCode: "partial_or_stale_response", summary: "Diagnostic receipt.", evidenceIds: ["ev-1"] }
      : status === "stopped"
        ? { reasonCode: "no_usable_candidates", summary: "Terminal receipt.", evidenceIds: [], ...(skillId === "lieying/enrich-buyer-contacts" ? { suppression: { state: "CURRENT", evidenceIds: [] } } : {}) }
        : { reasonCode: "LIEYING_INPUT_INVALID", summary: "Failure receipt.", evidenceIds: [] }
  return {
    status,
    skillId,
    data,
    evidenceRefs: status === "completed" || status === "needs_review" ? [EVIDENCE_REF] : [],
    telemetry: TELEMETRY,
    nextHandoffs: status === "completed" ? [skillId === "lieying/discover-buyers" ? "lieying/verify-company-identity" : "zhiyin/score-buyer-opportunity"] : [],
    ...(status === "failed" ? { error: { code: "LIEYING_INPUT_INVALID", message: "safe failure", retryable: false } } : {}),
  }
}

const SKILLS = [
  ["lieying/discover-buyers", "discover-buyers", lieyingDiscoverBuyersResultSchema, toLieyingDiscoverBuyersResultManifest],
  ["lieying/enrich-buyer-contacts", "enrich-buyer-contacts", lieyingEnrichBuyerContactsResultSchema, toLieyingEnrichBuyerContactsResultManifest],
]

for (const [skillId, dir, resultSchema, toManifest] of SKILLS) {
  for (const status of ["completed", "needs_review", "stopped", "failed"]) {
    test(`${skillId} ${status} runtime output is exactly valid against the public snake_case schema`, async () => {
      const ajv = await ajvWithSharedContracts()
      const validate = await publicSkillValidator(ajv, dir)
      const result = resultSchema.parse(runtimeResultFor(skillId, status))
      const manifest = toManifest(result)
      assert.equal(validate(manifest), true, JSON.stringify(validate.errors))
    })
  }
}

test("public needs_review branch must require the non-empty diagnostic evidence ids the runtime emits", async () => {
  const ajv = await ajvWithSharedContracts()
  for (const [skillId, dir, resultSchema, toManifest] of SKILLS) {
    const validate = await publicSkillValidator(ajv, dir)
    const result = resultSchema.parse(runtimeResultFor(skillId, "needs_review"))
    const manifest = structuredClone(toManifest(result))
    manifest.data.evidence_ids = []
    assert.equal(validate(manifest), false, `${skillId} needs_review without diagnostic evidence ids must be rejected`)
  }
})

test("public completed branch must require the complete runtime artifact body", async () => {
  const ajv = await ajvWithSharedContracts()
  const discoverValidate = await publicSkillValidator(ajv, "discover-buyers")
  const discover = structuredClone(toLieyingDiscoverBuyersResultManifest(lieyingDiscoverBuyersResultSchema.parse(runtimeResultFor("lieying/discover-buyers", "completed"))))
  for (const field of ["product_profile_version", "product_profile_fingerprint", "search_strategy_version", "search_strategy_fingerprint", "candidates", "deduplication_groups", "conflicts", "provider_usage", "warnings"]) {
    const broken = structuredClone(discover)
    delete broken.data.artifact[field]
    assert.equal(discoverValidate(broken), false, `discover artifact without ${field} must be rejected`)
  }
  const candidateBroken = structuredClone(discover)
  delete candidateBroken.data.artifact.candidates[0].facts
  assert.equal(discoverValidate(candidateBroken), false, "discover candidate without preserved facts must be rejected")

  const enrichValidate = await publicSkillValidator(ajv, "enrich-buyer-contacts")
  const enrich = structuredClone(toLieyingEnrichBuyerContactsResultManifest(lieyingEnrichBuyerContactsResultSchema.parse(runtimeResultFor("lieying/enrich-buyer-contacts", "completed"))))
  for (const field of ["product_profile_version", "verified_company_fingerprint", "provider_identity_keys", "suppression", "contacts", "conflicts", "warnings"]) {
    const broken = structuredClone(enrich)
    delete broken.data.artifact[field]
    assert.equal(enrichValidate(broken), false, `enrich artifact without ${field} must be rejected`)
  }
})

test("public preserved_fact.value must match runtime scalar-only semantics", async () => {
  const ajv = await ajvWithSharedContracts()
  const discoverValidate = await publicSkillValidator(ajv, "discover-buyers")
  const discover = structuredClone(toLieyingDiscoverBuyersResultManifest(lieyingDiscoverBuyersResultSchema.parse(runtimeResultFor("lieying/discover-buyers", "completed"))))
  assert.equal(discoverValidate(structuredClone(discover)), true, JSON.stringify(discoverValidate.errors))
  for (const nonScalar of [["US"], { country: "US" }]) {
    const broken = structuredClone(discover)
    broken.data.artifact.candidates[0].facts[0].value = nonScalar
    assert.equal(discoverValidate(broken), false, `preserved_fact.value ${JSON.stringify(nonScalar)} is not a runtime scalar and must be rejected`)
  }
  for (const emptyString of ["", " "]) {
    const broken = structuredClone(discover)
    broken.data.artifact.candidates[0].facts[0].value = emptyString
    assert.equal(discoverValidate(broken), false, `preserved_fact.value ${JSON.stringify(emptyString)} is not a runtime-valid non-empty trimmed string and must be rejected`)
  }
})

test("public input schemas accept exactly the runtime input manifests", async () => {
  const ajv = await ajvWithSharedContracts()
  const discoverInput = lieyingDiscoverBuyersInputSchema.parse({
    context: CONTEXT,
    data: {
      strategyArtifact: {
        artifactId: "strategy-1", artifactType: "buyer_search_strategy", schemaVersion: "buyer-search-strategy/v1", version: "buyer-search-strategy/1.0.0", fingerprint: "a".repeat(64), contentFingerprint: "c".repeat(64), tenantId: TENANT, entityId: "product-1",
      },
      responseFixtureIds: ["response-1"],
      expectedResponses: [{
        fixtureId: "response-1", adapterId: "trade-index-normalized/1", adapterVersion: "1.0.0", policyVersion: "license/1",
        providerId: "trade-index", providerRequestId: "request-1", requestFingerprint: "d".repeat(64), requestedAt: "2026-08-13T00:00:00.000Z", idempotencyKey: "discover-1",
      }],
      budget: { maxProviderCalls: 1, maxResults: 10, maxCredits: 10 },
    },
    evidenceRefs: [EVIDENCE_REF],
  })
  const discoverSchema = JSON.parse(await readFile(path.join(packageRoot, "agents", "lieying", "skills", "discover-buyers", "input.schema.json"), "utf8"))
  const validateDiscoverInput = ajv.compile(discoverSchema)
  const discoverManifest = toLieyingDiscoverBuyersInputManifest(discoverInput)
  assert.equal(validateDiscoverInput(discoverManifest), true, JSON.stringify(validateDiscoverInput.errors))
  const missingExpectation = structuredClone(discoverManifest)
  delete missingExpectation.data.expected_responses
  assert.equal(validateDiscoverInput(missingExpectation), false)

  const enrichInput = lieyingEnrichBuyerContactsInputSchema.parse({
    context: CONTEXT,
    data: {
      verifiedCompanyArtifact: {
        artifactId: "verified-1", artifactType: "verified_company_identity", schemaVersion: "verified-company-identity/v1", version: "1.0.0", fingerprint: "a".repeat(64), contentFingerprint: "c".repeat(64), tenantId: TENANT, entityId: "company-1", evidenceIds: ["ev-1"],
      },
      candidateArtifact: {
        artifactId: "candidate-1", artifactType: "candidate_company", schemaVersion: "candidate-company/v1", version: "1.0.0", fingerprint: "d".repeat(64), contentFingerprint: "e".repeat(64), tenantId: TENANT, entityId: "candidate-company:1", rawEvidenceIds: ["ev-1"],
      },
      responseFixtureIds: ["contact-response-1"],
      expectedResponse: {
        fixtureId: "contact-response-1", adapterId: "contact-index-normalized/1", adapterVersion: "1.0.0", policyVersion: "license/1",
        providerId: "contact-index", providerRequestId: "contact-request-1", requestFingerprint: "f".repeat(64), requestedAt: "2026-08-13T00:00:00.000Z", idempotencyKey: "enrich-1",
        strategyVersion: "buyer-search-strategy/1.0.0", strategyFingerprint: "1".repeat(64),
      },
      suppression: { state: "UNKNOWN", evidenceIds: [] },
    },
    evidenceRefs: [EVIDENCE_REF],
  })
  const enrichSchema = JSON.parse(await readFile(path.join(packageRoot, "agents", "lieying", "skills", "enrich-buyer-contacts", "input.schema.json"), "utf8"))
  const validateEnrichInput = ajv.compile(enrichSchema)
  const enrichManifest = toLieyingEnrichBuyerContactsInputManifest(enrichInput)
  assert.equal(validateEnrichInput(enrichManifest), true, JSON.stringify(validateEnrichInput.errors))
  const selfReported = structuredClone(enrichManifest)
  selfReported.data.company_domain = "caller.example"
  assert.equal(validateEnrichInput(selfReported), false, "caller self-reported company_domain must be rejected")
  const missingCandidate = structuredClone(enrichManifest)
  delete missingCandidate.data.candidate_artifact
  assert.equal(validateEnrichInput(missingCandidate), false, "trusted candidate lineage identity is required")
})
