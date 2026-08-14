import assert from "node:assert/strict"
import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import test from "node:test"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"

import { registerAivoyaKeywords } from "../scripts/ajv-keywords.mjs"
import * as contractValidator from "../scripts/validate-agent-contracts.mjs"

const packageRoot = path.resolve(import.meta.dirname, "..")
const HASHES = {
  profile: "aba618aecae6c35c14e67614dda992115719ec90ce5fe2134ddfe83cbfa7b4bb",
  brief: "171e581790f84ee4e22265b35a6b00edf2558a8f36f49662c8099478487cc157",
  strategy: "860dca31eb85b024e5cb7bc7a93b7763eb230f470e95aec0a94da1c9eb452664",
}
const skillNames = [
  "research-target-market",
  "design-buyer-search",
  "monitor-market-signals",
]

async function json(relativePath) {
  return JSON.parse(await readFile(path.join(packageRoot, relativePath), "utf8"))
}

async function compileSchemas() {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  registerAivoyaKeywords(ajv)
  const contractRoot = path.join(packageRoot, "contracts")
  const sharedSchemas = (await readdir(contractRoot))
    .filter((name) => name.endsWith(".schema.json"))
    .sort()
  for (const name of sharedSchemas) ajv.addSchema(await json(`contracts/${name}`))

  const validators = new Map()
  for (const skillName of skillNames) {
    for (const direction of ["input", "output"]) {
      const schema = await json(`agents/guanlan/skills/${skillName}/${direction}.schema.json`)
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
      product_profile_version: "seller-profile/rev-A",
      idempotency_key: "guanlan-input-1",
      as_of: "2026-08-10T08:00:00Z",
    },
    data,
    evidence_refs: [],
  }
}

function publicEvidence(id, tenantId = "tenant-acme") {
  return {
    id,
    tenant_id: tenantId,
    reference_kind: "canonical_external",
    source_type: "public_business",
    source_id: `source-${id}`,
    claim: `Evidence claim for ${id}.`,
    captured_at: "2026-08-09T08:00:00Z",
    confidence: 0.9,
  }
}

const profileRef = {
  artifact_id: "profile-ref-1",
  artifact_type: "product_qualification_profile_ref",
  schema_version: "product-qualification-profile-v2-2/1",
  tenant_id: "tenant-acme",
  product_id: "product-industrial-pumps",
  entity_id: "product-industrial-pumps",
  version: "seller-profile/rev-A",
  fingerprint: HASHES.profile,
  content_fingerprint: HASHES.profile,
}
const marketBriefRef = {
  artifact_id: "market-brief-1",
  artifact_type: "market_brief",
  schema_version: "market-brief/v1",
  tenant_id: "tenant-acme",
  product_id: "product-industrial-pumps",
  entity_id: "product-industrial-pumps",
  version: "market-brief/1.0.0",
  fingerprint: HASHES.brief,
  content_fingerprint: HASHES.brief,
}
const searchStrategyRef = {
  artifact_id: "search-strategy-1",
  artifact_type: "buyer_search_strategy",
  schema_version: "buyer-search-strategy/v1",
  tenant_id: "tenant-acme",
  product_id: "product-industrial-pumps",
  entity_id: "product-industrial-pumps",
  version: "buyer-search-strategy/1.0.0",
  fingerprint: HASHES.strategy,
  content_fingerprint: HASHES.strategy,
}
const researchProfileRef = {
  artifact_type: "product_profile",
  tenant_id: "tenant-acme",
  product_id: "product-industrial-pumps",
  version: "seller-profile/rev-A",
  fingerprint: HASHES.profile,
}

const validInputs = {
  "research-target-market": inputEnvelope({
    profile_ref: researchProfileRef,
    target_geographies: ["DE", "NL"],
  }),
  "design-buyer-search": inputEnvelope({
    profile_ref: profileRef,
    market_brief_ref: marketBriefRef,
    target_strategy_version: "buyer-search-strategy/1.0.0",
    policy: {
      max_results: 250,
      max_provider_calls: 12,
      max_credits: 500,
      freshness_window_days: 30,
    },
    market_evidence: [],
    evidence_refs: [],
  }),
  "monitor-market-signals": inputEnvelope({
    profile_ref: profileRef,
    market_brief_ref: marketBriefRef,
    search_strategy_ref: searchStrategyRef,
    signals: [],
    materiality_policy: { minimum_score: 0.7 },
    market_evidence: [],
    evidence_refs: [],
  }),
}

