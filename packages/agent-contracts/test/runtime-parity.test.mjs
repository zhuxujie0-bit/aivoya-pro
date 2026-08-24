import assert from "node:assert/strict"
import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import test from "node:test"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"

import { registerAivoyaKeywords } from "../scripts/ajv-keywords.mjs"

import {
  AGENT_IDS,
  AGENT_SKILL_IDS,
  fromAgentSkillInputManifest,
  fromAgentSkillResultManifest,
  toAgentSkillInputManifest,
  toAgentSkillResultManifest,
} from "@aivoya/contracts"

const packageRoot = path.resolve(import.meta.dirname, "..")

const RUNTIME_CONTEXT = {
  tenantId: "11111111-1111-4111-8111-111111111111",
  actorId: "22222222-2222-4222-8222-222222222222",
  agentId: "lieying",
  agentRunId: "33333333-3333-4333-8333-333333333333",
  skillRunId: "44444444-4444-4444-8444-444444444444",
  productProfileVersion: "profile/1",
  productProfileFingerprint: "a".repeat(64),
  idempotencyKey: "run idem 0001",
  asOf: "2026-08-12T16:00:00+08:00",
}

const RUNTIME_EVIDENCE_REF = {
  id: "evidence-1",
  tenantId: RUNTIME_CONTEXT.tenantId,
  referenceKind: "human_review",
  sourceType: "trade",
  sourceId: "importyeti:buyer-1",
  claim: "Acme Importers imported industrial bearings in Q2.",
  capturedAt: "2026-08-12T08:00:00.000Z",
  observedAt: "2026-08-11T08:00:00.000Z",
  expiresAt: "2026-12-31T00:00:00.000Z",
  confidence: 0.9,
  critical: true,
}

const RUNTIME_INPUT = {
  context: RUNTIME_CONTEXT,
  data: { query: "industrial bearing", region: "US" },
  evidenceRefs: [RUNTIME_EVIDENCE_REF],
}

const RUNTIME_TELEMETRY = {
  durationMs: 12,
  toolCalls: 1,
  modelVersion: "gpt-5-2026-08-01",
  promptVersion: "discover-buyers/v3",
}

function runtimeResult(status, { evidence = [RUNTIME_EVIDENCE_REF], error } = {}) {
  return {
    status,
    skillId: "lieying/discover-buyers",
    data: { candidateCount: 1 },
    evidenceRefs: evidence,
    telemetry: RUNTIME_TELEMETRY,
    nextHandoffs: ["zhiyin/score-buyer-opportunity"],
    ...(error ? { error } : {}),
  }
}

