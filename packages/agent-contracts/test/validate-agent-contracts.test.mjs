import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"

import {
  fromActionPreflightManifest,
  toActionPreflightManifest,
} from "../../contracts/dist/index.js"

import {
  validateAgentContracts,
  validateShouhengEvidencePair,
  validateShouhengInputSemantics,
  validateShouhengOutputSemantics,
} from "../scripts/validate-agent-contracts.mjs"

const packageRoot = path.resolve(import.meta.dirname, "..")

function canonicalForTest(value) {
  if (Array.isArray(value)) return value.map(canonicalForTest)
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalForTest(value[key])]))
  return value
}

function hashForTest(value) {
  return createHash("sha256").update(JSON.stringify(canonicalForTest(value)), "utf8").digest("hex")
}

function toCamelSubjectForTest(subject) {
  const schedule = {
    kind: subject.schedule.kind,
    ...(subject.schedule.run_at !== undefined ? { runAt: subject.schedule.run_at } : {}),
    ...(subject.schedule.time_zone !== undefined ? { timeZone: subject.schedule.time_zone } : {}),
    ...(subject.schedule.local_time !== undefined ? { localTime: subject.schedule.local_time } : {}),
    ...(subject.schedule.iso_weekdays !== undefined ? { isoWeekdays: subject.schedule.iso_weekdays } : {}),
    ...(subject.schedule.window_start !== undefined ? { windowStart: subject.schedule.window_start } : {}),
    ...(subject.schedule.window_end !== undefined ? { windowEnd: subject.schedule.window_end } : {}),
  }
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
    schedule,
    scheduleHash: subject.schedule_hash,
    attachments: subject.attachments,
    attachmentsHash: subject.attachments_hash,
    idempotencyKeyHash: subject.idempotency_key_hash,
    subjectFingerprint: subject.subject_fingerprint,
  }
}

function toCamelControlForTest(control) {
  const base = { key: control.key, state: control.state }
  if (control.state === "CURRENT") return { ...base, decision: control.decision, evidenceRefs: control.evidence_refs, observedAt: control.observed_at, ...(control.expires_at !== undefined ? { expiresAt: control.expires_at } : {}) }
  if (control.state === "UNKNOWN") return { ...base, evidenceRefs: [], ...(control.reason !== undefined ? { reason: control.reason } : {}) }
  if (control.state === "STALE") return { ...base, evidenceRefs: control.evidence_refs, observedAt: control.observed_at, expiresAt: control.expires_at }
  return { ...base, error: control.error }
}

function toCamelPreflightForTest(preflight) {
  return {
    schemaVersion: preflight.schema_version,
    artifactType: preflight.artifact_type,
    tenantId: preflight.tenant_id,
    subjectFingerprint: preflight.subject_fingerprint,
    status: preflight.status,
    controls: preflight.controls.map(toCamelControlForTest),
    blockedControls: preflight.blocked_controls,
    evidenceRefs: preflight.evidence_refs,
    ...(preflight.summary !== undefined ? { summary: preflight.summary } : {}),
    ...(preflight.error !== undefined ? { error: preflight.error } : {}),
    ...(preflight.risk_policy_version !== undefined ? { riskPolicyVersion: preflight.risk_policy_version } : {}),
    preflightFingerprint: preflight.preflight_fingerprint,
  }
}

function toCamelEvidenceForTest(ref) {
  return {
    id: ref.id,
    ...(ref.tenant_id !== undefined ? { tenantId: ref.tenant_id } : {}),
    ...(ref.reference_kind !== undefined ? { referenceKind: ref.reference_kind } : {}),
    sourceType: ref.source_type,
    sourceId: ref.source_id,
    claim: ref.claim,
    capturedAt: ref.captured_at,
    ...(ref.observed_at !== undefined ? { observedAt: ref.observed_at } : {}),
    ...(ref.expires_at !== undefined ? { expiresAt: ref.expires_at } : {}),
    confidence: ref.confidence,
    ...(ref.critical !== undefined ? { critical: ref.critical } : {}),
  }
}

function trustedReceiptFingerprintForTest(receipt) {
  return hashForTest({
    schemaVersion: receipt.schema_version,
    tenantId: receipt.tenant_id,
    asOf: receipt.as_of,
    preflight: toCamelPreflightForTest(receipt.preflight),
    evidenceRefs: receipt.evidence_refs.map(toCamelEvidenceForTest),
  })
}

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

