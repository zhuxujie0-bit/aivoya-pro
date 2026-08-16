import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"

import { computeZhibiPublicContentFingerprint, computeZhibiPublicNativeFingerprint, validateAgentContracts, validateZhibiInputSemantics, validateZhibiOutputSemantics } from "../scripts/validate-agent-contracts.mjs"

const packageRoot = path.resolve(import.meta.dirname, "..")

function publicSemanticHash(value) {
  const setKeys = new Set(["authorizationEvidenceIds", "evidenceIds", "claimIds", "sourceArtifactIds", "attachments", "sourceLineage", "usedClaims", "reviews"])
  const camel = (item) => {
    if (Array.isArray(item)) return item.map(camel)
    if (!item || typeof item !== "object") return item
    return Object.fromEntries(Object.entries(item).map(([key, nested]) => [key.replace(/_([a-z])/g, (_match, letter) => letter.toUpperCase()), camel(nested)]))
  }
  const canonical = (item, parentKey = "") => {
    if (Array.isArray(item)) {
      const values = item.map((nested) => canonical(nested))
      return setKeys.has(parentKey) ? values.sort((left, right) => JSON.stringify(left) < JSON.stringify(right) ? -1 : JSON.stringify(left) > JSON.stringify(right) ? 1 : 0) : values
    }
    if (!item || typeof item !== "object") return item
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, canonical(item[key], key)]))
  }
  return createHash("sha256").update(JSON.stringify(canonical(camel(value)))).digest("hex")
}

