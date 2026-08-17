import assert from "node:assert/strict"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"

import { validateAgentContracts } from "../scripts/validate-agent-contracts.mjs"
import { validateLieyingDiscoverEnrichInputSemantics, validateLieyingDiscoverEnrichOutputSemantics, validateLieyingVerifyInputSemantics, validateLieyingVerifyOutputSemantics } from "../scripts/validate-agent-contracts.mjs"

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

async function lieyingOutputValidator() {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  const contractsRoot = path.join(packageRoot, "contracts")
  for (const file of ["skill-result.schema.json", "evidence.schema.json", "tool-error.schema.json"]) {
    const schema = JSON.parse(await readFile(path.join(contractsRoot, file), "utf8"))
    ajv.addSchema(schema)
  }
  return ajv.compile(JSON.parse(await readFile(
    path.join(packageRoot, "agents", "lieying", "skills", "verify-company-identity", "output.schema.json"),
    "utf8",
  )))
}

test("validates the complete eight-agent, twenty-four-skill library", async () => {
  const result = await validateAgentContracts({ root: packageRoot })

  assert.deepEqual(result, { agentCount: 8, skillCount: 24, fixtureCount: 52, sharedSchemaCount: 12 })
})

test("requires a schema-valid paired normalized input for every Design and Monitor output fixture", async () => {
  await withContractCopy(async (root) => {
    await rm(path.join(root, "agents/guanlan/skills/design-buyer-search/fixtures/inputs/needs-review.json"), { force: true })
    await assert.rejects(
      validateAgentContracts({ root }),
      /INVALID_GUANLAN_INPUT_FIXTURE_SET.*guanlan\/design-buyer-search/,
    )
  })
})

test("schema-validates paired Design and Monitor input fixtures before output semantics", async () => {
  await withContractCopy(async (root) => {
    await replace(
      root,
      "agents/guanlan/skills/monitor-market-signals/fixtures/inputs/success.json",
      '"tenant_id": "tenant-acme"',
      '"tenant_id": 7',
    )
    await assert.rejects(
      validateAgentContracts({ root }),
      /GUANLAN_INPUT_FIXTURE_SCHEMA_INVALID.*guanlan\/monitor-market-signals\/success\.json.*tenant_id/,
    )
  })
})