function assertValid(validate, value) {
  assert.equal(validate(value), true, JSON.stringify(validate.errors, null, 2))
}

function assertInvalid(validate, value) {
  assert.equal(validate(value), false, "expected schema validation to reject the document")
}

function inputSemanticIssues(skillId, input) {
  assert.equal(
    typeof contractValidator.validateGuanlanInputSemantics,
    "function",
    "validateGuanlanInputSemantics must be exported by the contract validator",
  )
  return contractValidator.validateGuanlanInputSemantics(skillId, input)
}

function outputSemanticIssues(skillId, output, input) {
  assert.equal(
    typeof contractValidator.validateGuanlanOutputSemantics,
    "function",
    "validateGuanlanOutputSemantics must be exported by the contract validator",
  )
  return contractValidator.validateGuanlanOutputSemantics(skillId, output, input)
}

const validators = await compileSchemas()
const fixtureNames = (skillName) => skillName === "design-buyer-search" || skillName === "monitor-market-signals"
  ? ["success", "needs-review", "stop", "failed"]
  : ["success", "stop"]
const outputFixtures = Object.fromEntries(await Promise.all(skillNames.flatMap((skillName) =>
  fixtureNames(skillName).map(async (fixtureName) => [
    `${skillName}/${fixtureName}`,
    await json(`agents/guanlan/skills/${skillName}/fixtures/${fixtureName}.json`),
  ]),
)))
const pairedInputFixtures = Object.fromEntries(await Promise.all(
  ["design-buyer-search", "monitor-market-signals"].flatMap((skillName) =>
    fixtureNames(skillName).map(async (fixtureName) => [
      `${skillName}/${fixtureName}`,
      await json(`agents/guanlan/skills/${skillName}/fixtures/inputs/${fixtureName}.json`),
    ]),
  ),
))

test("compiles all Guanlan market schemas and accepts typed inputs and fixtures", () => {
  for (const skillName of skillNames) {
    assertValid(validators.get(`${skillName}/input`), validInputs[skillName])
    assert.deepEqual(inputSemanticIssues(`guanlan/${skillName}`, validInputs[skillName]), [])
    for (const fixtureName of fixtureNames(skillName)) {
      const fixture = outputFixtures[`${skillName}/${fixtureName}`]
      const pairedInput = pairedInputFixtures[`${skillName}/${fixtureName}`]
      if (pairedInput) {
        assertValid(validators.get(`${skillName}/input`), pairedInput)
        assert.deepEqual(inputSemanticIssues(`guanlan/${skillName}`, pairedInput), [])
      }
      assertValid(validators.get(`${skillName}/output`), fixture)
      assert.deepEqual(outputSemanticIssues(`guanlan/${skillName}`, fixture, pairedInput), [])
    }
  }
})

test("accepts opaque product profile versions across Guanlan inputs and outputs", () => {
  const version = "seller-profile/rev-A"
  for (const skillName of skillNames) {
    const input = structuredClone(validInputs[skillName])
    input.context.product_profile_version = version
    input.data.profile_ref.version = version
    assertValid(validators.get(`${skillName}/input`), input)

    const output = structuredClone(outputFixtures[skillName === "monitor-market-signals" ? "monitor-market-signals/needs-review" : `${skillName}/success`])
    const outputData = skillName === "monitor-market-signals" ? output.data.proposal : output.data
    outputData.product_profile_version = version
    if (skillName === "monitor-market-signals") outputData.affected_artifacts[0] = version
    assertValid(validators.get(`${skillName}/output`), output)
  }
})

test("retains legacy product-profile versions as opaque values when lineage matches exactly", () => {
  const version = "product-profile/1.0.0"
  for (const skillName of skillNames) {
    const input = structuredClone(validInputs[skillName])
    input.context.product_profile_version = version
    input.data.profile_ref.version = version
    assertValid(validators.get(`${skillName}/input`), input)
    assert.deepEqual(inputSemanticIssues(`guanlan/${skillName}`, input), [])

    const output = structuredClone(outputFixtures[skillName === "monitor-market-signals" ? "monitor-market-signals/needs-review" : `${skillName}/success`])
    const outputData = skillName === "monitor-market-signals" ? output.data.proposal : output.data
    outputData.product_profile_version = version
    if (skillName === "monitor-market-signals") outputData.affected_artifacts[0] = version
    assertValid(validators.get(`${skillName}/output`), output)
    assert.deepEqual(outputSemanticIssues(`guanlan/${skillName}`, output, validInputs[skillName]), [])
  }
})