async function manifestRegistry() {
  const agentsRoot = path.join(packageRoot, "agents")
  const agentDirs = (await readdir(agentsRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  const skillIds = []
  for (const agent of agentDirs) {
    const skillsRoot = path.join(agentsRoot, agent, "skills")
    const skillDirs = (await readdir(skillsRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
    for (const skill of skillDirs) {
      skillIds.push(`${agent}/${skill}`)
    }
  }
  return { agentIds: agentDirs, skillIds: skillIds.sort() }
}

async function compiledContract(id) {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  registerAivoyaKeywords(ajv)
  const contractRoot = path.join(packageRoot, "contracts")
  for (const file of await readdir(contractRoot)) {
    if (file.endsWith(".schema.json")) {
      const schema = JSON.parse(await readFile(path.join(contractRoot, file), "utf8"))
      ajv.addSchema(schema, schema.$id)
    }
  }
  const validate = ajv.getSchema(id)
  assert.ok(validate, `contract schema ${id} must be registered`)
  return validate
}

test("adapter API surface exists", () => {
  for (const adapter of [
    toAgentSkillInputManifest,
    fromAgentSkillInputManifest,
    toAgentSkillResultManifest,
    fromAgentSkillResultManifest,
  ]) {
    assert.equal(typeof adapter, "function")
  }
  assert.ok(Array.isArray(AGENT_IDS))
  assert.ok(Array.isArray(AGENT_SKILL_IDS))
})

test("runtime registry matches the 8 agent and 24 skill manifests on disk", async () => {
  const registry = await manifestRegistry()
  assert.equal(registry.agentIds.length, 8)
  assert.equal(registry.skillIds.length, 24)
  assert.deepEqual([...AGENT_IDS].sort(), registry.agentIds)
  assert.deepEqual([...AGENT_SKILL_IDS].sort(), registry.skillIds)
})

test("skill input round-trips losslessly and keeps the v1 workflow_run_id manifest identity", async () => {
  const manifest = toAgentSkillInputManifest(RUNTIME_INPUT)

  assert.equal(manifest.context.workflow_run_id, RUNTIME_CONTEXT.agentRunId)
  assert.equal("agent_run_id" in manifest.context, false)
  assert.equal(manifest.context.tenant_id, RUNTIME_CONTEXT.tenantId)
  assert.equal(manifest.context.agent_id, "lieying")
  assert.equal(manifest.context.skill_run_id, RUNTIME_CONTEXT.skillRunId)
  assert.equal(manifest.context.product_profile_version, "profile/1")
  assert.equal(manifest.context.product_profile_fingerprint, RUNTIME_CONTEXT.productProfileFingerprint)
  assert.equal(manifest.context.idempotency_key, "run idem 0001")
  assert.equal(manifest.context.as_of, "2026-08-12T16:00:00+08:00")
  assert.equal(manifest.evidence_refs[0].tenant_id, RUNTIME_CONTEXT.tenantId)
  assert.equal(manifest.evidence_refs[0].reference_kind, "human_review")
  assert.equal(manifest.evidence_refs[0].source_type, "trade")
  assert.equal(manifest.evidence_refs[0].captured_at, "2026-08-12T08:00:00.000Z")
  assert.equal(manifest.evidence_refs[0].observed_at, "2026-08-11T08:00:00.000Z")
  assert.equal(manifest.evidence_refs[0].expires_at, "2026-12-31T00:00:00.000Z")
  assert.equal(manifest.evidence_refs[0].critical, true)

  const validate = await compiledContract("https://aivoya.local/agent-contracts/skill-input.schema.json")
  assert.equal(validate(manifest), true, JSON.stringify(validate.errors))

  assert.deepEqual(fromAgentSkillInputManifest(manifest), RUNTIME_INPUT)
})

test("skill results for all four terminal states round-trip losslessly", async () => {
  const validate = await compiledContract("https://aivoya.local/agent-contracts/skill-result.schema.json")
  const cases = [
    runtimeResult("completed"),
    runtimeResult("needs_review"),
    runtimeResult("stopped", { evidence: [] }),
    runtimeResult("failed", {
      evidence: [],
      error: { code: "PROVIDER_RATE_LIMIT", message: "Slow down.", retryable: true, retryAfterSeconds: 30 },
    }),
  ]
  for (const result of cases) {
    const manifest = toAgentSkillResultManifest(result)
    assert.equal(manifest.skill_id, "lieying/discover-buyers")
    assert.deepEqual(manifest.telemetry, {
      duration_ms: 12,
      tool_calls: 1,
      model_version: "gpt-5-2026-08-01",
      prompt_version: "discover-buyers/v3",
    })
    assert.deepEqual(manifest.next_handoffs, ["zhiyin/score-buyer-opportunity"])
    if (result.status === "failed") {
      assert.equal(manifest.error.retry_after_seconds, 30)
    }
    assert.equal(validate(manifest), true, JSON.stringify(validate.errors))
    assert.deepEqual(fromAgentSkillResultManifest(manifest), result)
  }
})

test("manifest boundary preserves terminal-status conditions", async () => {
  const validate = await compiledContract("https://aivoya.local/agent-contracts/skill-result.schema.json")

  const failedWithoutError = toAgentSkillResultManifest(runtimeResult("stopped", { evidence: [] }))
  failedWithoutError.status = "failed"
  assert.equal(validate(failedWithoutError), false)

  const completedWithoutEvidence = toAgentSkillResultManifest(runtimeResult("completed"))
  completedWithoutEvidence.evidence_refs = []
  assert.equal(validate(completedWithoutEvidence), false)
})

test("manifests carrying agent_run_id or dual run identities are rejected", async () => {
  const validate = await compiledContract("https://aivoya.local/agent-contracts/skill-input.schema.json")

  const withAgentRunId = toAgentSkillInputManifest(RUNTIME_INPUT)
  withAgentRunId.context.agent_run_id = RUNTIME_CONTEXT.agentRunId
  assert.equal(validate(withAgentRunId), false)

  const withDualIdentity = toAgentSkillInputManifest(RUNTIME_INPUT)
  withDualIdentity.context.agent_run_id = "99999999-9999-4999-8999-999999999999"
  assert.equal(withDualIdentity.context.workflow_run_id, RUNTIME_CONTEXT.agentRunId)
  assert.equal(validate(withDualIdentity), false)
})

test("manifest error messages cannot bypass the safe-error boundary", async () => {
  const secretMessage = "GET https://api.provider.example/search?api_key=SECRET123 failed with access_token=tok_1"
  const failed = toAgentSkillResultManifest(runtimeResult("failed", {
    evidence: [],
    error: { code: "PROVIDER_ERROR", message: "Provider failed.", retryable: true },
  }))
  failed.error.message = secretMessage

  const imported = fromAgentSkillResultManifest(failed)
  assert.equal(JSON.stringify(imported.error).includes("SECRET123"), false)
  assert.equal(JSON.stringify(imported.error).includes("tok_1"), false)
  assert.equal(imported.error.code, "PROVIDER_ERROR")

  const prose = toAgentSkillResultManifest(runtimeResult("failed", {
    evidence: [],
    error: { code: "PROVIDER_ERROR", message: "security token manufacturers returned no rows", retryable: false },
  }))
  assert.equal(prose.error.message, "security token manufacturers returned no rows")
  assert.equal(fromAgentSkillResultManifest(prose).error.message, "security token manufacturers returned no rows")
})

test("AJV-only tool-error validation rejects unsafe messages without any adapter", async () => {
  const validate = await compiledContract("https://aivoya.local/agent-contracts/tool-error.schema.json")

  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "GET https://api.provider.example/search?api_key=SECRET123 failed",
    retryable: true,
  }), false)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "request failed with Authorization: Bearer tok_abc123",
    retryable: true,
  }), false)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "request failed with Authorization=Bearer tok_abc123",
    retryable: true,
  }), false)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "refresh failed with access_token=tok_1",
    retryable: false,
  }), false)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "config held private_key: -----BEGIN KEY-----",
    retryable: false,
  }), false)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "step failed with prompt=You are a sales assistant.",
    retryable: false,
  }), false)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "dump leaked providerPayload=raw_rows_1",
    retryable: false,
  }), false)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "dump leaked provider_payload: raw_rows_2",
    retryable: false,
  }), false)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "dump leaked rawProviderResponse=raw_json_1",
    retryable: false,
  }), false)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "dump leaked raw_provider_response: raw_json_2",
    retryable: false,
  }), false)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "dump leaked rawPrompt=hidden_instructions_1",
    retryable: false,
  }), false)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "dump leaked raw_prompt: hidden_instructions_2",
    retryable: false,
  }), false)

  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "security token manufacturers and prompt engineering guides returned no rows",
    retryable: false,
  }), true)
  assert.equal(validate({
    code: "PROVIDER_ERROR",
    message: "provider payload schema documentation and raw response examples returned no rows",
    retryable: false,
  }), true)
  assert.equal(validate({
    code: "PROVIDER_RATE_LIMIT",
    message: "Slow down.",
    retryable: true,
    retry_after_seconds: 30,
  }), true)
})