function publicRevisionSnapshot(artifact) {
  return {
    channel: artifact.channel,
    language: artifact.language,
    subject: artifact.subject,
    body: artifact.body,
    render_blocks: artifact.render_blocks,
    used_claim_ids: (artifact.used_claims ?? []).map(({ id }) => id).sort(),
    audience_hash: artifact.audience?.audience_hash,
    schedule_constraint_hash: artifact.schedule_constraint_hash,
    attachments: artifact.attachments,
    template_fingerprint: artifact.template?.fingerprint,
    renderer_version: artifact.renderer_version,
    source_lineage_hash: publicSemanticHash(artifact.source_lineage),
    authorization_evidence_hash: publicSemanticHash(artifact.authorization_evidence_ids),
    claim_bundle_fingerprint: artifact.claim_bundle_ref?.fingerprint,
    intent_fingerprint: artifact.intent_ref?.fingerprint,
    feedback_fingerprint: artifact.revision_binding?.feedback?.fingerprint ?? publicSemanticHash(null),
    review_history_fingerprint: artifact.revision_binding?.review_history_fingerprint ?? publicSemanticHash(null),
  }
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

async function pairedZhibiInput(skill, fixture = "success") {
  return JSON.parse(await readFile(path.join(packageRoot, `agents/zhibi/skills/${skill}/fixtures/inputs/${fixture}.json`), "utf8"))
}

test("validates the complete eight-agent, twenty-four-skill library", async () => {
  const result = await validateAgentContracts({ root: packageRoot })

  // 13, not 12: this branch adds contracts/zhibi-content.schema.json as a shared schema.
  // The count is deliberately hardcoded so that adding a shared schema cannot pass unnoticed —
  // it is a canary, and this is the intended way to answer it.
  assert.deepEqual(result, { agentCount: 8, skillCount: 24, fixtureCount: 48, sharedSchemaCount: 13 })
})

test("requires completed build-profile results to use the V2.2 profile reference contract", async () => {
  await withContractCopy(async (root) => {
    await replace(
      root,
      "agents/xiwei/skills/build-product-profile/fixtures/success.json",
      '"artifact_type": "product_qualification_profile_ref"',
      '"artifact_type": "product_qualification_profile"',
    )

    await assert.rejects(
      validateAgentContracts({ root }),
      /FIXTURE_SCHEMA_INVALID.*build-product-profile.*artifact_type/,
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

test("rejects Zhibi completed fixtures without a typed content artifact", async () => {
  await withContractCopy(async (root) => {
    const fixture = "agents/zhibi/skills/draft-outreach-message/fixtures/success.json"
    await replace(root, fixture, '"artifact_type":', '"removed_artifact_type":')

    await assert.rejects(
      validateAgentContracts({ root }),
      /FIXTURE_SCHEMA_INVALID.*draft-outreach-message.*artifact_type/,
    )
  })
})

test("rejects Zhibi stopped fixtures that smuggle an artifact, evidence projection, or handoff", async () => {
  await withContractCopy(async (root) => {
    const fixture = "agents/zhibi/skills/draft-outreach-message/fixtures/stop.json"
    await replace(root, fixture, '"reason_code":', '"artifact_id": "smuggled", "reason_code":')
    await assert.rejects(validateAgentContracts({ root }), /FIXTURE_SCHEMA_INVALID.*draft-outreach-message.*additional properties/)
  })
})

test("binds each completed Zhibi Skill to its exact artifact type", async () => {
  await withContractCopy(async (root) => {
    const fixture = "agents/zhibi/skills/draft-outreach-message/fixtures/success.json"
    await replace(root, fixture, '"artifact_type": "outreach_draft"', '"artifact_type": "inbox_reply_draft"')
    await assert.rejects(validateAgentContracts({ root }), /FIXTURE_SCHEMA_INVALID.*draft-outreach-message.*artifact_type/)
  })
})

test("declares zero tools and no model or prompt dependency in every Zhibi fixture", async () => {
  for (const skill of ["draft-outreach-message", "draft-inbox-reply", "revise-content"]) {
    for (const name of ["success", "stop"]) {
      const fixture = JSON.parse(await readFile(path.join(packageRoot, `agents/zhibi/skills/${skill}/fixtures/${name}.json`), "utf8"))
      assert.equal(fixture.telemetry.tool_calls, 0)
      assert.equal(fixture.telemetry.model_version, "zhibi-deterministic-content-core/v1")
      assert.equal(fixture.telemetry.prompt_version, "none")
    }
  }
})

test("declares the three Zhibi Skills as deterministic binders with no tool access", async () => {
  for (const skill of ["draft-outreach-message", "draft-inbox-reply", "revise-content"]) {
    const source = await readFile(path.join(packageRoot, `agents/zhibi/skills/${skill}/SKILL.md`), "utf8")
    assert.match(source, /allowed_tools: \[\]/)
    assert.match(source, /does not infer/i)
  }
})

test("requires one schema-valid paired normalized input for every official Zhibi output fixture", async () => {
  await withContractCopy(async (root) => {
    await rm(path.join(root, "agents/zhibi/skills/revise-content/fixtures/inputs/success.json"))
    await assert.rejects(validateAgentContracts({ root }), /INVALID_ZHIBI_INPUT_FIXTURE_SET.*zhibi\/revise-content/)
  })
  await withContractCopy(async (root) => {
    await replace(root, "agents/zhibi/skills/draft-outreach-message/fixtures/inputs/success.json", '"eligibility": "ALLOWED"', '"eligibility": "MAYBE"')
    await assert.rejects(validateAgentContracts({ root }), /INPUT_FIXTURE_SCHEMA_INVALID.*zhibi\/draft-outreach-message/)
  })
})

test("accepts the exact public schema and semantic roundtrip for all three Zhibi Skills and four terminal states", async () => {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  const contractNames = (await import("node:fs/promises")).readdir(path.join(packageRoot, "contracts"), { withFileTypes: true })
  for (const entry of (await contractNames).filter((item) => item.isFile() && item.name.endsWith(".schema.json")).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    ajv.addSchema(JSON.parse(await readFile(path.join(packageRoot, "contracts", entry.name), "utf8")))
  }

  const cases = [
    ["draft-outreach-message", "RECIPIENT_OR_CHANNEL_UNVERIFIED", (input) => { input.data.eligibility = "UNKNOWN" }, "ev-zhibi-draft-outreach-message"],
    ["draft-inbox-reply", "REPLY_INTENT_UNCONFIRMED", (input) => {
      input.data.trusted_reply_intent.state = "UNKNOWN"
      const { fingerprint: _fingerprint, ...body } = input.data.trusted_reply_intent
      input.data.trusted_reply_intent.fingerprint = publicSemanticHash(body)
    }, "ev-zhibi-draft-inbox-reply"],
    ["revise-content", "FEEDBACK_CONFLICT", (input) => {
      input.data.feedback.conflicts = true
      const { fingerprint: _fingerprint, ...body } = input.data.feedback
      input.data.feedback.fingerprint = publicSemanticHash(body)
    }, "ev-zhibi-revise-content"],
  ]
  for (const [skill, reviewCode, makeReview, reviewEvidenceId] of cases) {
    const skillId = `zhibi/${skill}`
    const outputSchema = JSON.parse(await readFile(path.join(packageRoot, `agents/zhibi/skills/${skill}/output.schema.json`), "utf8"))
    const validateOutput = ajv.compile(outputSchema)
    const completed = JSON.parse(await readFile(path.join(packageRoot, `agents/zhibi/skills/${skill}/fixtures/success.json`), "utf8"))
    const completedInput = await pairedZhibiInput(skill)
    const stopped = JSON.parse(await readFile(path.join(packageRoot, `agents/zhibi/skills/${skill}/fixtures/stop.json`), "utf8"))
    const stoppedInput = await pairedZhibiInput(skill, "stop")
    const reviewInput = structuredClone(completedInput)
    makeReview(reviewInput)
    const reviewEvidence = reviewInput.evidence_refs.find(({ id }) => id === reviewEvidenceId)
    const needsReview = {
      status: "needs_review", skill_id: skillId,
      data: { tenant_id: reviewInput.context.tenant_id, as_of: reviewInput.context.as_of, reason_code: reviewCode.toLowerCase(), summary: "Deterministic review gate.", evidence_ids: [reviewEvidenceId] },
      evidence_refs: [reviewEvidence], telemetry: { duration_ms: 0, tool_calls: 0, model_version: "zhibi-deterministic-content-core/v1", prompt_version: "none" }, next_handoffs: [],
    }
    const failedInput = structuredClone(completedInput)
    failedInput.data.content_intent.fingerprint = "0".repeat(64)
    const failed = {
      status: "failed", skill_id: skillId, data: { reason_code: "content_intent_fingerprint_mismatch", summary: "Failed closed without side effects." }, evidence_refs: [],
      telemetry: { duration_ms: 0, tool_calls: 0, model_version: "zhibi-deterministic-content-core/v1", prompt_version: "none" }, next_handoffs: [],
      error: { code: "CONTENT_INTENT_FINGERPRINT_MISMATCH", message: "Content intent fingerprint validation failed.", retryable: false },
    }
    for (const [status, output, input] of [["completed", completed, completedInput], ["needs_review", needsReview, reviewInput], ["stopped", stopped, stoppedInput], ["failed", failed, failedInput]]) {
      assert.equal(validateOutput(output), true, `${skillId}/${status}: ${JSON.stringify(validateOutput.errors)}`)
      assert.deepEqual(validateZhibiOutputSemantics(skillId, output, input), [], `${skillId}/${status}`)
    }
  }
})

test("rejects coordinated completed-output projection re-signs while every paired Zhibi input remains unchanged", async () => {
  for (const skill of ["draft-outreach-message", "draft-inbox-reply", "revise-content"]) {
    const skillId = `zhibi/${skill}`
    const input = await pairedZhibiInput(skill)
    const original = JSON.parse(await readFile(path.join(packageRoot, `agents/zhibi/skills/${skill}/fixtures/success.json`), "utf8"))
    const mutations = [
      (output) => { output.data.intent_ref.intent_id = "output-only-intent" },
      (output) => { output.data.claim_bundle_ref.bundle_id = "output-only-bundle" },
      (output) => {
        output.data.render_blocks[0].text = "Output-only resigned body."
        output.data.body = output.data.render_blocks.map(({ text }) => text).join("\n\n")
        output.data.content_fingerprint = computeZhibiPublicContentFingerprint(output.data)
        if (output.data.structural_diff) output.data.structural_diff.new_content_fingerprint = output.data.content_fingerprint
      },
      ...(skill === "revise-content" ? [] : [(output) => { output.data.content_version = "content/2" }]),
    ]
    for (const mutate of mutations) {
      const output = structuredClone(original)
      mutate(output)
      output.data.native_fingerprint = computeZhibiPublicNativeFingerprint(output.data)
      output.data.artifact_id = `content:${output.data.native_fingerprint}`
      const issues = validateZhibiOutputSemantics(skillId, output, input)
      assert.ok(issues.includes("completed artifact input projection mismatch"), `${skillId}: ${issues.join("; ")}`)
    }
  }
})

test("compares completed paired evidence as a canonical full-ref set", async () => {
  const skill = "draft-outreach-message"
  const skillId = `zhibi/${skill}`
  const input = await pairedZhibiInput(skill)
  const output = JSON.parse(await readFile(path.join(packageRoot, `agents/zhibi/skills/${skill}/fixtures/success.json`), "utf8"))
  const secondRef = {
    ...input.evidence_refs[0],
    id: "ev-zhibi-second",
    source_id: "source-zhibi-second",
    claim: "A second authorization reference.",
  }
  input.evidence_refs.push(secondRef)
  input.data.content_intent.authorization_evidence_ids.push(secondRef.id)
  const { fingerprint: _inputFingerprint, ...intentBody } = input.data.content_intent
  input.data.content_intent.fingerprint = publicSemanticHash(intentBody)

  output.evidence_refs.push(structuredClone(secondRef))
  output.data.authorization_evidence_ids.push(secondRef.id)
  output.data.evidence_ids.push(secondRef.id)
  output.data.intent_ref.fingerprint = input.data.content_intent.fingerprint
  output.data.native_fingerprint = computeZhibiPublicNativeFingerprint(output.data)
  output.data.artifact_id = `content:${output.data.native_fingerprint}`
  assert.deepEqual(validateZhibiOutputSemantics(skillId, output, input), [])

  const inputReordered = structuredClone(input)
  inputReordered.evidence_refs.reverse()
  assert.deepEqual(validateZhibiOutputSemantics(skillId, output, inputReordered), [])

  const outputReordered = structuredClone(output)
  outputReordered.evidence_refs.reverse()
  assert.deepEqual(validateZhibiOutputSemantics(skillId, outputReordered, input), [])

  for (const mutate of [
    (ref) => { ref.claim = "Changed evidence content." },
    (ref) => { ref.tenant_id = "tenant-other" },
    (ref) => { ref.confidence = 0.8 },
  ]) {
    const changed = structuredClone(output)
    mutate(changed.evidence_refs[1])
    assert.ok(validateZhibiOutputSemantics(skillId, changed, input).includes("completed evidence input projection mismatch"))
  }
})

test("rejects stopped and failed public results whose paired inputs derive completed for all three Zhibi Skills", async () => {
  for (const skill of ["draft-outreach-message", "draft-inbox-reply", "revise-content"]) {
    const skillId = `zhibi/${skill}`
    const completedInput = await pairedZhibiInput(skill)
    const stopped = JSON.parse(await readFile(path.join(packageRoot, `agents/zhibi/skills/${skill}/fixtures/stop.json`), "utf8"))
    assert.ok(validateZhibiOutputSemantics(skillId, stopped, completedInput).includes("terminal status input gate mismatch"), skillId)
    const failed = {
      status: "failed", skill_id: skillId, data: { reason_code: "contract_integrity_failure", summary: "Failed closed." }, evidence_refs: [],
      telemetry: { duration_ms: 0, tool_calls: 0, model_version: "zhibi-deterministic-content-core/v1", prompt_version: "none" }, next_handoffs: [],
      error: { code: "CONTRACT_INTEGRITY_FAILURE", message: "Contract integrity validation failed.", retryable: false },
    }
    assert.ok(validateZhibiOutputSemantics(skillId, failed, completedInput).includes("terminal status input gate mismatch"), skillId)
  }
})

test("requires exact same-tenant evidence closure in completed Zhibi fixtures", async () => {
  await withContractCopy(async (root) => {
    const fixture = "agents/zhibi/skills/draft-outreach-message/fixtures/success.json"
    await replace(root, fixture, '"tenant_id": "tenant-zhibi",\n      "reference_kind"', '"tenant_id": "tenant-other",\n      "reference_kind"')
    await assert.rejects(validateAgentContracts({ root }), /FIXTURE_SEMANTIC_INVALID.*draft-outreach-message.*tenant/)
  })
})

test("validates full same-tenant Foundation evidence on public needs-review results", () => {
  const output = {
    status: "needs_review",
    data: { tenant_id: "tenant-zhibi", as_of: "2026-08-14T00:00:00Z", reason_code: "source_unknown", summary: "Review required.", evidence_ids: ["ev-review"] },
    evidence_refs: [{ id: "ev-review", tenant_id: "tenant-other", source_type: "human", source_id: "review", claim: "review", captured_at: "invalid", confidence: 2 }],
    next_handoffs: [],
  }
  const issues = validateZhibiOutputSemantics("zhibi/draft-outreach-message", output)
  assert.ok(issues.includes("needs-review evidence tenant mismatch"))
  assert.ok(issues.includes("invalid needs-review Foundation evidence"))
  assert.ok(validateZhibiOutputSemantics("zhibi/draft-outreach-message", { ...output, evidence_refs: [] }).includes("needs-review evidence required"))
  const impossibleDate = { ...output, evidence_refs: [{ ...output.evidence_refs[0], tenant_id: "tenant-zhibi", captured_at: "2026-02-31T00:00:00Z", confidence: 1, reference_kind: "human_review" }] }
  assert.ok(validateZhibiOutputSemantics("zhibi/draft-outreach-message", impossibleDate).includes("invalid needs-review Foundation evidence"))
  const duplicateId = { ...impossibleDate, evidence_refs: [{ ...impossibleDate.evidence_refs[0], captured_at: "2026-02-28T00:00:00Z" }, { ...impossibleDate.evidence_refs[0], captured_at: "2026-02-28T00:00:00Z", claim: "different" }] }
  assert.ok(validateZhibiOutputSemantics("zhibi/draft-outreach-message", duplicateId).includes("duplicate needs-review evidence IDs"))
  const expired = { ...output, evidence_refs: [{ ...output.evidence_refs[0], tenant_id: "tenant-zhibi", reference_kind: "human_review", captured_at: "2026-08-01T00:00:00Z", expires_at: "2026-08-13T00:00:00Z", confidence: 1 }] }
  assert.ok(validateZhibiOutputSemantics("zhibi/draft-outreach-message", expired).includes("invalid needs-review Foundation evidence"))
  const unrelated = { ...output, evidence_refs: [...output.evidence_refs, { ...output.evidence_refs[0], id: "ev-unrelated", tenant_id: "tenant-zhibi", reference_kind: "human_review", captured_at: "2026-08-01T00:00:00Z", confidence: 1 }] }
  assert.ok(validateZhibiOutputSemantics("zhibi/draft-outreach-message", unrelated).includes("needs-review evidence closure mismatch"))

  const normalizedInput = {
    context: { tenant_id: "tenant-zhibi", as_of: "2026-08-14T00:00:00Z" },
    data: {
      content_intent: {
        source_artifacts: [{ id: "source-review", state: "UNKNOWN", evidence_ids: ["ev-review"] }],
        render_blocks: [],
        binding_evidence: {
          audience_evidence_ids: ["ev-audience"], channel_evidence_ids: ["ev-channel"], schedule_evidence_ids: [],
          template_evidence_ids: [], attachment_evidence_ids: [], predecessor_evidence_ids: [],
        },
      },
      approved_claim_bundle: { claims: [] },
    },
  }
  const mirroredUnrelated = {
    ...output,
    data: { ...output.data, reason_code: "SOURCE_NOT_CURRENT", evidence_ids: ["ev-review", "ev-unrelated"] },
    evidence_refs: [
      { ...impossibleDate.evidence_refs[0], id: "ev-review", captured_at: "2026-08-01T00:00:00Z" },
      { ...impossibleDate.evidence_refs[0], id: "ev-unrelated", source_id: "unrelated", claim: "unrelated", captured_at: "2026-08-01T00:00:00Z" },
    ],
  }
  assert.ok(validateZhibiOutputSemantics("zhibi/draft-outreach-message", mirroredUnrelated, normalizedInput).includes("needs-review diagnostic evidence mismatch"))
})

test("rejects completed public Zhibi artifacts with extra but internally mirrored evidence", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/draft-outreach-message/fixtures/success.json"), "utf8"))
  fixture.evidence_refs.push({ ...fixture.evidence_refs[0], id: "ev-extra", source_id: "extra" })
  fixture.data.evidence_ids.push("ev-extra")
  fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
  fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`
  assert.ok(validateZhibiOutputSemantics("zhibi/draft-outreach-message", fixture).includes("evidence closure mismatch"))
})

test("recomputes Zhibi public intent and claim-bundle fingerprints", () => {
  const input = {
    context: { tenant_id: "tenant-zhibi" },
    data: {
      content_intent: { tenant_id: "tenant-zhibi", fingerprint: "a".repeat(64), subject: "tampered" },
      approved_claim_bundle: { tenant_id: "tenant-zhibi", fingerprint: "b".repeat(64), claims: [] },
    },
  }
  assert.deepEqual(validateZhibiInputSemantics("zhibi/draft-outreach-message", input), [
    "content intent fingerprint mismatch",
    "claim bundle fingerprint mismatch",
  ])
})

test("validates public revision predecessor, feedback and review-history scope and fingerprints", () => {
  const input = {
    context: { tenant_id: "tenant-zhibi" },
    data: {
      predecessor: { tenant_id: "tenant-other", artifact_id: "content:forged", native_fingerprint: "a".repeat(64), content_fingerprint: "b".repeat(64), subject: "Original" },
      feedback: { tenant_id: "tenant-other", predecessor_artifact_id: "content:other", predecessor_native_fingerprint: "c".repeat(64), predecessor_subject_fingerprint: "d".repeat(64), reasons: [], evidence_ids: [], fingerprint: "e".repeat(64) },
      review_history: { tenant_id: "tenant-other", predecessor_artifact_id: "content:other", reviews: [{ review_id: "r1", content_native_fingerprint: "f".repeat(64), evidence_ids: [] }], fingerprint: "0".repeat(64) },
    },
  }
  const issues = validateZhibiInputSemantics("zhibi/revise-content", input)
  assert.ok(issues.includes("revision predecessor scope mismatch"))
  assert.ok(issues.includes("revision predecessor fingerprint mismatch"))
  assert.ok(issues.includes("revision feedback binding mismatch"))
  assert.ok(issues.includes("revision feedback fingerprint mismatch"))
  assert.ok(issues.includes("revision review history mismatch"))
  assert.ok(issues.includes("revision review history fingerprint mismatch"))
})

test("validates public inbox conversation, trigger and trusted reply intent lineage", async () => {
  const input = {
    context: { tenant_id: "tenant-zhibi" },
    data: {
      conversation: { tenant_id: "tenant-other" },
      trigger: { tenant_id: "tenant-other" },
      trusted_reply_intent: { tenant_id: "tenant-other", evidence_ids: ["ev-intent"], fingerprint: "a".repeat(64) },
    },
  }
  const issues = validateZhibiInputSemantics("zhibi/draft-inbox-reply", input)
  assert.ok(issues.includes("inbox binding scope mismatch"))
  assert.ok(issues.includes("trusted reply intent fingerprint mismatch"))
  const schema = JSON.parse(await readFile(path.join(packageRoot, "contracts/zhibi-content.schema.json"), "utf8"))
  assert.deepEqual(schema.$defs.trusted_reply_intent.dependentRequired, { human_artifact_id: ["human_artifact_fingerprint"], human_artifact_fingerprint: ["human_artifact_id"] })
})

test("canonicalizes public Zhibi set ordering with UTF-16 code-unit semantics", () => {
  const bindingEvidence = {
    audience_evidence_ids: ["b", "a"], channel_evidence_ids: ["b", "a"], schedule_evidence_ids: ["b", "a"],
    template_evidence_ids: ["b", "a"], attachment_evidence_ids: ["b", "a"], predecessor_evidence_ids: [],
  }
  const canonicalBody = { tenant_id: "tenant-zhibi", authorization_evidence_ids: ["a", "b"], binding_evidence: bindingEvidence }
  const canonicalBinding = {
    attachmentEvidenceIds: ["a", "b"], audienceEvidenceIds: ["a", "b"], channelEvidenceIds: ["a", "b"],
    predecessorEvidenceIds: [], scheduleEvidenceIds: ["a", "b"], templateEvidenceIds: ["a", "b"],
  }
  const fingerprint = createHash("sha256").update(JSON.stringify({ authorizationEvidenceIds: ["a", "b"], bindingEvidence: canonicalBinding, tenantId: "tenant-zhibi" })).digest("hex")
  const evidence = (id) => ({ id, tenant_id: "tenant-zhibi", reference_kind: "knowledge_evidence", source_type: "tenant_document", source_id: `source:${id}`, claim: id, captured_at: "2026-08-13T00:00:00Z", confidence: 1 })
  const input = { context: { tenant_id: "tenant-zhibi" }, evidence_refs: [evidence("b"), evidence("a")], data: { content_intent: { ...canonicalBody, authorization_evidence_ids: ["b", "a"], fingerprint } } }
  assert.deepEqual(validateZhibiInputSemantics("zhibi/draft-outreach-message", input), [])
})

test("rejects duplicate logical IDs in public Zhibi set-like inputs instead of hashing a deduplicated view", () => {
  const input = {
    context: { tenant_id: "tenant-zhibi" },
    data: {
      content_intent: { tenant_id: "tenant-zhibi", fingerprint: "a".repeat(64), authorization_evidence_ids: ["ev-1", "ev-1"] },
      approved_claim_bundle: { tenant_id: "tenant-zhibi", fingerprint: "b".repeat(64), claims: [{ id: "claim-1" }, { id: "claim-1", text: "different" }] },
    },
  }
  const issues = validateZhibiInputSemantics("zhibi/draft-outreach-message", input)
  assert.ok(issues.includes("duplicate content intent IDs"))
  assert.ok(issues.includes("duplicate claim bundle IDs"))
})

test("requires exact full same-tenant Foundation evidence closure on public Zhibi inputs", () => {
  const input = {
    context: { tenant_id: "tenant-zhibi" },
    evidence_refs: [],
    data: { content_intent: { tenant_id: "tenant-zhibi", fingerprint: "a".repeat(64), authorization_evidence_ids: ["ev-required"] } },
  }
  assert.ok(validateZhibiInputSemantics("zhibi/draft-outreach-message", input).includes("input evidence closure mismatch"))
})

test("recomputes completed Zhibi content and native fingerprints", async () => {
  await withContractCopy(async (root) => {
    const fixture = "agents/zhibi/skills/draft-outreach-message/fixtures/success.json"
    await replace(root, fixture, '"body": "A versioned introduction."', '"body": "Tampered after hashing."')
    await assert.rejects(validateAgentContracts({ root }), /FIXTURE_SEMANTIC_INVALID.*draft-outreach-message.*fingerprint/)
  })
})

test("rejects duplicate logical IDs in completed public Zhibi artifacts", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/draft-outreach-message/fixtures/success.json"), "utf8"))
  fixture.data.source_lineage.push({ ...fixture.data.source_lineage[0], version: "qualification/other" })
  fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
  fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`
  assert.ok(validateZhibiOutputSemantics("zhibi/draft-outreach-message", fixture).includes("duplicate artifact IDs"))
})

test("binds revision structural diff fingerprints to predecessor and replacement", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
  const input = await pairedZhibiInput("revise-content")
  fixture.data.structural_diff.new_content_fingerprint = "a".repeat(64)
  fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
  fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`
  assert.ok(validateZhibiOutputSemantics("zhibi/revise-content", fixture, input).some((issue) => issue.includes("structural diff")))
})

test("derives public invalidated review IDs exactly and requires revision identity bindings", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
  const input = await pairedZhibiInput("revise-content")
  fixture.data.structural_diff.invalidated_review_ids = ["forged-review"]
  fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
  fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`
  const issues = validateZhibiOutputSemantics("zhibi/revise-content", fixture, input)
  assert.ok(issues.includes("invalidated review IDs mismatch"))

  const schema = JSON.parse(await readFile(path.join(packageRoot, "contracts/zhibi-content.schema.json"), "utf8"))
  assert.ok(schema.$defs.content_artifact.required.includes("revision_binding"))
})

test("requires public revision diffs to bind intent, feedback, and review-history identities", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
  const input = await pairedZhibiInput("revise-content")
  fixture.data.structural_diff.changed_fields = ["body"]
  fixture.data.structural_diff.changed_binding_hashes = []
  fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
  fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`
  assert.ok(validateZhibiOutputSemantics("zhibi/revise-content", fixture, input).includes("revision identity diff mismatch"))
})

test("recomputes and predecessor-binds the full public revision feedback identity", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
  const input = await pairedZhibiInput("revise-content")
  fixture.data.revision_binding.feedback.tenant_id = "tenant-other"
  fixture.data.revision_binding.feedback.feedback_id = "tampered-feedback"
  fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
  fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`
  const issues = validateZhibiOutputSemantics("zhibi/revise-content", fixture, input)
  assert.ok(issues.includes("revision feedback binding mismatch"))
  assert.ok(issues.includes("revision feedback fingerprint mismatch"))
})

test("rejects completed public revisions with non-actionable or prohibited feedback after coordinated rehash", async () => {
  for (const mutation of [
    (feedback) => { feedback.authenticated = false },
    (feedback) => { feedback.conflicts = true },
    (feedback) => { feedback.reasons = ["HiDdEn_TrAcKiNg"] },
    (feedback) => { feedback.reasons = ["prohibited-content"] },
  ]) {
    const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
    const input = await pairedZhibiInput("revise-content")
    mutation(fixture.data.revision_binding.feedback)
    const { fingerprint: _fingerprint, ...body } = fixture.data.revision_binding.feedback
    fixture.data.revision_binding.feedback.fingerprint = createHash("sha256").update(JSON.stringify(body, Object.keys(body).sort())).digest("hex")
    fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
    fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`
    assert.ok(validateZhibiOutputSemantics("zhibi/revise-content", fixture, input).includes("completed revision feedback prohibited"))
  }
})

test("independently derives the full public structural diff and review-history fingerprint", async () => {
  const input = await pairedZhibiInput("revise-content")
  const madeUp = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
  madeUp.data.structural_diff.changed_fields.push("made_up_field")
  madeUp.data.native_fingerprint = computeZhibiPublicNativeFingerprint(madeUp.data)
  madeUp.data.artifact_id = `content:${madeUp.data.native_fingerprint}`
  assert.ok(validateZhibiOutputSemantics("zhibi/revise-content", madeUp, input).includes("structural diff derivation mismatch"))

  const forgedHistory = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
  forgedHistory.data.revision_binding.review_history_fingerprint = "9".repeat(64)
  const historyChange = forgedHistory.data.structural_diff.changed_binding_hashes.find((item) => item.field === "review_history_fingerprint")
  historyChange.new_hash = "9".repeat(64)
  forgedHistory.data.native_fingerprint = computeZhibiPublicNativeFingerprint(forgedHistory.data)
  forgedHistory.data.artifact_id = `content:${forgedHistory.data.native_fingerprint}`
  assert.ok(validateZhibiOutputSemantics("zhibi/revise-content", forgedHistory, input).includes("revision review history fingerprint mismatch"))

  const forgedSnapshot = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
  forgedSnapshot.data.revision_receipt.predecessor_snapshot.body = "Coordinated forged predecessor."
  forgedSnapshot.data.native_fingerprint = computeZhibiPublicNativeFingerprint(forgedSnapshot.data)
  forgedSnapshot.data.artifact_id = `content:${forgedSnapshot.data.native_fingerprint}`
  assert.ok(validateZhibiOutputSemantics("zhibi/revise-content", forgedSnapshot, input).includes("structural diff derivation mismatch"))
})

test("rejects a coordinated predecessor snapshot, diff, and current identity resign against the canonical predecessor artifact", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
  const input = await pairedZhibiInput("revise-content")
  const trustedPredecessorEnvelope = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/draft-outreach-message/fixtures/success.json"), "utf8"))
  const receipt = fixture.data.revision_receipt
  receipt.predecessor_artifact ??= trustedPredecessorEnvelope.data

  receipt.predecessor_snapshot.body = fixture.data.body
  fixture.data.predecessor_ref.snapshot_fingerprint = publicSemanticHash(receipt.predecessor_snapshot)
  fixture.data.structural_diff.changed_fields = fixture.data.structural_diff.changed_fields.filter((field) => field !== "body")
  fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
  fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`

  const issues = validateZhibiOutputSemantics("zhibi/revise-content", fixture, input)
  assert.ok(issues.includes("revision predecessor receipt mismatch"))
})

test("requires the original normalized input for every completed revision", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
  assert.ok(validateZhibiOutputSemantics("zhibi/revise-content", fixture).includes("completed revision normalized input required"))
})

test("rejects a fully resigned output-side predecessor against the unchanged original input", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
  const originalPredecessor = structuredClone(fixture.data.revision_receipt.predecessor_artifact)
  const normalizedInput = { data: {
    predecessor: originalPredecessor,
    feedback: structuredClone(fixture.data.revision_binding.feedback),
    review_history: structuredClone(fixture.data.revision_receipt.review_history),
  } }
  const forgedPredecessor = structuredClone(originalPredecessor)
  forgedPredecessor.subject = "Forged predecessor subject"
  forgedPredecessor.content_fingerprint = publicSemanticHash({
    channel: forgedPredecessor.channel,
    language: forgedPredecessor.language,
    subject: forgedPredecessor.subject,
    body: forgedPredecessor.body,
    render_blocks: forgedPredecessor.render_blocks,
    used_claims: forgedPredecessor.used_claims,
  })
  forgedPredecessor.native_fingerprint = computeZhibiPublicNativeFingerprint(forgedPredecessor)
  forgedPredecessor.artifact_id = `content:${forgedPredecessor.native_fingerprint}`

  const receipt = fixture.data.revision_receipt
  receipt.predecessor_artifact = forgedPredecessor
  receipt.predecessor_snapshot = publicRevisionSnapshot(forgedPredecessor)
  const ref = fixture.data.predecessor_ref
  ref.artifact_id = forgedPredecessor.artifact_id
  ref.native_fingerprint = forgedPredecessor.native_fingerprint
  ref.content_fingerprint = forgedPredecessor.content_fingerprint
  ref.subject_fingerprint = publicSemanticHash(forgedPredecessor.subject)
  ref.snapshot_fingerprint = publicSemanticHash(receipt.predecessor_snapshot)

  const feedback = fixture.data.revision_binding.feedback
  feedback.predecessor_artifact_id = forgedPredecessor.artifact_id
  feedback.predecessor_native_fingerprint = forgedPredecessor.native_fingerprint
  feedback.predecessor_subject_fingerprint = ref.subject_fingerprint
  const { fingerprint: _feedbackFingerprint, ...feedbackBody } = feedback
  feedback.fingerprint = publicSemanticHash(feedbackBody)

  const history = receipt.review_history
  history.predecessor_artifact_id = forgedPredecessor.artifact_id
  history.reviews = history.reviews.map((review) => ({ ...review, content_native_fingerprint: forgedPredecessor.native_fingerprint }))
  const { fingerprint: _historyFingerprint, ...historyBody } = history
  history.fingerprint = publicSemanticHash(historyBody)
  fixture.data.revision_binding.review_history_fingerprint = history.fingerprint

  fixture.data.structural_diff.old_content_fingerprint = forgedPredecessor.content_fingerprint
  fixture.data.structural_diff.changed_binding_hashes.find(({ field }) => field === "feedback_fingerprint").new_hash = feedback.fingerprint
  fixture.data.structural_diff.changed_binding_hashes.find(({ field }) => field === "review_history_fingerprint").new_hash = history.fingerprint
  fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
  fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`

  const issues = validateZhibiOutputSemantics("zhibi/revise-content", fixture, normalizedInput)
  assert.ok(issues.includes("revision predecessor input mismatch"), issues.join("; "))
})

test("requires revision binding to expose review-history evidence and revision intent predecessor evidence", async () => {
  const schema = JSON.parse(await readFile(path.join(packageRoot, "contracts/zhibi-content.schema.json"), "utf8"))
  assert.ok(schema.$defs.revision_binding.required.includes("review_history_evidence_ids"))
  assert.ok(schema.$defs.revision_receipt.required.includes("predecessor_artifact"))
  assert.ok(schema.$defs.content_intent.allOf?.length)
})

test("keeps public content versions as unbounded positive decimal strings", async () => {
  const schema = JSON.parse(await readFile(path.join(packageRoot, "contracts/zhibi-content.schema.json"), "utf8"))
  const version = schema.$defs.content_artifact.properties.content_version
  assert.equal(version.pattern, "^content/[1-9][0-9]*$")
  assert.equal(version.maxLength, undefined)

  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/fixtures/success.json"), "utf8"))
  const input = await pairedZhibiInput("revise-content")
  fixture.data.content_version = "content/3"
  fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
  fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`
  assert.ok(validateZhibiOutputSemantics("zhibi/revise-content", fixture, input).includes("revision content version mismatch"))

  const huge = "9".repeat(400)
  fixture.data.predecessor_ref.content_version = `content/${huge}`
  fixture.data.content_version = `content/${BigInt(huge) + 1n}`
  fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
  fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`
  assert.ok(!validateZhibiOutputSemantics("zhibi/revise-content", fixture, input).includes("revision content version mismatch"))
})

test("publishes old and new hashes for revision binding changes and binds feedback to predecessor subject", async () => {
  const contentSchema = JSON.parse(await readFile(path.join(packageRoot, "contracts/zhibi-content.schema.json"), "utf8"))
  const bindingChange = contentSchema.$defs.structural_diff.properties.changed_binding_hashes
  assert.equal(bindingChange.type, "array")
  assert.deepEqual(bindingChange.items.required, ["field", "old_hash", "new_hash"])

  const revisionInput = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/revise-content/input.schema.json"), "utf8"))
  const feedback = revisionInput.allOf[1].properties.data.properties.feedback
  assert.ok(feedback.required.includes("predecessor_subject_fingerprint"))
  assert.ok(feedback.properties.predecessor_subject_fingerprint)
  assert.equal(feedback.properties.reasons.items.maxLength, 128)
  assert.ok(contentSchema.$defs.content_artifact.required.includes("claim_bundle_ref"))
  assert.ok(contentSchema.$defs.content_artifact.properties.claim_bundle_ref)
  assert.ok(contentSchema.$defs.content_artifact.required.includes("intent_ref"))
  assert.ok(contentSchema.$defs.content_artifact.properties.intent_ref)
  assert.ok(contentSchema.$defs.content_artifact.required.includes("authorization_evidence_ids"))
  assert.ok(contentSchema.$defs.content_artifact.properties.authorization_evidence_ids)
})

test("recomputes the public audience binding hash", async () => {
  const fixture = JSON.parse(await readFile(path.join(packageRoot, "agents/zhibi/skills/draft-outreach-message/fixtures/success.json"), "utf8"))
  fixture.data.audience.audience_hash = "a".repeat(64)
  fixture.data.native_fingerprint = computeZhibiPublicNativeFingerprint(fixture.data)
  fixture.data.artifact_id = `content:${fixture.data.native_fingerprint}`
  assert.ok(validateZhibiOutputSemantics("zhibi/draft-outreach-message", fixture).some((issue) => issue.includes("audience")))
})