test("rejects invalid opaque product profile versions across Guanlan inputs and outputs", () => {
  for (const version of ["", "   ", "x".repeat(129), "seller-profile/rev-\nA", "seller-profile/rev-\tA"]) {
    for (const skillName of skillNames) {
      const input = structuredClone(validInputs[skillName])
      input.context.product_profile_version = version
      input.data.profile_ref.version = version
      assertInvalid(validators.get(`${skillName}/input`), input)

      const output = structuredClone(outputFixtures[skillName === "monitor-market-signals" ? "monitor-market-signals/needs-review" : `${skillName}/success`])
      const outputData = skillName === "monitor-market-signals" ? output.data.proposal : output.data
      outputData.product_profile_version = version
      if (skillName === "monitor-market-signals") outputData.affected_artifacts[0] = version
      assertInvalid(validators.get(`${skillName}/output`), output)
    }
  }
})

test("rejects nested reserved namespaces for public strategy versions", () => {
  for (const version of [
    "buyer-search-strategy/market-brief/rev-A",
    "buyer-search-strategy/market-signal-change-proposal/rev-A",
    "buyer-search-strategy/profile/rev-A",
    "buyer-search-strategy/buyer-discovery/rev-A",
    "buyer-search-strategy/xiwei-product-rev-A",
  ]) {
    for (const skillName of ["design-buyer-search", "monitor-market-signals"]) {
      const input = structuredClone(validInputs[skillName])
      input.data.target_strategy_version = version
      if (skillName === "monitor-market-signals") input.data.search_strategy_ref.version = version
      assertInvalid(validators.get(`${skillName}/input`), input)
    }
  }
})

test("requires explicit market evidence on public design and monitor inputs", () => {
  for (const skillName of ["design-buyer-search", "monitor-market-signals"]) {
    const input = structuredClone(validInputs[skillName])
    delete input.data.market_evidence
    assertInvalid(validators.get(`${skillName}/input`), input)
  }
})

test("requires full public evidence closure across market metadata, signals, and envelope refs", () => {
  const design = structuredClone(validInputs["design-buyer-search"])
  design.data.evidence_refs = ["ev-design"]
  design.data.market_evidence = [{ id: "ev-design", evidence_type: "public_business" }]
  design.evidence_refs = [publicEvidence("ev-design")]
  assertValid(validators.get("design-buyer-search/input"), design)
  assert.deepEqual(inputSemanticIssues("guanlan/design-buyer-search", design), [])

  const monitor = structuredClone(validInputs["monitor-market-signals"])
  monitor.data.evidence_refs = ["ev-monitor"]
  monitor.data.market_evidence = [{ id: "ev-monitor", evidence_type: "public_business" }]
  monitor.data.signals = [{
    id: "signal-1",
    signal_type: "demand",
    state: "CONFIRMED",
    score: 0.9,
    baseline_score: 0.1,
    statement: "Demand changed.",
    evidence_refs: ["ev-monitor"],
    observed_at: "2026-08-10T00:00:00Z",
  }]
  monitor.evidence_refs = [publicEvidence("ev-monitor")]
  assertValid(validators.get("monitor-market-signals/input"), monitor)
  assert.deepEqual(inputSemanticIssues("guanlan/monitor-market-signals", monitor), [])

  const designMissing = structuredClone(design)
  designMissing.evidence_refs = []
  assertValid(validators.get("design-buyer-search/input"), designMissing)
  assert.match(inputSemanticIssues("guanlan/design-buyer-search", designMissing).join("; "), /evidence/i)

  const monitorMissing = structuredClone(monitor)
  monitorMissing.evidence_refs = []
  assertValid(validators.get("monitor-market-signals/input"), monitorMissing)
  assert.match(inputSemanticIssues("guanlan/monitor-market-signals", monitorMissing).join("; "), /evidence/i)

  const extra = structuredClone(design)
  extra.data.evidence_refs = []
  extra.data.market_evidence = []
  extra.evidence_refs = [publicEvidence("ev-extra")]
  assertValid(validators.get("design-buyer-search/input"), extra)
  assert.match(inputSemanticIssues("guanlan/design-buyer-search", extra).join("; "), /evidence/i)

  const duplicate = structuredClone(design)
  duplicate.evidence_refs = [publicEvidence("ev-design"), { ...publicEvidence("ev-design"), claim: "Conflicting duplicate." }]
  assertValid(validators.get("design-buyer-search/input"), duplicate)
  assert.match(inputSemanticIssues("guanlan/design-buyer-search", duplicate).join("; "), /duplicate/i)

  const crossTenant = structuredClone(design)
  crossTenant.evidence_refs = [publicEvidence("ev-design", "tenant-other")]
  assertValid(validators.get("design-buyer-search/input"), crossTenant)
  assert.match(inputSemanticIssues("guanlan/design-buyer-search", crossTenant).join("; "), /tenant/i)
})