test("existing v1 result fixtures still validate and their validator semantics are unchanged", async () => {
  const fixture = JSON.parse(await readFile(
    path.join(packageRoot, "agents", "lieying", "skills", "discover-buyers", "fixtures", "success.json"),
    "utf8",
  ))
  const validate = await compiledContract("https://aivoya.local/agent-contracts/skill-result.schema.json")
  assert.equal(validate(fixture), true, JSON.stringify(validate.errors))
})

test("from-adapters reject manifests that lack foundation provenance instead of fabricating it", async () => {
  const currentResultFixture = JSON.parse(await readFile(
    path.join(packageRoot, "agents", "fupan", "skills", "classify-outcome", "fixtures", "success.json"),
    "utf8",
  ))
  const v1ResultFixture = structuredClone(currentResultFixture)
  for (const evidenceRef of v1ResultFixture.evidence_refs) {
    delete evidenceRef.tenant_id
    delete evidenceRef.reference_kind
  }
  assert.throws(() => fromAgentSkillResultManifest(v1ResultFixture))

  const v1InputManifest = {
    context: {
      tenant_id: RUNTIME_CONTEXT.tenantId,
      actor_id: RUNTIME_CONTEXT.actorId,
      workflow_run_id: RUNTIME_CONTEXT.agentRunId,
      skill_run_id: RUNTIME_CONTEXT.skillRunId,
      product_profile_version: "1.0.0",
      idempotency_key: "run idem 0001",
    },
    data: { query: "industrial bearing" },
    evidence_refs: [],
  }
  assert.throws(() => fromAgentSkillInputManifest(v1InputManifest))
})

test("from-adapters enforce the runtime boundary for manifests that bypass it", async () => {
  const unknownSkill = toAgentSkillResultManifest(runtimeResult("completed"))
  unknownSkill.skill_id = "lieying/teleport"
  assert.throws(() => fromAgentSkillResultManifest(unknownSkill))

  const unknownHandoff = toAgentSkillResultManifest(runtimeResult("completed"))
  unknownHandoff.next_handoffs = ["lieying/teleport"]
  assert.throws(() => fromAgentSkillResultManifest(unknownHandoff))

  const unicodeKey = toAgentSkillInputManifest(RUNTIME_INPUT)
  unicodeKey.context.idempotency_key = "中文键"
  assert.throws(() => fromAgentSkillInputManifest(unicodeKey))

  const duplicateEvidence = toAgentSkillInputManifest(RUNTIME_INPUT)
  duplicateEvidence.evidence_refs = [duplicateEvidence.evidence_refs[0], duplicateEvidence.evidence_refs[0]]
  assert.throws(() => fromAgentSkillInputManifest(duplicateEvidence))

  const overLimitEvidence = toAgentSkillInputManifest(RUNTIME_INPUT)
  overLimitEvidence.evidence_refs = Array.from({ length: 101 }, (_, i) => ({
    ...overLimitEvidence.evidence_refs[0],
    id: `evidence-${i}`,
  }))
  assert.throws(() => fromAgentSkillInputManifest(overLimitEvidence))

  const extraField = toAgentSkillInputManifest(RUNTIME_INPUT)
  extraField.context.debug = true
  assert.throws(() => fromAgentSkillInputManifest(extraField))

  const dualIdentity = toAgentSkillInputManifest(RUNTIME_INPUT)
  dualIdentity.context.agent_run_id = RUNTIME_CONTEXT.agentRunId
  assert.throws(() => fromAgentSkillInputManifest(dualIdentity))
})
