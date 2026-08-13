import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"

import {
  validateAgentContracts,
  validateFupanAttributionOutputSemantics,
  validateFupanInputSemantics,
  validateFupanOutputSemantics,
} from "../scripts/validate-agent-contracts.mjs"

const packageRoot = path.resolve(import.meta.dirname, "..")

async function withContractCopy(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), "aivoya-agent-contracts-"))
  await cp(path.join(packageRoot, "agents"), path.join(root, "agents"), { recursive: true })
  await cp(path.join(packageRoot, "contracts"), path.join(root, "contracts"), { recursive: true })
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function replace(root, relativePath, before, after) {
  const file = path.join(root, relativePath)
  const source = await readFile(file, "utf8")
  assert.ok(source.includes(before), `expected mutation target in ${relativePath}`)
  await writeFile(file, source.replace(before, after))
}

async function json(root, relativePath) {
  return JSON.parse(await readFile(path.join(root, relativePath), "utf8"))
}

async function compileFupanSchemas(root = packageRoot) {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  const contractsRoot = path.join(root, "contracts")
  for (const name of (await readdir(contractsRoot)).filter((entry) => entry.endsWith(".schema.json")).sort()) {
    ajv.addSchema(await json(root, `contracts/${name}`))
  }
  const skillRoot = "agents/fupan/skills/classify-outcome"
  return {
    input: ajv.compile(await json(root, `${skillRoot}/input.schema.json`)),
    output: ajv.compile(await json(root, `${skillRoot}/output.schema.json`)),
  }
}

const FUPAN_TENANT = "11111111-1111-4111-8111-111111111111"
const FUPAN_OTHER_TENANT = "99999999-9999-4999-8999-999999999999"
const FUPAN_EVENT = "event-fupan-validator-1"
const FUPAN_EVENT_FINGERPRINT = "a".repeat(64)
const FUPAN_NOW = "2026-08-13T10:00:00.000Z"

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
  }
  return value
}

function sha256(value) {
  return createHash("sha256").update(JSON.stringify(canonical(value)), "utf8").digest("hex")
}

function fupanContext(overrides = {}) {
  return {
    tenant_id: FUPAN_TENANT,
    actor_id: "22222222-2222-4222-8222-222222222222",
    agent_id: "fupan",
    workflow_run_id: "33333333-3333-4333-8333-333333333333",
    skill_run_id: "44444444-4444-4444-8444-444444444444",
    product_profile_version: "profile/1",
    product_profile_fingerprint: "b".repeat(64),
    idempotency_key: "fupan-validator-1",
    as_of: FUPAN_NOW,
    ...overrides,
  }
}

function fupanEvidence(id, overrides = {}) {
  return {
    id,
    tenant_id: FUPAN_TENANT,
    reference_kind: "interaction_event",
    source_type: "interaction_event",
    source_id: FUPAN_EVENT,
    claim: "Normalized interaction event outcome.",
    captured_at: FUPAN_NOW,
    confidence: 1,
    ...overrides,
  }
}

function fupanSource(overrides = {}) {
  return {
    schema_version: "normalized-outcome-source/v1",
    tenant_id: FUPAN_TENANT,
    source_event_id: FUPAN_EVENT,
    source_event_fingerprint: FUPAN_EVENT_FINGERPRINT,
    lead_id: null,
    channel: "email",
    source_outcome_type: "DELIVERED",
    intent_signal: "NOT_APPLICABLE",
    language: "und",
    stop_sequence_signal: "UNKNOWN",
    confidence: 0.8,
    observed_at: FUPAN_NOW,
    evidence_ids: ["e-1", "e-2"],
    ...overrides,
  }
}

function fupanInput(overrides = {}) {
  return {
    context: fupanContext(),
    data: fupanSource(),
    evidence_refs: [fupanEvidence("e-1"), fupanEvidence("e-2")],
    ...overrides,
  }
}

