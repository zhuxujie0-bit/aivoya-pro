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
  profile: "a".repeat(64),
  brief: "b".repeat(64),
  strategy: "c".repeat(64),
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
      product_profile_version: "1.0.0",
      idempotency_key: "guanlan-input-1",
      as_of: "2026-08-10T08:00:00Z",
    },
    data,
    evidence_refs: [],
  }
}

const profileRef = {
  artifact_type: "product_profile",
  tenant_id: "tenant-acme",
  product_id: "product-industrial-pumps",
  version: "product-profile/1.0.0",
  fingerprint: HASHES.profile,
}
const marketBriefRef = {
  artifact_type: "market_brief",
  tenant_id: "tenant-acme",
  product_id: "product-industrial-pumps",
  version: "market-brief/1.0.0",
  fingerprint: HASHES.brief,
}
const searchStrategyRef = {
  artifact_type: "buyer_search_strategy",
  tenant_id: "tenant-acme",
  product_id: "product-industrial-pumps",
  version: "buyer-search-strategy/1.0.0",
  fingerprint: HASHES.strategy,
}

const validInputs = {
  "research-target-market": inputEnvelope({
    profile_ref: profileRef,
    target_geographies: ["DE", "NL"],
  }),
  "design-buyer-search": inputEnvelope({
    profile_ref: profileRef,
    market_brief_ref: marketBriefRef,
  }),
  "monitor-market-signals": inputEnvelope({
    profile_ref: profileRef,
    market_brief_ref: marketBriefRef,
    search_strategy_ref: searchStrategyRef,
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

function outputSemanticIssues(skillId, output) {
  assert.equal(
    typeof contractValidator.validateGuanlanOutputSemantics,
    "function",
    "validateGuanlanOutputSemantics must be exported by the contract validator",
  )
  return contractValidator.validateGuanlanOutputSemantics(skillId, output)
}

const validators = await compileSchemas()
const outputFixtures = Object.fromEntries(await Promise.all(skillNames.flatMap((skillName) =>
  ["success", "stop"].map(async (fixtureName) => [
    `${skillName}/${fixtureName}`,
    await json(`agents/guanlan/skills/${skillName}/fixtures/${fixtureName}.json`),
  ]),
)))

test("compiles all Guanlan market schemas and accepts typed inputs and fixtures", () => {
  for (const skillName of skillNames) {
    assertValid(validators.get(`${skillName}/input`), validInputs[skillName])
    assert.deepEqual(inputSemanticIssues(`guanlan/${skillName}`, validInputs[skillName]), [])
    for (const fixtureName of ["success", "stop"]) {
      const fixture = outputFixtures[`${skillName}/${fixtureName}`]
      assertValid(validators.get(`${skillName}/output`), fixture)
      assert.deepEqual(outputSemanticIssues(`guanlan/${skillName}`, fixture), [])
    }
  }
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
    const output = structuredClone(outputFixtures["monitor-market-signals/success"])
    output.data.changed_assumption.after = state
    output.data.evidence_refs = []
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