test("binds Design needs-review and Monitor completed output evidence tenants to their paired inputs", async () => {
  for (const fixture of [
    "agents/guanlan/skills/design-buyer-search/fixtures/needs-review.json",
    "agents/guanlan/skills/monitor-market-signals/fixtures/success.json",
  ]) {
    await withContractCopy(async (root) => {
      await replace(root, fixture, '"tenant_id": "tenant-acme"', '"tenant_id": "tenant-other"')
      await assert.rejects(
        validateAgentContracts({ root }),
        /FIXTURE_SEMANTIC_INVALID.*cross-tenant output evidence/,
      )
    })
  }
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

test("enforces Lieying four-state output evidence and handoff semantics", async () => {
  const fixtureRoot = path.join(packageRoot, "agents", "lieying", "skills", "verify-company-identity", "fixtures")
  const success = JSON.parse(await readFile(path.join(fixtureRoot, "success.json"), "utf8"))
  const stop = JSON.parse(await readFile(path.join(fixtureRoot, "stop.json"), "utf8"))
  assert.deepEqual(validateLieyingVerifyOutputSemantics(success.skill_id, success), [])
  assert.deepEqual(validateLieyingVerifyOutputSemantics(stop.skill_id, stop), [])

  const stopWithEvidence = structuredClone(stop)
  stopWithEvidence.evidence_refs = [{ id: "ev-stop" }]
  assert.match(validateLieyingVerifyOutputSemantics(stopWithEvidence.skill_id, stopWithEvidence).join(";"), /cannot project evidence/)

  const successWithoutArtifactEvidence = structuredClone(success)
  successWithoutArtifactEvidence.data.artifact.evidenceIds = []
  assert.match(validateLieyingVerifyOutputSemantics(successWithoutArtifactEvidence.skill_id, successWithoutArtifactEvidence).join(";"), /closure mismatch/)

  const successWithUnresolvedComponentEvidence = structuredClone(success)
  successWithUnresolvedComponentEvidence.data.evaluation.components[0].evidenceRefs = ["ev-not-in-envelope"]
  assert.match(validateLieyingVerifyOutputSemantics(
    successWithUnresolvedComponentEvidence.skill_id,
    successWithUnresolvedComponentEvidence,
  ).join(";"), /unresolved component evidence id/)

  const successWithUnresolvedArtifactEvidence = structuredClone(success)
  successWithUnresolvedArtifactEvidence.data.artifact.evaluation.components[0].evidenceRefs = ["ev-not-in-envelope"]
  assert.match(validateLieyingVerifyOutputSemantics(
    successWithUnresolvedArtifactEvidence.skill_id,
    successWithUnresolvedArtifactEvidence,
  ).join(";"), /unresolved artifact evaluation evidence id/)

  const successWithDuplicateEnvelopeEvidence = structuredClone(success)
  successWithDuplicateEnvelopeEvidence.evidence_refs.push(structuredClone(success.evidence_refs[0]))
  assert.match(validateLieyingVerifyOutputSemantics(
    successWithDuplicateEnvelopeEvidence.skill_id,
    successWithDuplicateEnvelopeEvidence,
  ).join(";"), /duplicate envelope evidence id/)

  const successWithNestedEvaluationDrift = structuredClone(success)
  successWithNestedEvaluationDrift.data.artifact.evaluation.identityStrength -= 1
  assert.match(validateLieyingVerifyOutputSemantics(
    successWithNestedEvaluationDrift.skill_id,
    successWithNestedEvaluationDrift,
  ).join(";"), /artifact evaluation must match top-level evaluation/)

  const successWithTopLevelScoreDrift = structuredClone(success)
  successWithTopLevelScoreDrift.data.identityStrength -= 1
  assert.match(validateLieyingVerifyOutputSemantics(
    successWithTopLevelScoreDrift.skill_id,
    successWithTopLevelScoreDrift,
  ).join(";"), /top-level evaluation score mismatch/)

  const successWithEntityRebinding = structuredClone(success)
  successWithEntityRebinding.data.artifact.entityId = "company-rebound"
  assert.match(validateLieyingVerifyOutputSemantics(
    successWithEntityRebinding.skill_id,
    successWithEntityRebinding,
  ).join(";"), /verified artifact entity mismatch/)

  const successWithTenantRebinding = structuredClone(success)
  successWithTenantRebinding.data.artifact.tenantId = "33333333-3333-4333-8333-333333333333"
  assert.match(validateLieyingVerifyOutputSemantics(
    successWithTenantRebinding.skill_id,
    successWithTenantRebinding,
  ).join(";"), /tenant identity mismatch/)

  const successWithModelRebinding = structuredClone(success)
  successWithModelRebinding.data.artifact.scoringModelFingerprint = "b".repeat(64)
  assert.match(validateLieyingVerifyOutputSemantics(
    successWithModelRebinding.skill_id,
    successWithModelRebinding,
  ).join(";"), /model fingerprint mismatch/)

  const successWithContentRebinding = structuredClone(success)
  successWithContentRebinding.data.artifact.contentFingerprint = "a".repeat(64)
  assert.match(validateLieyingVerifyOutputSemantics(
    successWithContentRebinding.skill_id,
    successWithContentRebinding,
  ).join(";"), /fingerprints do not match canonical content/)

  const failed = {
    status: "failed",
    skill_id: "lieying/verify-company-identity",
    data: { reasonCode: "LIEYING_CONTENT_FINGERPRINT_MISMATCH", summary: "safe" },
    evidence_refs: [],
    telemetry: success.telemetry,
    next_handoffs: [],
    error: { code: "LIEYING_CONTENT_FINGERPRINT_MISMATCH", message: "safe", retryable: false },
  }
  assert.deepEqual(validateLieyingVerifyOutputSemantics(failed.skill_id, failed), [])
})

test("enforces Lieying P2 diagnostic and terminal evidence/handoff semantics", async () => {
  const success = JSON.parse(await readFile(path.join(packageRoot, "agents", "lieying", "skills", "discover-buyers", "fixtures", "success.json"), "utf8"))
  assert.deepEqual(validateLieyingDiscoverEnrichOutputSemantics(success.skill_id, success), [])
  const noEvidence = structuredClone(success)
  noEvidence.data.artifact.evidence_ids = []
  assert.match(validateLieyingDiscoverEnrichOutputSemantics(success.skill_id, noEvidence).join(";"), /must project evidence/)
  const terminal = JSON.parse(await readFile(path.join(packageRoot, "agents", "lieying", "skills", "enrich-buyer-contacts", "fixtures", "stop.json"), "utf8"))
  assert.deepEqual(validateLieyingDiscoverEnrichOutputSemantics(terminal.skill_id, terminal), [])
  const terminalWithHandoff = structuredClone(terminal)
  terminalWithHandoff.next_handoffs = ["zhiyin/score-buyer-opportunity"]
  assert.match(validateLieyingDiscoverEnrichOutputSemantics(terminal.skill_id, terminalWithHandoff).join(";"), /cannot hand off/)
  assert.deepEqual(validateLieyingDiscoverEnrichInputSemantics("lieying/discover-buyers", {
    data: { strategy_artifact: { tenant_id: "tenant-1" }, response_fixture_ids: ["response-1"] },
    evidence_refs: [{ id: "ev-1", tenant_id: "tenant-1" }],
  }), [])
})

test("validates Lieying success and stop fixtures with the strict output schema", async () => {
  const validate = await lieyingOutputValidator()
  const fixtureRoot = path.join(packageRoot, "agents", "lieying", "skills", "verify-company-identity", "fixtures")
  const success = JSON.parse(await readFile(path.join(fixtureRoot, "success.json"), "utf8"))
  const stop = JSON.parse(await readFile(path.join(fixtureRoot, "stop.json"), "utf8"))
  assert.equal(validate(success), true, JSON.stringify(validate.errors))
  assert.equal(validate(stop), true, JSON.stringify(validate.errors))

  const review = structuredClone(success)
  review.status = "needs_review"
  review.data.reviewArtifact = review.data.artifact
  review.data.reviewArtifact.artifactType = "company_identity_review"
  review.data.reviewArtifact.schemaVersion = "company-identity-review/v1"
  review.data.reviewArtifact.entityId = review.data.candidateId
  delete review.data.reviewArtifact.resolvedCompanyId
  review.data.reviewArtifact.verificationState = "REVIEW_REQUIRED"
  review.data.reviewArtifact.reviewReasons = ["identityStrength_below_75"]
  delete review.data.artifact
  delete review.data.resolvedCompanyId
  review.data.verificationState = "REVIEW_REQUIRED"
  review.data.reviewReasons = ["identityStrength_below_75"]
  review.next_handoffs = []
  assert.equal(validate(review), true, JSON.stringify(validate.errors))

  const failed = {
    status: "failed",
    skill_id: "lieying/verify-company-identity",
    data: { reasonCode: "LIEYING_CONTENT_FINGERPRINT_MISMATCH", summary: "Lieying verification fixture was rejected safely." },
    evidence_refs: [],
    telemetry: success.telemetry,
    next_handoffs: [],
    error: { code: "LIEYING_CONTENT_FINGERPRINT_MISMATCH", message: "candidate content fingerprint mismatch", retryable: false },
  }
  assert.equal(validate(failed), true, JSON.stringify(validate.errors))

  const extraArtifactField = structuredClone(success)
  extraArtifactField.data.artifact.unexpected = true
  assert.equal(validate(extraArtifactField), false)

  const duplicateComponentKey = structuredClone(success)
  duplicateComponentKey.data.evaluation.components[1].key = duplicateComponentKey.data.evaluation.components[0].key
  assert.equal(validate(duplicateComponentKey), false)

  const duplicateArtifactEvidence = structuredClone(success)
  duplicateArtifactEvidence.data.artifact.evidenceIds = [
    duplicateArtifactEvidence.data.artifact.evidenceIds[0],
    duplicateArtifactEvidence.data.artifact.evidenceIds[0],
  ]
  assert.equal(validate(duplicateArtifactEvidence), false)

  const emptyArtifactEvidence = structuredClone(success)
  emptyArtifactEvidence.data.artifact.evidenceIds = []
  assert.equal(validate(emptyArtifactEvidence), false)

  const missingArtifactIdentity = structuredClone(success)
  delete missingArtifactIdentity.data.artifact.contentFingerprint
  assert.equal(validate(missingArtifactIdentity), false)

  const stoppedWithEvidence = structuredClone(stop)
  stoppedWithEvidence.evidence_refs = [{ id: "ev-stop", source_type: "human", source_id: "fixture", claim: "safe", captured_at: "2026-08-07T03:00:00Z", confidence: 0.1 }]
  assert.equal(validate(stoppedWithEvidence), false)
})

test("enforces sorted unique Lieying Candidate raw evidence IDs at the Agent input boundary", () => {
  const input = {
    data: { candidate_artifact: { raw_evidence_ids: ["raw-a", "raw-b"] } },
    evidence_refs: [{ id: "raw-a" }, { id: "raw-b" }],
  }
  assert.deepEqual(validateLieyingVerifyInputSemantics("lieying/verify-company-identity", input), [])
  assert.match(validateLieyingVerifyInputSemantics("lieying/verify-company-identity", {
    data: { candidate_artifact: { raw_evidence_ids: ["raw-b", "raw-a"] } },
  }).join(";"), /sorted/)
  assert.match(validateLieyingVerifyInputSemantics("lieying/verify-company-identity", {
    data: { candidate_artifact: { raw_evidence_ids: ["raw-a", "raw-a"] } },
  }).join(";"), /unique/)
  assert.match(validateLieyingVerifyInputSemantics("lieying/verify-company-identity", {
    data: { candidate_artifact: { tenant_id: "tenant-1", raw_evidence_ids: ["raw-a", "raw-b"] } },
    evidence_refs: [{ id: "raw-a", tenant_id: "tenant-1" }],
  }).join(";"), /exactly close/)
  assert.match(validateLieyingVerifyInputSemantics("lieying/verify-company-identity", {
    data: { candidate_artifact: { tenant_id: "tenant-1", raw_evidence_ids: ["raw-a"] } },
    evidence_refs: [{ id: "raw-a", tenant_id: "tenant-2" }],
  }).join(";"), /tenant lineage/)
  assert.match(validateLieyingVerifyInputSemantics("lieying/verify-company-identity", {
    data: { candidate_artifact: { raw_evidence_ids: ["raw-a"] } },
    evidence_refs: [],
  }).join(";"), /exactly close/)
})