async function shouhengSchemaValidators(skillName) {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  const contractsRoot = path.join(packageRoot, "contracts")
  for (const name of (await readdir(contractsRoot)).filter((entry) => entry.endsWith(".schema.json")).sort()) {
    ajv.addSchema(JSON.parse(await readFile(path.join(contractsRoot, name), "utf8")))
  }
  const skillRoot = path.join(packageRoot, "agents/shouheng/skills", skillName)
  return {
    input: ajv.compile(JSON.parse(await readFile(path.join(skillRoot, "input.schema.json"), "utf8"))),
    output: ajv.compile(JSON.parse(await readFile(path.join(skillRoot, "output.schema.json"), "utf8"))),
  }
}

function resignPreflightOutput(output) {
  const camel = toCamelPreflightForTest(output.data)
  delete camel.preflightFingerprint
  output.data.preflight_fingerprint = hashForTest(camel)
  return output
}

function toCamelItemForTest(item) {
  return {
    schemaVersion: item.schema_version,
    artifactType: item.artifact_type,
    id: item.id,
    tenantId: item.tenant_id,
    state: item.state,
    subjectFingerprint: item.subject_fingerprint,
    reviewSubject: toCamelSubjectForTest(item.review_subject),
    preflightFingerprint: item.preflight_fingerprint,
    trustedEvaluationFingerprint: item.trusted_evaluation_fingerprint,
    evidenceRefs: item.evidence_refs,
    ...(item.risk_summary !== undefined ? { riskSummary: item.risk_summary } : {}),
    reviewItemFingerprint: item.review_item_fingerprint,
  }
}

function resignReviewItemOutput(output) {
  const camel = toCamelItemForTest(output.data)
  delete camel.reviewItemFingerprint
  output.data.review_item_fingerprint = hashForTest(camel)
  return output
}

test("validates the complete eight-agent, twenty-four-skill library", async () => {
  const result = await validateAgentContracts({ root: packageRoot })

  assert.deepEqual(result, { agentCount: 8, skillCount: 24, fixtureCount: 48, sharedSchemaCount: 13 })
})

test("keeps the Shouheng pending review gate terminal", async () => {
  const skill = await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/SKILL.md"), "utf8")
  assert.doesNotMatch(skill, /feishu\/schedule-approved-outreach/)
  assert.doesNotMatch(skill, /zhibi\/revise-content/)
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  assert.deepEqual(fixture.next_handoffs, [])
  const inputSchema = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/input.schema.json"), "utf8"))
  const preflight = inputSchema.allOf[1].properties.data.properties.preflight
  assert.equal(preflight.allOf[1].properties.status.const, "PASSED")
})