function fupanArtifact(overrides = {}) {
  const artifact = {
    schema_version: "classified-outcome/v1",
    version: "outcome/1",
    tenant_id: FUPAN_TENANT,
    source_event_id: FUPAN_EVENT,
    source_event_fingerprint: FUPAN_EVENT_FINGERPRINT,
    lead_id: null,
    channel: "email",
    source_outcome_type: "DELIVERED",
    outcome_type: "DELIVERED",
    intent_signal: "NOT_APPLICABLE",
    language: "und",
    stop_sequence_signal: "UNKNOWN",
    confidence: 0.8,
    observed_at: FUPAN_NOW,
    evidence_ids: ["e-1", "e-2"],
    review_required: false,
    review_reason_codes: [],
    ...overrides,
  }
  const runtimeSemantic = {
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
  return { ...artifact, fingerprint: sha256(runtimeSemantic) }
}

function fupanOutput(status, overrides = {}) {
  const reviewed = status === "needs_review"
  const artifact = fupanArtifact(reviewed
    ? {
      source_outcome_type: "UNKNOWN",
      outcome_type: "UNKNOWN",
      intent_signal: "UNKNOWN",
      review_required: true,
      review_reason_codes: ["UNKNOWN_OUTCOME"],
    }
    : {})
  const base = {
    status,
    skill_id: "fupan/classify-outcome",
    data: status === "completed" || reviewed ? { classified_outcome: artifact } : {},
    evidence_refs: status === "completed" || reviewed ? [fupanEvidence("e-1"), fupanEvidence("e-2")] : [],
    telemetry: {
      duration_ms: 0,
      tool_calls: 0,
      model_version: "deterministic",
      prompt_version: "fupan/classify-outcome/v1",
    },
    next_handoffs: [],
    ...(status === "failed" ? { error: { code: "INVALID_INPUT", message: "normalized outcome source is invalid", retryable: false } } : {}),
    ...overrides,
  }
  return base
}

test("validates the complete eight-agent, twenty-four-skill library", async () => {
  const result = await validateAgentContracts({ root: packageRoot })

  assert.deepEqual(result, { agentCount: 8, skillCount: 24, fixtureCount: 48, sharedSchemaCount: 12 })
})

test("requires explicit exclusions in every completed product qualification profile", async () => {
  await withContractCopy(async (root) => {
    await replace(
      root,
      "agents/xiwei/skills/build-product-profile/fixtures/success.json",
      '"exclusions": {',
      '"removed_exclusions": {',
    )

    await assert.rejects(
      validateAgentContracts({ root }),
      /FIXTURE_SCHEMA_INVALID.*build-product-profile.*exclusions/,
    )
  })
})

test("rejects vendor-specific tools that bypass Aivoya capability interfaces", async () => {
  await withContractCopy(async (root) => {
    await replace(
      root,
      "agents/lieying/skills/discover-buyers/SKILL.md",
      "  - buyer.search",
      "  - importyeti.search",
    )

    await assert.rejects(
      validateAgentContracts({ root }),
      /UNKNOWN_TOOL.*importyeti\.search/,
    )
  })
})

test("permits external communication only from Feishu's send skill", async () => {
  await withContractCopy(async (root) => {
    await replace(
      root,
      "agents/zhibi/skills/draft-outreach-message/SKILL.md",
      "side_effect: internal_write",
      "side_effect: external",
    )

    await assert.rejects(
      validateAgentContracts({ root }),
      /EXTERNAL_SIDE_EFFECT_OWNER.*zhibi\/draft-outreach-message/,
    )
  })
})

test("requires immutable human approval for the channel send skill", async () => {
  await withContractCopy(async (root) => {
    await replace(
      root,
      "agents/feishu/skills/execute-channel-send/SKILL.md",
      "requires_human_approval: true",
      "requires_human_approval: false",
    )

    await assert.rejects(
      validateAgentContracts({ root }),
      /SEND_APPROVAL_REQUIRED.*feishu\/execute-channel-send/,
    )
  })
})

test("rejects undeclared handoff targets", async () => {
  await withContractCopy(async (root) => {
    await replace(
      root,
      "agents/xiwei/skills/build-product-profile/SKILL.md",
      "  - guanlan/research-target-market",
      "  - guanlan/missing-skill",
    )

    await assert.rejects(
      validateAgentContracts({ root }),
      /UNKNOWN_HANDOFF.*guanlan\/missing-skill/,
    )
  })
})

test("rejects outreach-ready qualification when a hard threshold fails", async () => {
  await withContractCopy(async (root) => {
    await replace(
      root,
      "agents/zhiyin/skills/qualify-buyer/fixtures/success.json",
      '"contact_confidence": 76',
      '"contact_confidence": 59',
    )

    await assert.rejects(
      validateAgentContracts({ root }),
      /FIXTURE_SCHEMA_INVALID.*qualify-buyer.*contact_confidence/,
    )
  })
})

test("requires evidence references in every successful skill result", async () => {
  await withContractCopy(async (root) => {
    const fixture = "agents/lieying/skills/verify-company-identity/fixtures/success.json"
    await replace(root, fixture, '"evidence_refs": [', '"removed_evidence_refs": [')

    await assert.rejects(
      validateAgentContracts({ root }),
      /FIXTURE_SCHEMA_INVALID.*verify-company-identity.*evidence_refs/,
    )
  })
})

test("validates the generated Fupan input through AJV and semantic closure", async () => {
  const validators = await compileFupanSchemas()
  const input = fupanInput()
  assert.equal(validators.input(input), true, JSON.stringify(validators.input.errors))
  assert.deepEqual(validateFupanInputSemantics("fupan/classify-outcome", input), [])
})

test("keeps Fupan input evidence and opaque profile versions normalized without imposing order or ASCII", async () => {
  const validators = await compileFupanSchemas()
  const input = fupanInput()
  input.context.product_profile_version = " 版本/一 "
  input.data.evidence_ids = ["e-2", "e-1"]
  input.evidence_refs.reverse()
  input.evidence_refs[0].id = " e-2 "
  input.evidence_refs[0].tenant_id = ` ${FUPAN_TENANT} `
  input.evidence_refs[0].source_id = ` ${FUPAN_EVENT} `
  assert.equal(validators.input(input), true, JSON.stringify(validators.input.errors))
  assert.deepEqual(validateFupanInputSemantics("fupan/classify-outcome", input), [])

  const whitespaceOnlyVersion = fupanInput()
  whitespaceOnlyVersion.context.product_profile_version = "   "
  assert.equal(validators.input(whitespaceOnlyVersion), true, JSON.stringify(validators.input.errors))
  assert.notDeepEqual(validateFupanInputSemantics("fupan/classify-outcome", whitespaceOnlyVersion), [])
})

test("rejects every AJV-true Fupan input mutation that runtime closure rejects", async () => {
  const validators = await compileFupanSchemas()
  const cases = [
    ["duplicate full evidence refs", (input) => { input.evidence_refs[1].id = input.evidence_refs[0].id }],
    ["missing declared evidence", (input) => { input.data.evidence_ids = ["e-1", "e-missing"] }],
    ["cross-tenant source", (input) => { input.data.tenant_id = FUPAN_OTHER_TENANT }],
    ["cross-tenant evidence", (input) => { input.evidence_refs[1].tenant_id = FUPAN_OTHER_TENANT }],
    ["wrong source-event lineage", (input) => { input.evidence_refs[0].source_id = "other-event" }],
    ["manual override wrong provenance", (input) => {
      input.data.manual_override_evidence_id = "e-2"
      input.evidence_refs[1].reference_kind = "interaction_event"
    }],
    ["manual override missing ref", (input) => {
      input.data.manual_override_evidence_id = "human-1"
      input.data.evidence_ids = ["e-1", "human-1"]
    }],
  ]
  for (const [label, mutate] of cases) {
    const input = structuredClone(fupanInput())
    mutate(input)
    assert.equal(validators.input(input), true, `${label} must remain AJV-valid to exercise semantic validation`)
    assert.notDeepEqual(validateFupanInputSemantics("fupan/classify-outcome", input), [], label)
  }
})

test("validates all four generated Fupan output states through AJV and semantics", async () => {
  const validators = await compileFupanSchemas()
  for (const status of ["completed", "needs_review", "stopped", "failed"]) {
    const output = fupanOutput(status)
    assert.equal(validators.output(output), true, `${status}: ${JSON.stringify(validators.output.errors)}`)
    assert.deepEqual(validateFupanOutputSemantics("fupan/classify-outcome", output), [], status)
  }
  const retryable = fupanOutput("failed")
  retryable.error = {
    code: "PROVIDER_RATE_LIMIT",
    message: "retry after the bounded provider window",
    retryable: true,
    retry_after_seconds: 30,
  }
  assert.equal(validators.output(retryable), true, JSON.stringify(validators.output.errors))
  assert.deepEqual(validateFupanOutputSemantics("fupan/classify-outcome", retryable), [])
})

test("rejects every AJV-true Fupan output mutation that runtime result validation rejects", async () => {
  const validators = await compileFupanSchemas()
  const cases = [
    ["fingerprint mutation", (output) => { output.data.classified_outcome.fingerprint = "f".repeat(64) }],
    ["artifact evidence ordering", (output) => { output.data.classified_outcome.evidence_ids.reverse() }],
    ["result evidence ordering", (output) => { output.evidence_refs.reverse() }],
    ["duplicate result evidence refs", (output) => { output.evidence_refs[1].id = output.evidence_refs[0].id }],
    ["result tenant closure", (output) => { output.evidence_refs[1].tenant_id = FUPAN_OTHER_TENANT }],
    ["result source-event closure", (output) => { output.evidence_refs[0].source_id = "other-event" }],
    ["positive reply source mapping", (output) => {
      output.data.classified_outcome.outcome_type = "POSITIVE_REPLY"
    }],
  ]
  for (const [label, mutate] of cases) {
    const output = structuredClone(fupanOutput("completed"))
    mutate(output)
    assert.equal(validators.output(output), true, `${label} must remain AJV-valid to exercise semantic validation`)
    assert.notDeepEqual(validateFupanOutputSemantics("fupan/classify-outcome", output), [], label)
  }

  const completedWithError = structuredClone(fupanOutput("completed"))
  completedWithError.error = { code: "ILLEGAL", message: "completed cannot carry an error", retryable: false }
  assert.equal(validators.output(completedWithError), false)
  assert.notDeepEqual(validateFupanOutputSemantics("fupan/classify-outcome", completedWithError), [])

  const reviewReasonOrder = structuredClone(fupanOutput("needs_review"))
  reviewReasonOrder.data.classified_outcome.review_reason_codes = ["Z_REASON", "A_REASON"]
  reviewReasonOrder.data.classified_outcome.fingerprint = fupanArtifact({
    source_outcome_type: "UNKNOWN",
    outcome_type: "UNKNOWN",
    intent_signal: "UNKNOWN",
    review_required: true,
    review_reason_codes: ["Z_REASON", "A_REASON"],
  }).fingerprint
  assert.equal(validators.output(reviewReasonOrder), true, JSON.stringify(validators.output.errors))
  assert.notDeepEqual(validateFupanOutputSemantics("fupan/classify-outcome", reviewReasonOrder), [])
})

test("normalizes Fupan output evidence provenance before semantic closure", async () => {
  const validators = await compileFupanSchemas()
  const output = fupanOutput("completed")
  for (const ref of output.evidence_refs) {
    ref.id = ` ${ref.id} `
    ref.tenant_id = ` ${ref.tenant_id} `
    ref.source_id = ` ${ref.source_id} `
  }
  assert.equal(validators.output(output), true, JSON.stringify(validators.output.errors))
  assert.deepEqual(validateFupanOutputSemantics("fupan/classify-outcome", output), [])

  const whitespaceOnlyRef = fupanOutput("completed")
  whitespaceOnlyRef.evidence_refs[0].id = "   "
  assert.equal(validators.output(whitespaceOnlyRef), true, JSON.stringify(validators.output.errors))
  assert.notDeepEqual(validateFupanOutputSemantics("fupan/classify-outcome", whitespaceOnlyRef), [])
})

test("anchors the static success and stop fixtures to the deterministic public contract", async () => {
  const validators = await compileFupanSchemas()
  const success = await json(packageRoot, "agents/fupan/skills/classify-outcome/fixtures/success.json")
  const stop = await json(packageRoot, "agents/fupan/skills/classify-outcome/fixtures/stop.json")
  assert.equal(validators.output(success), true, JSON.stringify(validators.output.errors))
  assert.equal(validators.output(stop), true, JSON.stringify(validators.output.errors))
  assert.deepEqual(validateFupanOutputSemantics("fupan/classify-outcome", success), [])
  assert.deepEqual(validateFupanOutputSemantics("fupan/classify-outcome", stop), [])
  assert.equal(success.data.classified_outcome.fingerprint, "45afcd1ccc79856a4665ab546f1fe4b277c203ad37727812897534c2dc6b0312")
  assert.deepEqual(stop.telemetry, {
    duration_ms: 0,
    tool_calls: 0,
    model_version: "deterministic",
    prompt_version: "fupan/classify-outcome/v1",
  })
})

test("anchors the static attribute-outcomes fixtures to the deterministic public contract", async () => {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  const contractsRoot = path.join(packageRoot, "contracts")
  for (const name of (await readdir(contractsRoot)).filter((entry) => entry.endsWith(".schema.json")).sort()) {
    ajv.addSchema(await json(packageRoot, `contracts/${name}`))
  }
  const skillRoot = "agents/fupan/skills/attribute-outcomes"
  const output = ajv.compile(await json(packageRoot, `${skillRoot}/output.schema.json`))
  const success = await json(packageRoot, `${skillRoot}/fixtures/success.json`)
  const stop = await json(packageRoot, `${skillRoot}/fixtures/stop.json`)
  assert.equal(output(success), true, JSON.stringify(output.errors))
  assert.equal(output(stop), true, JSON.stringify(output.errors))
  assert.deepEqual(validateFupanAttributionOutputSemantics("fupan/attribute-outcomes", success), [])
  assert.deepEqual(validateFupanAttributionOutputSemantics("fupan/attribute-outcomes", stop), [])
  const artifact = success.data.outcome_attribution
  assert.equal(artifact.fingerprint, "cdb24869fd52eed50d5828817d6533396ea6cf1395b11a0269b010bb99abbde8")
  assert.equal(artifact.analysis_mode, "DESCRIPTIVE_ASSOCIATION")
  assert.equal(artifact.causal_claim_allowed, false)
  assert.deepEqual(stop, {
    status: "stopped",
    skill_id: "fupan/attribute-outcomes",
    data: {},
    evidence_refs: [],
    telemetry: {
      duration_ms: 0,
      tool_calls: 0,
      model_version: "deterministic",
      prompt_version: "fupan/attribute-outcomes/v1",
    },
    next_handoffs: [],
  })
})

test("rejects mutated attribute-outcomes fixtures that break semantic closure", async () => {
  const success = await json(packageRoot, "agents/fupan/skills/attribute-outcomes/fixtures/success.json")
  const cases = [
    ["fingerprint mutation", (output) => { output.data.outcome_attribution.fingerprint = "f".repeat(64) }],
    ["ledger sum mutation", (output) => { output.data.outcome_attribution.sample_ledger.total_exposures = 9 }],
    ["self-hashed dataset mutation", (output) => {
      const artifact = output.data.outcome_attribution
      artifact.dataset.dataset_fingerprint = "f".repeat(64)
      artifact.fingerprint = sha256({ ...artifact, fingerprint: undefined })
    }],
    ["self-hashed ledger mutation", (output) => {
      const artifact = output.data.outcome_attribution
      artifact.sample_ledger.pending_review = 1
      artifact.review_required = true
      artifact.review_reason_codes = ["PENDING_REVIEW_OUTCOMES"]
      artifact.fingerprint = sha256({ ...artifact, fingerprint: undefined })
    }],
    ["self-hashed lineage category mutation", (output) => {
      const artifact = output.data.outcome_attribution
      artifact.exposure_lineage[0].ledger_category = "UNATTRIBUTED"
      artifact.fingerprint = sha256({ ...artifact, fingerprint: undefined })
    }],
    ["self-hashed observation mutation", (output) => {
      const artifact = output.data.outcome_attribution
      artifact.observations[0].numerator = 0
      artifact.observations[0].observed_rate = 0
      artifact.fingerprint = sha256({ ...artifact, fingerprint: undefined })
    }],
    ["self-hashed missingness mutation", (output) => {
      const artifact = output.data.outcome_attribution
      artifact.missingness_by_field[0].missing_count = 1
      artifact.fingerprint = sha256({ ...artifact, fingerprint: undefined })
    }],
    ["self-hashed coordinated review mutation", (output) => {
      const artifact = output.data.outcome_attribution
      artifact.review_required = true
      artifact.review_reason_codes = ["UNCERTAIN_OBSERVATIONS"]
      artifact.fingerprint = sha256({ ...artifact, fingerprint: undefined })
    }],
    ["APPROVED interaction-event review evidence", (output) => {
      const artifact = output.data.outcome_attribution
      const outcome = artifact.exposure_lineage[0].outcomes[0]
      outcome.review_resolution = "APPROVED"
      outcome.review_evidence_id = "evidence-e1"
    }],
    ["evidence content mutation", (output) => {
      output.evidence_refs[0].claim = "mutated envelope claim"
    }],
    ["causal mode mutation", (output) => { output.data.outcome_attribution.analysis_mode = "CAUSAL_EFFECT" }],
    ["review mismatch", (output) => { output.data.outcome_attribution.review_required = true }],
    ["causal language", (output) => {
      output.data.outcome_attribution.observations[0].level = "winner-segment"
      output.data.outcome_attribution.fingerprint = sha256({ ...output.data.outcome_attribution, fingerprint: undefined })
    }],
  ]
  for (const [label, mutate] of cases) {
    const output = structuredClone(success)
    mutate(output)
    assert.notDeepEqual(validateFupanAttributionOutputSemantics("fupan/attribute-outcomes", output), [], label)
  }
})

test("keeps idempotency and artifact version printable ASCII while profile versions remain opaque", async () => {
  const validators = await compileFupanSchemas()
  const input = fupanInput()
  input.context.idempotency_key = "fupan\nvalidator"
  assert.equal(validators.input(input), false)
  const unicodeVersion = fupanInput()
  unicodeVersion.context.product_profile_version = "版本/一"
  assert.equal(validators.input(unicodeVersion), true, JSON.stringify(validators.input.errors))
  assert.deepEqual(validateFupanInputSemantics("fupan/classify-outcome", unicodeVersion), [])
  const output = fupanOutput("completed")
  output.data.classified_outcome.version = "outcome/1\n"
  assert.equal(validators.output(output), false)
})