test("requires full tenant-bound AgentEvidenceRef objects on public design and monitor inputs", () => {
  for (const skillName of ["design-buyer-search", "monitor-market-signals"]) {
    const input = structuredClone(validInputs[skillName])
    input.data.evidence_refs = ["ev-full"]
    input.data.market_evidence = [{ id: "ev-full", evidence_type: "public_business" }]
    if (skillName === "monitor-market-signals") {
      input.data.signals = [{
        id: "signal-full",
        signal_type: "demand",
        state: "CONFIRMED",
        score: 0.9,
        baseline_score: 0.1,
        statement: "Demand changed.",
        evidence_refs: ["ev-full"],
        observed_at: "2026-08-10T00:00:00Z",
      }]
    }
    input.evidence_refs = [publicEvidence("ev-full")]
    assertValid(validators.get(`${skillName}/input`), input)

    const missingTenant = structuredClone(input)
    delete missingTenant.evidence_refs[0].tenant_id
    assertInvalid(validators.get(`${skillName}/input`), missingTenant)
    assert.match(inputSemanticIssues(`guanlan/${skillName}`, missingTenant).join("; "), /tenant/i)

    const missingKind = structuredClone(input)
    delete missingKind.evidence_refs[0].reference_kind
    assertInvalid(validators.get(`${skillName}/input`), missingKind)
    assert.match(inputSemanticIssues(`guanlan/${skillName}`, missingKind).join("; "), /reference.kind/i)

    for (const requiredField of ["id", "source_type", "source_id", "claim", "captured_at", "confidence"]) {
      const missingRequired = structuredClone(input)
      delete missingRequired.evidence_refs[0][requiredField]
      assertInvalid(validators.get(`${skillName}/input`), missingRequired)
    }

    const allOptionalFields = structuredClone(input)
    Object.assign(allOptionalFields.evidence_refs[0], {
      observed_at: "2026-08-09T07:30:00Z",
      expires_at: "2026-09-09T08:00:00Z",
      critical: true,
    })
    assertValid(validators.get(`${skillName}/input`), allOptionalFields)
  }
})

test("rejects artifact refs whose entity_id is not their product_id", () => {
  for (const skillName of ["design-buyer-search", "monitor-market-signals"]) {
    for (const refName of ["profile_ref", "market_brief_ref", ...(skillName === "monitor-market-signals" ? ["search_strategy_ref"] : [])]) {
      const input = structuredClone(validInputs[skillName])
      input.data[refName].entity_id = "product-other"
      assertValid(validators.get(`${skillName}/input`), input)
      assert.match(inputSemanticIssues(`guanlan/${skillName}`, input).join("; "), /entity_id lineage mismatch/)
    }
  }
})

test("rejects coordinated product drift that leaves artifact entity lineage behind", () => {
  for (const skillName of ["design-buyer-search", "monitor-market-signals"]) {
    const input = structuredClone(validInputs[skillName])
    const refs = ["profile_ref", "market_brief_ref", ...(skillName === "monitor-market-signals" ? ["search_strategy_ref"] : [])]
    for (const refName of refs) input.data[refName].product_id = "product-other"
    assertValid(validators.get(`${skillName}/input`), input)
    assert.match(inputSemanticIssues(`guanlan/${skillName}`, input).join("; "), /entity_id lineage mismatch/)
  }
})