test("keeps trusted evaluation outside the editable open-review manifest", async () => {
  const inputSchema = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/input.schema.json"), "utf8"))
  const actionSchema = JSON.parse(await readFile(path.join(packageRoot, "contracts/action-preflight.schema.json"), "utf8"))
  const dataSchema = inputSchema.allOf[1].properties.data
  assert.deepEqual(dataSchema.required, ["review_subject", "preflight"])
  assert.equal(dataSchema.properties.trusted_evaluation, undefined)
  assert.deepEqual(inputSchema.allOf[1].properties.context.required, ["tenant_id", "as_of"])
  assert.equal(actionSchema.$defs.trusted_receipt, undefined)
  assert.equal(actionSchema.$defs.trusted_evidence_ref, undefined)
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

test("requires Shouheng outer evidence_refs to exactly close over internal evidence", async () => {
  await withContractCopy(async (root) => {
    const fixturePath = "agents/shouheng/skills/preflight-action/fixtures/success.json"
    const fixture = JSON.parse(await readFile(path.join(root, fixturePath), "utf8"))
    fixture.evidence_refs = fixture.evidence_refs.slice(0, -1)
    await writeFile(path.join(root, fixturePath), JSON.stringify(fixture, null, 2))

    await assert.rejects(
      validateAgentContracts({ root }),
      /FIXTURE_SEMANTIC_INVALID.*preflight-action.*evidence/i,
    )
  })
})

test("keeps the official open-review fixture bound to its frozen paired receipt identity", async () => {
  await withContractCopy(async (root) => {
    for (const relativePath of [
      "agents/shouheng/skills/preflight-action/fixtures/success.json",
      "agents/shouheng/skills/open-review-gate/fixtures/success.json",
    ]) {
      const fixture = JSON.parse(await readFile(path.join(root, relativePath), "utf8"))
      fixture.evidence_refs[0].critical = true
      await writeFile(path.join(root, relativePath), JSON.stringify(fixture, null, 2))
    }

    await assert.rejects(
      validateAgentContracts({ root }),
      /FIXTURE_SEMANTIC_INVALID.*paired preflight output.*expected receipt identity/i,
    )
  })
})

test("enforces Shouheng artifact status to outer runtime status mapping", async () => {
  await withContractCopy(async (root) => {
    const fixturePath = "agents/shouheng/skills/preflight-action/fixtures/success.json"
    const fixture = JSON.parse(await readFile(path.join(root, fixturePath), "utf8"))
    fixture.data.status = "STOPPED"
    await writeFile(path.join(root, fixturePath), JSON.stringify(fixture, null, 2))

    await assert.rejects(
      validateAgentContracts({ root }),
      /FIXTURE_SEMANTIC_INVALID.*preflight-action.*status/i,
    )
  })
})

test("validates true paired public/runtime roundtrips for every Shouheng preflight status", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const openFixture = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  const validators = await shouhengSchemaValidators("preflight-action")
  for (const [artifactStatus, outerStatus] of [["PASSED", "completed"], ["STOPPED", "stopped"], ["FAILED", "failed"], ["NEEDS_REVIEW", "needs_review"]]) {
    const candidate = structuredClone(fixture)
    const input = {
      context: {
        tenant_id: "tenant-shouheng",
        actor_id: "actor-shouheng",
        workflow_run_id: "workflow-shouheng",
        skill_run_id: `preflight-${artifactStatus.toLowerCase()}`,
        product_profile_version: "product-profile/v1",
        idempotency_key: `preflight-${artifactStatus.toLowerCase()}`,
        agent_id: "shouheng",
        as_of: "2026-08-14T00:00:00.000Z",
      },
      data: {
        review_subject: structuredClone(openFixture.data.review_subject),
        controls: structuredClone(fixture.data.controls),
        evidence_refs: structuredClone(fixture.data.evidence_refs),
      },
      evidence_refs: structuredClone(fixture.evidence_refs),
    }
    candidate.data.status = artifactStatus
    candidate.status = outerStatus
    if (artifactStatus === "STOPPED") {
      input.data.controls[0].decision = "BLOCK"
      candidate.data.controls[0].decision = "BLOCK"
      candidate.data.blocked_controls = [candidate.data.controls[0].key]
      candidate.data.summary = "Preflight stopped because one or more required controls are not current and allowed."
    }
    if (artifactStatus === "FAILED") {
      const evidenceId = candidate.data.controls[0].evidence_refs[0]
      const errorControl = { key: candidate.data.controls[0].key, state: "ERROR", error: { code: "READ_FAILED", summary: "Control read unavailable" } }
      input.data.controls[0] = structuredClone(errorControl)
      input.data.evidence_refs = input.data.evidence_refs.filter((id) => id !== evidenceId)
      input.evidence_refs = input.evidence_refs.filter((ref) => ref.id !== evidenceId)
      candidate.data.controls[0] = structuredClone(errorControl)
      candidate.data.blocked_controls = [errorControl.key]
      candidate.data.evidence_refs = candidate.data.evidence_refs.filter((id) => id !== evidenceId)
      candidate.evidence_refs = candidate.evidence_refs.filter((ref) => ref.id !== evidenceId)
      candidate.data.error = structuredClone(errorControl.error)
      candidate.data.summary = errorControl.error.summary
      candidate.error = { code: "READ_FAILED", message: "Control read unavailable", retryable: false }
    }
    if (artifactStatus === "NEEDS_REVIEW") {
      input.data.elevated_risk = { version: "risk-policy/v1", reason: "Sensitive audience requires human review" }
      candidate.data.risk_policy_version = input.data.elevated_risk.version
      candidate.data.summary = input.data.elevated_risk.reason
    }
    resignPreflightOutput(candidate)

    assert.equal(validators.input(input), true, `${artifactStatus} input schema: ${JSON.stringify(validators.input.errors)}`)
    assert.equal(validators.output(candidate), true, `${artifactStatus} output schema: ${JSON.stringify(validators.output.errors)}`)
    assert.deepEqual(validateShouhengInputSemantics("shouheng/preflight-action", input), [], `${artifactStatus} input semantics`)
    assert.deepEqual(validateShouhengOutputSemantics("shouheng/preflight-action", candidate, input), [], `${artifactStatus} output semantics`)
    const runtime = fromActionPreflightManifest(candidate.data)
    assert.deepEqual(toActionPreflightManifest(runtime), candidate.data, `${artifactStatus} snake/camel roundtrip`)

    if (artifactStatus === "NEEDS_REVIEW") {
      const driftedRisk = structuredClone(candidate)
      driftedRisk.data.summary = "A different sanitized review reason"
      resignPreflightOutput(driftedRisk)
      assert.ok(
        validateShouhengOutputSemantics("shouheng/preflight-action", driftedRisk, input).some((issue) => /paired|derived|projection/i.test(issue)),
        "risk policy version and reason must remain exactly bound to the normalized input",
      )
    }

    const mismatched = structuredClone(candidate)
    mismatched.status = outerStatus === "completed" ? "stopped" : "completed"
    assert.ok(validateShouhengOutputSemantics("shouheng/preflight-action", mismatched, input).some((issue) => /must map to outer status/i.test(issue)), `${artifactStatus} must reject ${mismatched.status}`)
  }
})

test("rejects unsorted Shouheng public subject arrays even when semantic validation is called directly", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  fixture.data.review_subject.audience.buyer_ids = ["buyer-z", "buyer-a"]
  const issues = validateShouhengOutputSemantics("shouheng/open-review-gate", fixture)
  assert.ok(issues.some((issue) => /audience|sorted|canonical/i.test(issue)))
})

test("rejects unknown raw snake_case fields before Shouheng semantic conversion", async () => {
  await withContractCopy(async (root) => {
    const fixturePath = "agents/shouheng/skills/open-review-gate/fixtures/success.json"
    const fixture = JSON.parse(await readFile(path.join(root, fixturePath), "utf8"))
    fixture.data.review_subject.unexpected_field = true
    await writeFile(path.join(root, fixturePath), JSON.stringify(fixture, null, 2))
    await assert.rejects(
      validateAgentContracts({ root }),
      /FIXTURE_SCHEMA_INVALID.*open-review-gate.*additional properties/,
    )
  })
})

test("recomputes Shouheng output status from controls, risk, and error state", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))

  const blocked = structuredClone(fixture)
  blocked.data.status = "STOPPED"
  blocked.status = "stopped"
  const blockedIssues = validateShouhengOutputSemantics("shouheng/preflight-action", blocked)
  assert.ok(blockedIssues.some((issue) => /derived|controls|status/i.test(issue)), "all-ALLOW controls must not be relabelled STOPPED")

  const riskless = structuredClone(fixture)
  riskless.data.status = "NEEDS_REVIEW"
  riskless.status = "needs_review"
  const risklessIssues = validateShouhengOutputSemantics("shouheng/preflight-action", riskless)
  assert.ok(risklessIssues.some((issue) => /risk|status/i.test(issue)), "NEEDS_REVIEW requires explicit risk policy")

  const unsafeRisk = structuredClone(fixture)
  unsafeRisk.data.status = "NEEDS_REVIEW"
  unsafeRisk.data.risk_policy_version = "risk-policy/v1"
  unsafeRisk.data.summary = "provider payload https://unsafe.example"
  unsafeRisk.status = "needs_review"
  const unsafeRiskIssues = validateShouhengOutputSemantics("shouheng/preflight-action", unsafeRisk)
  assert.ok(unsafeRiskIssues.some((issue) => /sanitized|provider|risk/i.test(issue)), "risk reason must remain provider-neutral")

  const noError = structuredClone(fixture)
  noError.data.status = "FAILED"
  noError.status = "failed"
  const noErrorIssues = validateShouhengOutputSemantics("shouheng/preflight-action", noError)
  assert.ok(noErrorIssues.some((issue) => /error|status/i.test(issue)), "FAILED requires an ERROR control")
})

test("requires complete tenant-bound outer evidence references", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  delete fixture.evidence_refs[0].tenant_id
  const issues = validateShouhengOutputSemantics("shouheng/preflight-action", fixture)
  assert.ok(issues.some((issue) => /tenant|full refs|evidence/i.test(issue)))
})

test("requires complete evidence objects on the pending review output too", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  delete fixture.evidence_refs[0].source_id
  const issues = validateShouhengOutputSemantics("shouheng/open-review-gate", fixture)
  assert.ok(issues.some((issue) => /source_id|full evidence|evidence/i.test(issue)))
})