test("requires exact public status routing and handoff cells", () => {
  const designOutput = validators.get("design-buyer-search/output")
  const designCompleted = structuredClone(outputFixtures["design-buyer-search/success"])
  designCompleted.next_handoffs = []
  assertInvalid(designOutput, designCompleted)

  const designReview = structuredClone(outputFixtures["design-buyer-search/needs-review"])
  designReview.next_handoffs = ["lieying/discover-buyers"]
  assertInvalid(designOutput, designReview)

  const designStopped = structuredClone(outputFixtures["design-buyer-search/stop"])
  designStopped.next_handoffs = ["lieying/discover-buyers"]
  assertInvalid(designOutput, designStopped)

  const monitorOutput = validators.get("monitor-market-signals/output")
  const monitorCompleted = structuredClone(outputFixtures["monitor-market-signals/success"])
  monitorCompleted.next_handoffs = ["guanlan/design-buyer-search"]
  assertInvalid(monitorOutput, monitorCompleted)

  const materialAsCompleted = structuredClone(outputFixtures["monitor-market-signals/needs-review"])
  materialAsCompleted.status = "completed"
  materialAsCompleted.next_handoffs = []
  assertInvalid(monitorOutput, materialAsCompleted)

  const monitorReview = structuredClone(outputFixtures["monitor-market-signals/needs-review"])
  monitorReview.next_handoffs = []
  assertInvalid(monitorOutput, monitorReview)
})

test("requires tenant-bound unique exact evidence closure on public design and monitor outputs", () => {
  const designOutput = validators.get("design-buyer-search/output")
  const design = structuredClone(outputFixtures["design-buyer-search/success"])

  assert.match(outputSemanticIssues("guanlan/design-buyer-search", design).join("; "), /paired normalized input/i)

  const missingTenant = structuredClone(design)
  delete missingTenant.evidence_refs[0].tenant_id
  assertInvalid(designOutput, missingTenant)

  const missingKind = structuredClone(design)
  delete missingKind.evidence_refs[0].reference_kind
  assertInvalid(designOutput, missingKind)

  const missingCapturedAt = structuredClone(design)
  delete missingCapturedAt.evidence_refs[0].captured_at
  assertInvalid(designOutput, missingCapturedAt)

  const unknownEvidenceField = structuredClone(design)
  unknownEvidenceField.evidence_refs[0].provider_payload = { opaque: true }
  assertInvalid(designOutput, unknownEvidenceField)

  const crossTenant = structuredClone(design)
  crossTenant.evidence_refs[0].tenant_id = "tenant-other"
  assert.match(outputSemanticIssues("guanlan/design-buyer-search", crossTenant, validInputs["design-buyer-search"]).join("; "), /tenant/i)

  const extra = structuredClone(design)
  extra.evidence_refs.push({
    ...publicEvidence("ev-extra"),
    claim: "This evidence is not referenced by the strategy.",
  })
  assert.match(outputSemanticIssues("guanlan/design-buyer-search", extra, validInputs["design-buyer-search"]).join("; "), /extra|closure/i)

  const duplicate = structuredClone(design)
  duplicate.evidence_refs.push({
    ...duplicate.evidence_refs[0],
    claim: "Conflicting duplicate content.",
  })
  assert.match(outputSemanticIssues("guanlan/design-buyer-search", duplicate, validInputs["design-buyer-search"]).join("; "), /duplicate|content/i)

  const monitorOutput = validators.get("monitor-market-signals/output")
  const monitor = structuredClone(outputFixtures["monitor-market-signals/needs-review"])
  const monitorCrossTenant = structuredClone(monitor)
  monitorCrossTenant.evidence_refs[0].tenant_id = "tenant-other"
  assert.match(outputSemanticIssues("guanlan/monitor-market-signals", monitorCrossTenant, validInputs["monitor-market-signals"]).join("; "), /tenant/i)

  const monitorExtra = structuredClone(monitor)
  monitorExtra.evidence_refs.push(publicEvidence("ev-extra-monitor"))
  assert.match(outputSemanticIssues("guanlan/monitor-market-signals", monitorExtra, validInputs["monitor-market-signals"]).join("; "), /extra|closure/i)

  const designReviewCrossTenant = structuredClone(outputFixtures["design-buyer-search/needs-review"])
  designReviewCrossTenant.evidence_refs[0].tenant_id = "tenant-other"
  assert.match(outputSemanticIssues("guanlan/design-buyer-search", designReviewCrossTenant, validInputs["design-buyer-search"]).join("; "), /tenant/i)

  const monitorCompletedCrossTenant = structuredClone(outputFixtures["monitor-market-signals/success"])
  monitorCompletedCrossTenant.evidence_refs[0].tenant_id = "tenant-other"
  assert.match(outputSemanticIssues("guanlan/monitor-market-signals", monitorCompletedCrossTenant, validInputs["monitor-market-signals"]).join("; "), /tenant/i)
})

test("accepts any printable opaque profile namespace when it is declared by the proposal", () => {
  const output = structuredClone(outputFixtures["monitor-market-signals/needs-review"])
  output.data.proposal.product_profile_version = "tenant-profile/rev-A"
  output.data.proposal.affected_artifacts[0] = "tenant-profile/rev-A"
  assertValid(validators.get("monitor-market-signals/output"), output)
  assert.deepEqual(outputSemanticIssues("guanlan/monitor-market-signals", output, validInputs["monitor-market-signals"]), [])
})

test("rejects reserved market artifact namespaces as product profile versions", () => {
  for (const version of ["market-brief/1.0.0", "buyer-search-strategy/1.0.0"]) {
    for (const skillName of skillNames) {
      const input = structuredClone(validInputs[skillName])
      input.context.product_profile_version = version
      input.data.profile_ref.version = version
      assertInvalid(validators.get(`${skillName}/input`), input)

      const output = structuredClone(outputFixtures[skillName === "monitor-market-signals" ? "monitor-market-signals/needs-review" : `${skillName}/success`])
      const outputData = skillName === "monitor-market-signals" ? output.data.proposal : output.data
      outputData.product_profile_version = version
      assertInvalid(validators.get(`${skillName}/output`), output)
    }
  }
})

test("accepts one, two, or all three declared monitor affected artifacts", () => {
  const declared = [
    "seller-profile/rev-A",
    "market-brief/1.0.0",
    "buyer-search-strategy/1.0.0",
  ]
  for (let mask = 1; mask < 8; mask += 1) {
    const output = structuredClone(outputFixtures["monitor-market-signals/needs-review"])
    output.data.proposal.affected_artifacts = declared.filter((_, index) => mask & (1 << index))
    assertValid(validators.get("monitor-market-signals/output"), output)
    assert.deepEqual(outputSemanticIssues("guanlan/monitor-market-signals", output, validInputs["monitor-market-signals"]), [])
  }
})

test("rejects affected artifacts with legal namespaces but undeclared versions", () => {
  for (const wrongVersion of [
    "seller-profile/rev-B",
    "market-brief/2.0.0",
    "buyer-search-strategy/2.0.0",
  ]) {
    const output = structuredClone(outputFixtures["monitor-market-signals/needs-review"])
    output.data.proposal.affected_artifacts[0] = wrongVersion
    assertValid(validators.get("monitor-market-signals/output"), output)
    assert.match(
      outputSemanticIssues("guanlan/monitor-market-signals", output).join("; "),
      /affected_artifacts/,
    )
  }
})

test("rejects unknown monitor affected artifact namespaces semantically", () => {
  const output = structuredClone(outputFixtures["monitor-market-signals/needs-review"])
  output.data.proposal.affected_artifacts[0] = "unknown-profile/rev-A"
  assertValid(validators.get("monitor-market-signals/output"), output)
  assert.match(
    outputSemanticIssues("guanlan/monitor-market-signals", output).join("; "),
    /affected_artifacts/,
  )
})