test("validates open-review input against a separately paired trusted preflight", async () => {
  assert.equal(typeof validateShouhengInputSemantics, "function")
  const openOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  const trustedOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const trustedReceipt = {
    schema_version: "trusted-action-preflight/v1",
    receipt_id: "",
    receipt_fingerprint: "",
    tenant_id: "tenant-shouheng",
    as_of: "2026-08-14T00:00:00.000Z",
    preflight: trustedOutput.data,
    evidence_refs: trustedOutput.evidence_refs,
  }
  trustedReceipt.receipt_fingerprint = trustedReceiptFingerprintForTest(trustedReceipt)
  trustedReceipt.receipt_id = `trusted-evaluation:${trustedReceipt.receipt_fingerprint}`
  const input = {
    context: { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" },
    data: {
      review_subject: openOutput.data.review_subject,
      preflight: trustedOutput.data,
    },
    evidence_refs: trustedOutput.evidence_refs,
  }
  assert.deepEqual(validateShouhengInputSemantics("shouheng/open-review-gate", input, trustedReceipt, trustedReceipt.receipt_id), [])
  const coordinated = structuredClone(input)
  coordinated.data.preflight.controls[0].decision = "BLOCK"
  coordinated.data.preflight.status = "PASSED"
  assert.ok(validateShouhengInputSemantics("shouheng/open-review-gate", coordinated, trustedReceipt, trustedReceipt.receipt_id).some((issue) => /derived|blocked|exactly|match/i.test(issue)))
  input.context.as_of = "2026-08-07T00:00:00.000Z"
  assert.ok(validateShouhengInputSemantics("shouheng/open-review-gate", input, trustedReceipt, trustedReceipt.receipt_id).some((issue) => /as_of|context|fresh/i.test(issue)))
  const forgedReceipt = structuredClone(trustedReceipt)
  forgedReceipt.receipt_fingerprint = "b".repeat(64)
  assert.ok(validateShouhengInputSemantics("shouheng/open-review-gate", { ...input, context: { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" } }, forgedReceipt, trustedReceipt.receipt_id).some((issue) => /identity|fingerprint|receipt/i.test(issue)))

  const coordinatedReceipt = structuredClone(trustedReceipt)
  const coordinatedInput = structuredClone({ ...input, context: { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" } })
  coordinatedReceipt.evidence_refs[0].critical = true
  coordinatedInput.evidence_refs[0].critical = true
  coordinatedReceipt.receipt_fingerprint = "b".repeat(64)
  coordinatedReceipt.receipt_id = `trusted-evaluation:${coordinatedReceipt.receipt_fingerprint}`
  assert.ok(
    validateShouhengInputSemantics("shouheng/open-review-gate", coordinatedInput, coordinatedReceipt, trustedReceipt.receipt_id).some((issue) => /payload|fingerprint|receipt/i.test(issue)),
    "coordinated receipt id/fingerprint/payload forgery must be rejected",
  )

  const resignedReceipt = structuredClone(trustedReceipt)
  const resignedInput = structuredClone({ ...input, context: { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" } })
  resignedReceipt.evidence_refs[0].critical = true
  resignedInput.evidence_refs[0].critical = true
  resignedReceipt.receipt_fingerprint = trustedReceiptFingerprintForTest(resignedReceipt)
  resignedReceipt.receipt_id = `trusted-evaluation:${resignedReceipt.receipt_fingerprint}`
  assert.ok(
    validateShouhengInputSemantics("shouheng/open-review-gate", resignedInput, resignedReceipt, trustedReceipt.receipt_id)
      .some((issue) => /paired|expected|authority|identity/i.test(issue)),
    "a fully valid re-sign must not replace the independently paired receipt identity",
  )

  const crossTenantInput = structuredClone({ ...input, context: { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" } })
  crossTenantInput.data.review_subject.tenant_id = "tenant-other"
  const camelSubject = toCamelSubjectForTest(crossTenantInput.data.review_subject)
  delete camelSubject.subjectFingerprint
  crossTenantInput.data.review_subject.subject_fingerprint = hashForTest(camelSubject)
  crossTenantInput.data.preflight.subject_fingerprint = crossTenantInput.data.review_subject.subject_fingerprint
  const camelPreflight = toCamelPreflightForTest(crossTenantInput.data.preflight)
  delete camelPreflight.preflightFingerprint
  crossTenantInput.data.preflight.preflight_fingerprint = hashForTest(camelPreflight)
  const crossTenantReceipt = structuredClone(trustedReceipt)
  crossTenantReceipt.preflight = structuredClone(crossTenantInput.data.preflight)
  crossTenantReceipt.receipt_fingerprint = trustedReceiptFingerprintForTest(crossTenantReceipt)
  crossTenantReceipt.receipt_id = `trusted-evaluation:${crossTenantReceipt.receipt_fingerprint}`
  assert.ok(
    validateShouhengInputSemantics("shouheng/open-review-gate", crossTenantInput, crossTenantReceipt, trustedReceipt.receipt_id).some((issue) => /subject tenant|review_subject.*tenant|tenant.*subject/i.test(issue)),
    "a fully re-signed cross-tenant review subject must be rejected",
  )
})

test("reuses canonical receipt temporal closure at the public boundary", async () => {
  const openOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  const trustedOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const receipt = {
    schema_version: "trusted-action-preflight/v1",
    receipt_id: "",
    receipt_fingerprint: "",
    tenant_id: "tenant-shouheng",
    as_of: "2026-08-14T00:00:00.000Z",
    preflight: trustedOutput.data,
    evidence_refs: structuredClone(trustedOutput.evidence_refs),
  }
  const input = {
    context: { tenant_id: "tenant-shouheng", as_of: receipt.as_of },
    data: { review_subject: openOutput.data.review_subject, preflight: trustedOutput.data },
    evidence_refs: structuredClone(trustedOutput.evidence_refs),
  }
  receipt.evidence_refs[0].observed_at = "2026-08-15T00:00:00.000Z"
  input.evidence_refs[0].observed_at = "2026-08-15T00:00:00.000Z"
  receipt.receipt_fingerprint = trustedReceiptFingerprintForTest(receipt)
  receipt.receipt_id = `trusted-evaluation:${receipt.receipt_fingerprint}`

  assert.ok(
    validateShouhengInputSemantics("shouheng/open-review-gate", input, receipt, receipt.receipt_id)
      .some((issue) => /future|as_of|asOf/i.test(issue)),
    "public validation must reuse the canonical receipt temporal closure",
  )
})

test("binds public context as_of by canonical bytes", async () => {
  const openOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  const trustedOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const receipt = {
    schema_version: "trusted-action-preflight/v1",
    receipt_id: "",
    receipt_fingerprint: "",
    tenant_id: "tenant-shouheng",
    as_of: "2026-08-14T00:00:00.000Z",
    preflight: trustedOutput.data,
    evidence_refs: trustedOutput.evidence_refs,
  }
  receipt.receipt_fingerprint = trustedReceiptFingerprintForTest(receipt)
  receipt.receipt_id = `trusted-evaluation:${receipt.receipt_fingerprint}`
  const input = {
    context: { tenant_id: "tenant-shouheng", as_of: "2026-08-14T08:00:00+08:00" },
    data: { review_subject: openOutput.data.review_subject, preflight: trustedOutput.data },
    evidence_refs: trustedOutput.evidence_refs,
  }

  assert.ok(
    validateShouhengInputSemantics("shouheng/open-review-gate", input, receipt, receipt.receipt_id)
      .some((issue) => /canonical|byte|as_of|context/i.test(issue)),
    "paired receipt as_of must match canonical context bytes, not only the parsed instant",
  )
})

test("requires the preflight input semantic boundary to close tenant/as_of and all evidence refs", async () => {
  const preflightOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const openOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  const input = {
    context: { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" },
    data: {
      review_subject: openOutput.data.review_subject,
      controls: preflightOutput.data.controls,
      evidence_refs: preflightOutput.data.evidence_refs,
    },
    evidence_refs: preflightOutput.evidence_refs,
  }
  assert.deepEqual(validateShouhengInputSemantics("shouheng/preflight-action", input), [])
  const missingContext = structuredClone(input)
  delete missingContext.context.as_of
  assert.ok(validateShouhengInputSemantics("shouheng/preflight-action", missingContext).some((issue) => /context|as_of/i.test(issue)))
  const extra = structuredClone(input)
  extra.evidence_refs.push({ ...extra.evidence_refs[0], id: "ev-extra" })
  assert.ok(validateShouhengInputSemantics("shouheng/preflight-action", extra).some((issue) => /evidence|union|extra/i.test(issue)))
  const duplicate = structuredClone(input)
  duplicate.evidence_refs.push(structuredClone(duplicate.evidence_refs[0]))
  assert.ok(validateShouhengInputSemantics("shouheng/preflight-action", duplicate).some((issue) => /duplicate|evidence/i.test(issue)))
  const crossTenant = structuredClone(input)
  crossTenant.evidence_refs[0].tenant_id = "tenant-other"
  assert.ok(validateShouhengInputSemantics("shouheng/preflight-action", crossTenant).some((issue) => /tenant|evidence/i.test(issue)))
})

test("derives the public preflight result from its paired normalized input", async () => {
  const output = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const openOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  const blockedInput = {
    context: { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" },
    data: {
      review_subject: openOutput.data.review_subject,
      controls: structuredClone(output.data.controls),
      evidence_refs: structuredClone(output.data.evidence_refs),
    },
    evidence_refs: structuredClone(output.evidence_refs),
  }
  blockedInput.data.controls[0].decision = "BLOCK"
  assert.deepEqual(validateShouhengInputSemantics("shouheng/preflight-action", blockedInput), [])
  assert.ok(
    validateShouhengOutputSemantics("shouheng/preflight-action", output, blockedInput)
      .some((issue) => /paired|input|derived|STOPPED/i.test(issue)),
    "a valid PASSED output must not be accepted for a normalized input that derives STOPPED",
  )
})

test("requires preflight and open-review evidence refs to be full-object identical by id", async () => {
  const preflightOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const openOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  assert.deepEqual(validateShouhengEvidencePair(preflightOutput, openOutput), [])
  const drifted = structuredClone(openOutput)
  drifted.evidence_refs[0].claim = "different claim"
  assert.ok(validateShouhengEvidencePair(preflightOutput, drifted).some((issue) => /evidence|claim|identical|match/i.test(issue)))
  const criticalDrift = structuredClone(openOutput)
  criticalDrift.evidence_refs[0].critical = true
  assert.ok(validateShouhengEvidencePair(preflightOutput, criticalDrift).some((issue) => /evidence|critical|identical|match/i.test(issue)))
  const missing = structuredClone(openOutput)
  missing.evidence_refs.pop()
  assert.ok(validateShouhengEvidencePair(preflightOutput, missing).some((issue) => /evidence|missing|closure/i.test(issue)))
})

test("rejects public full evidence chronology drift for observed and expiry boundaries", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const futureObserved = structuredClone(fixture)
  futureObserved.context = { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" }
  futureObserved.evidence_refs[0].observed_at = "2026-08-15T00:00:00.000Z"
  assert.ok(
    validateShouhengOutputSemantics("shouheng/preflight-action", futureObserved).some((issue) => /observed|future|as_of/i.test(issue)),
    "public output must reject observed_at after as_of",
  )

  const expiresBeforeObserved = structuredClone(fixture)
  expiresBeforeObserved.context = { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" }
  expiresBeforeObserved.evidence_refs[0].observed_at = "2026-08-10T00:00:00.000Z"
  expiresBeforeObserved.evidence_refs[0].expires_at = "2026-08-09T00:00:00.000Z"
  assert.ok(
    validateShouhengOutputSemantics("shouheng/preflight-action", expiresBeforeObserved).some((issue) => /expires|observed/i.test(issue)),
    "public output must reject expires_at before observed_at",
  )

  const input = {
    context: { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" },
    data: {
      review_subject: fixture.data.review_subject,
      controls: fixture.data.controls,
      evidence_refs: fixture.data.evidence_refs,
    },
    evidence_refs: structuredClone(fixture.evidence_refs),
  }
  input.evidence_refs[0].observed_at = "2026-08-15T00:00:00.000Z"
  assert.ok(
    validateShouhengInputSemantics("shouheng/preflight-action", input).some((issue) => /observed|future|as_of/i.test(issue)),
    "public input must reject observed_at after as_of",
  )
})

test("rejects unsorted raw public preflight evidence references instead of normalizing them", async () => {
  const output = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const unsortedOutput = structuredClone(output)
  unsortedOutput.data.evidence_refs.reverse()
  resignPreflightOutput(unsortedOutput)
  assert.ok(
    validateShouhengOutputSemantics("shouheng/preflight-action", unsortedOutput).some((issue) => /sorted|evidence_refs|canonical/i.test(issue)),
    "public output evidence_refs order is part of the signed manifest",
  )

  const openOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  const input = {
    context: { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" },
    data: {
      review_subject: openOutput.data.review_subject,
      controls: output.data.controls,
      evidence_refs: [...output.data.evidence_refs].reverse(),
    },
    evidence_refs: output.evidence_refs,
  }
  assert.ok(
    validateShouhengInputSemantics("shouheng/preflight-action", input).some((issue) => /sorted|evidence_refs|canonical/i.test(issue)),
    "public input evidence_refs order must not be normalized before validation",
  )
})

test("requires canonical UTC millisecond bytes for public preflight input context as_of", async () => {
  const output = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const openOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  const input = {
    context: { tenant_id: "tenant-shouheng", as_of: "2026-08-14T08:00:00+08:00" },
    data: {
      review_subject: openOutput.data.review_subject,
      controls: output.data.controls,
      evidence_refs: output.data.evidence_refs,
    },
    evidence_refs: output.evidence_refs,
  }
  assert.ok(
    validateShouhengInputSemantics("shouheng/preflight-action", input).some((issue) => /canonical|UTC|millisecond|as_of/i.test(issue)),
    "offset timestamps must be rejected even when they represent the same instant",
  )

  input.context.as_of = "2026-08-14T00:00:00Z"
  assert.ok(
    validateShouhengInputSemantics("shouheng/preflight-action", input).some((issue) => /canonical|UTC|millisecond|as_of/i.test(issue)),
    "non-millisecond timestamps must be rejected at the semantic boundary",
  )
})

test("closes FAILED preflight outer error to data error and the ERROR control", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const failed = structuredClone(fixture)
  const evidenceId = failed.data.controls[0].evidence_refs[0]
  const error = { code: "READ_FAILED", summary: "Control read unavailable" }
  failed.data.controls[0] = { key: failed.data.controls[0].key, state: "ERROR", error }
  failed.data.status = "FAILED"
  failed.data.blocked_controls = [failed.data.controls[0].key]
  failed.data.evidence_refs = failed.data.evidence_refs.filter((id) => id !== evidenceId)
  failed.evidence_refs = failed.evidence_refs.filter((ref) => ref.id !== evidenceId)
  failed.data.error = error
  failed.data.summary = error.summary
  failed.status = "failed"
  failed.error = { code: error.code, message: error.summary, retryable: false }
  resignPreflightOutput(failed)
  assert.deepEqual(validateShouhengOutputSemantics("shouheng/preflight-action", failed), [])

  const mismatchedOuter = structuredClone(failed)
  mismatchedOuter.error.message = "different outer message"
  assert.ok(
    validateShouhengOutputSemantics("shouheng/preflight-action", mismatchedOuter).some((issue) => /outer|error|closure|match/i.test(issue)),
    "FAILED outer result.error must exactly close to the data error",
  )
  const missingOuter = structuredClone(failed)
  delete missingOuter.error
  assert.ok(
    validateShouhengOutputSemantics("shouheng/preflight-action", missingOuter).some((issue) => /outer|error|closure|required/i.test(issue)),
    "FAILED output must carry the closed outer error",
  )
})

test("binds paired open-review risk version/reason summary through the signed review item", async () => {
  const openOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/open-review-gate/fixtures/success.json"), "utf8"))
  const trustedOutput = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const receipt = {
    schema_version: "trusted-action-preflight/v1",
    receipt_id: "",
    receipt_fingerprint: "",
    tenant_id: "tenant-shouheng",
    as_of: "2026-08-14T00:00:00.000Z",
    preflight: trustedOutput.data,
    evidence_refs: trustedOutput.evidence_refs,
  }
  receipt.receipt_fingerprint = trustedReceiptFingerprintForTest(receipt)
  receipt.receipt_id = `trusted-evaluation:${receipt.receipt_fingerprint}`
  const riskSummary = "risk-policy/v1: Sensitive audience requires human review"
  const input = {
    context: { tenant_id: "tenant-shouheng", as_of: receipt.as_of },
    data: {
      review_subject: openOutput.data.review_subject,
      preflight: trustedOutput.data,
      risk_summary: riskSummary,
    },
    evidence_refs: trustedOutput.evidence_refs,
  }
  const candidate = structuredClone(openOutput)
  candidate.data.risk_summary = riskSummary
  resignReviewItemOutput(candidate)
  assert.deepEqual(validateShouhengInputSemantics("shouheng/open-review-gate", input, receipt, receipt.receipt_id), [])
  assert.deepEqual(validateShouhengOutputSemantics("shouheng/open-review-gate", candidate, input, receipt, receipt.receipt_id), [])

  const resignedTamper = structuredClone(candidate)
  resignedTamper.data.risk_summary = "risk-policy/v2: Different reason"
  resignReviewItemOutput(resignedTamper)
  assert.ok(
    validateShouhengOutputSemantics("shouheng/open-review-gate", resignedTamper, input, receipt, receipt.receipt_id).some((issue) => /risk|bind|paired|summary|identity/i.test(issue)),
    "a resigned risk version/reason change must not replace the paired review item",
  )
})

test("accepts a de-identified business-shaped evidence case and rejects its expiry anomaly", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/shouheng/skills/preflight-action/fixtures/success.json"), "utf8"))
  const businessCase = structuredClone(fixture)
  businessCase.context = { tenant_id: "tenant-shouheng", as_of: "2026-08-14T00:00:00.000Z" }
  businessCase.evidence_refs[0] = {
    ...businessCase.evidence_refs[0],
    reference_kind: "canonical_external",
    source_type: "trade",
    source_id: "trade-record-0001",
    claim: "Purchasing window confirmed for industrial fasteners.",
    captured_at: "2026-08-07T03:00:00.000Z",
    observed_at: "2026-08-07T03:00:00.000Z",
    expires_at: "2026-08-20T03:00:00.000Z",
  }
  assert.deepEqual(validateShouhengOutputSemantics("shouheng/preflight-action", businessCase), [])

  const anomalous = structuredClone(businessCase)
  anomalous.evidence_refs[0].expires_at = "2026-08-06T03:00:00.000Z"
  assert.ok(
    validateShouhengOutputSemantics("shouheng/preflight-action", anomalous).some((issue) => /expires|observed/i.test(issue)),
    "the de-identified business shape must retain expiry chronology protection",
  )
})