test("rejects loose, malformed, and incorrectly typed lineage references", () => {
  const research = structuredClone(validInputs["research-target-market"])
  research.data.profile_ref = "product-profile/1.0.0"
  assertInvalid(validators.get("research-target-market/input"), research)

  const design = structuredClone(validInputs["design-buyer-search"])
  design.data.market_brief_ref.fingerprint = "not-a-fingerprint"
  assertInvalid(validators.get("design-buyer-search/input"), design)

  const monitor = structuredClone(validInputs["monitor-market-signals"])
  monitor.data.market_brief_ref.artifact_type = "buyer_search_strategy"
  assertInvalid(validators.get("monitor-market-signals/input"), monitor)

  const scalarLineage = inputEnvelope({
    tenant_id: "tenant-acme",
    product_id: "product-industrial-pumps",
    product_profile_version: "product-profile/1.0.0",
    product_profile_fingerprint: HASHES.profile,
    target_geographies: ["DE"],
  })
  assertInvalid(validators.get("research-target-market/input"), scalarLineage)
})

test("rejects cross-tenant, cross-product, and context-version lineage mismatches semantically", () => {
  const tenantMismatch = structuredClone(validInputs["monitor-market-signals"])
  tenantMismatch.data.search_strategy_ref.tenant_id = "tenant-other"
  assert.match(
    inputSemanticIssues("guanlan/monitor-market-signals", tenantMismatch).join("; "),
    /tenant_id/,
  )

  const productMismatch = structuredClone(validInputs["design-buyer-search"])
  productMismatch.data.market_brief_ref.product_id = "product-other"
  assert.match(
    inputSemanticIssues("guanlan/design-buyer-search", productMismatch).join("; "),
    /product_id/,
  )

  const versionMismatch = structuredClone(validInputs["research-target-market"])
  versionMismatch.context.product_profile_version = "2.0.0"
  assert.match(
    inputSemanticIssues("guanlan/research-target-market", versionMismatch).join("; "),
    /product_profile_version/,
  )
})

test("requires evidence for confirmed market statements and hypotheses", () => {
  const research = structuredClone(outputFixtures["research-target-market/success"])
  research.data.timing_hypotheses[0].evidence_refs = []
  assertInvalid(validators.get("research-target-market/output"), research)

  research.data.timing_hypotheses[0].state = "UNKNOWN"
  assertValid(validators.get("research-target-market/output"), research)

  const design = structuredClone(outputFixtures["design-buyer-search/success"])
  design.data.assumptions[0].state = "CONFIRMED"
  design.data.assumptions[0].evidence_refs = []
  assertInvalid(validators.get("design-buyer-search/output"), design)
})

test("requires complete evidence gates for executable search strategies", () => {
  const validate = validators.get("design-buyer-search/output")
  for (const mutate of [
    (output) => { output.data.evidence_refs = [] },
    (output) => { output.data.evidence_requirements.required_types = [] },
    (output) => { output.data.evidence_requirements.minimum_evidence_refs = 0 },
  ]) {
    const output = structuredClone(outputFixtures["design-buyer-search/success"])
    mutate(output)
    assertInvalid(validate, output)
    output.data.execution_mode = "DRAFT"
    assertValid(validate, output)
  }
})

test("requires evidence when a signal confirms or contradicts an assumption", () => {
  const validate = validators.get("monitor-market-signals/output")
  for (const state of ["CONFIRMED", "CONTRADICTED"]) {
    const output = structuredClone(outputFixtures["monitor-market-signals/needs-review"])
    output.data.proposal.changed_assumption.after = state
    output.data.proposal.evidence_refs = []
    assertInvalid(validate, output)
  }
})

test("rejects reversed observed date ranges through semantic validation", () => {
  for (const skillName of ["research-target-market", "design-buyer-search"]) {
    const output = structuredClone(outputFixtures[`${skillName}/success`])
    output.data.freshness.observed_from = "2026-08-09"
    output.data.freshness.observed_to = "2026-08-08"
    assert.match(
      outputSemanticIssues(`guanlan/${skillName}`, output).join("; "),
      /observed_from.*observed_to/,
    )
  }
})

test("rejects provider payloads and arbitrary fields in completed and stopped data", () => {
  for (const skillName of skillNames) {
    const validate = validators.get(`${skillName}/output`)
    const success = structuredClone(outputFixtures[`${skillName}/success`])
    success.data.raw_provider_payload = { rows: [] }
    assertInvalid(validate, success)

    const stopped = structuredClone(outputFixtures[`${skillName}/stop`])
    stopped.data.raw_provider_payload = { rows: [] }
    assertInvalid(validate, stopped)
  }
})
