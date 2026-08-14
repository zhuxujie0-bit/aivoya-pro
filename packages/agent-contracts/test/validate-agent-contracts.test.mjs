import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"
import { canonicalizeQualificationV21Input } from "@aivoya/contracts"

import { validateAgentContracts } from "../scripts/validate-agent-contracts.mjs"
import {
  validateLieyingVerifyInputSemantics,
  validateLieyingVerifyOutputSemantics,
  validateZhiyinQualifyInputSemantics,
  validateZhiyinQualifyOutputSemantics,
  validateZhiyinScoreInputSemantics,
  validateZhiyinScoreOutputSemantics,
  validateZhiyinValueInputSemantics,
  validateZhiyinValueOutputSemantics,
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

function stableCanonicalValue(value) {
  if (Array.isArray(value)) return value.map(stableCanonicalValue)
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableCanonicalValue(value[key])]))
  return value
}

function fingerprint(value) {
  return createHash("sha256").update(JSON.stringify(stableCanonicalValue(value)), "utf8").digest("hex")
}

function authoritativeInputFingerprint(value) {
  return fingerprint(canonicalizeQualificationV21Input(value))
}

function resignArtifact(artifact, prefix) {
  const content = { ...artifact }
  for (const field of ["artifactId", "artifactType", "schemaVersion", "version", "fingerprint", "contentFingerprint", "tenantId", "entityId"]) delete content[field]
  const value = fingerprint(content)
  return { ...artifact, artifactId: `${prefix}:${value}`, fingerprint: value, contentFingerprint: value }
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

  assert.deepEqual(result, { agentCount: 8, skillCount: 24, fixtureCount: 48, sharedSchemaCount: 14 })
})

test("loads Zhiyin authority from built contracts without buyer source or transpiler runtime", async () => {
  const validatorSource = await readFile(
    path.join(packageRoot, "scripts", "validate-agent-contracts.mjs"),
    "utf8",
  )
  const packageJson = JSON.parse(await readFile(path.join(packageRoot, "package.json"), "utf8"))
  const sourceTranspilerDependency = ["t", "sx"].join("")

  assert.match(validatorSource, /@aivoya\/contracts/)
  assert.equal(validatorSource.includes("buyer-qualification"), false)
  assert.equal(validatorSource.includes(sourceTranspilerDependency), false)
  assert.equal(packageJson.dependencies[sourceTranspilerDependency], undefined)
  assert.equal(packageJson.dependencies["@aivoya/contracts"], "0.0.0")
  assert.match(packageJson.scripts.prevalidate, /@aivoya\/contracts/)
  assert.match(packageJson.scripts.pretest, /@aivoya\/contracts/)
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

test("requires the qualify-buyer success fixture to bind a sealed V2.1 qualification artifact", async () => {
  await withContractCopy(async (root) => {
    await replace(
      root,
      "agents/zhiyin/skills/qualify-buyer/fixtures/success.json",
      '"artifactType": "buyer_qualification"',
      '"artifactType": "buyer_opportunity_score"',
    )

    await assert.rejects(
      validateAgentContracts({ root }),
      /FIXTURE_SCHEMA_INVALID.*qualify-buyer.*artifactType/,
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

test("enforces Zhiyin public score and qualify semantic bindings", async () => {
  const scoreRoot = path.join(packageRoot, "agents", "zhiyin", "skills", "score-buyer-opportunity", "fixtures")
  const qualifyRoot = path.join(packageRoot, "agents", "zhiyin", "skills", "qualify-buyer", "fixtures")
  const score = JSON.parse(await readFile(path.join(scoreRoot, "success.json"), "utf8"))
  const qualify = JSON.parse(await readFile(path.join(qualifyRoot, "success.json"), "utf8"))
  const scoreStop = JSON.parse(await readFile(path.join(scoreRoot, "stop.json"), "utf8"))
  const qualifyStop = JSON.parse(await readFile(path.join(qualifyRoot, "stop.json"), "utf8"))

  assert.deepEqual(validateZhiyinScoreOutputSemantics(score.skill_id, score), [])
  assert.deepEqual(validateZhiyinQualifyOutputSemantics(qualify.skill_id, qualify), [])
  assert.deepEqual(validateZhiyinScoreOutputSemantics(scoreStop.skill_id, scoreStop), [])
  assert.deepEqual(validateZhiyinQualifyOutputSemantics(qualifyStop.skill_id, qualifyStop), [])

  const duplicateEnvelope = structuredClone(score)
  duplicateEnvelope.evidence_refs.push(structuredClone(score.evidence_refs[0]))
  assert.match(validateZhiyinScoreOutputSemantics(score.skill_id, duplicateEnvelope).join(";"), /duplicate score envelope evidence id/)

  const nativeFingerprintPoison = structuredClone(score)
  nativeFingerprintPoison.data.artifact.upstream.companyIdentityRef.fingerprint = "0".repeat(64)
  assert.match(validateZhiyinScoreOutputSemantics(score.skill_id, nativeFingerprintPoison).join(";"), /score artifact fingerprints|company identity upstream reference/)

  const coordinatedInputClaimResign = structuredClone(score)
  coordinatedInputClaimResign.data.artifact.canonicalInput.evidence[0].claim = "Coordinated claim drift."
  coordinatedInputClaimResign.evidence_refs[0].claim = "Coordinated claim drift."
  coordinatedInputClaimResign.data.artifact = resignArtifact(coordinatedInputClaimResign.data.artifact, "zhiyin-score")
  assert.match(
    validateZhiyinScoreOutputSemantics(score.skill_id, coordinatedInputClaimResign).join(";"),
    /authoritative input fingerprint/,
  )

  const rawEvidenceOrderPoison = structuredClone(score)
  const firstEvidence = rawEvidenceOrderPoison.data.artifact.canonicalInput.evidence[0]
  const secondEvidence = { ...firstEvidence, id: "ev-2", sourceId: "source-2", claim: "Second evidence." }
  rawEvidenceOrderPoison.data.artifact.canonicalInput.evidence = [secondEvidence, firstEvidence]
  rawEvidenceOrderPoison.evidence_refs = [
    { ...rawEvidenceOrderPoison.evidence_refs[0], id: "ev-2", source_id: "source-2", claim: "Second evidence." },
    rawEvidenceOrderPoison.evidence_refs[0],
  ]
  rawEvidenceOrderPoison.data.artifact.evidenceIds = ["ev-1", "ev-2"]
  const authorityFingerprint = authoritativeInputFingerprint(rawEvidenceOrderPoison.data.artifact.canonicalInput)
  const rawFingerprint = fingerprint(rawEvidenceOrderPoison.data.artifact.canonicalInput)
  assert.notEqual(rawFingerprint, authorityFingerprint)
  rawEvidenceOrderPoison.data.artifact.inputFingerprint = rawFingerprint
  rawEvidenceOrderPoison.data.artifact.evaluatorDecisionBinding.evaluatorInputFingerprint = rawFingerprint
  rawEvidenceOrderPoison.data.artifact = resignArtifact(rawEvidenceOrderPoison.data.artifact, "zhiyin-score")
  assert.match(
    validateZhiyinScoreOutputSemantics(score.skill_id, rawEvidenceOrderPoison).join(";"),
    /authoritative input fingerprint/,
  )

  const coordinatedQualificationClaimResign = structuredClone(qualify)
  coordinatedQualificationClaimResign.data.artifact.canonicalInput.evidence[0].claim = "Coordinated qualification claim drift."
  coordinatedQualificationClaimResign.data.artifact.scoreBindingReceipt.canonicalInput.evidence[0].claim = "Coordinated qualification claim drift."
  coordinatedQualificationClaimResign.evidence_refs[0].claim = "Coordinated qualification claim drift."
  coordinatedQualificationClaimResign.data.artifact = resignArtifact(
    coordinatedQualificationClaimResign.data.artifact,
    "zhiyin-qualification",
  )
  assert.match(
    validateZhiyinQualifyOutputSemantics(qualify.skill_id, coordinatedQualificationClaimResign).join(";"),
    /qualification authoritative input fingerprint/,
  )

  const sourceScoreCanonicalDrift = structuredClone(qualify)
  sourceScoreCanonicalDrift.data.artifact.scoreBindingReceipt.canonicalInput.companyId = "company-rebound"
  const receiptContent = { ...sourceScoreCanonicalDrift.data.artifact.scoreBindingReceipt }
  for (const field of ["receiptId", "schemaVersion", "fingerprint"]) delete receiptContent[field]
  const receiptFingerprint = fingerprint(receiptContent)
  sourceScoreCanonicalDrift.data.artifact.scoreBindingReceipt = {
    ...receiptContent,
    receiptId: `zhiyin-score-binding-receipt:${receiptFingerprint}`,
    schemaVersion: "zhiyin-score-binding-receipt/v1",
    fingerprint: receiptFingerprint,
  }
  assert.match(validateZhiyinQualifyOutputSemantics(
    qualify.skill_id,
    sourceScoreCanonicalDrift,
  ).join(";"), /source score identity|score binding receipt|canonical input|replay/)

  const evidenceKindDrift = structuredClone(score)
  evidenceKindDrift.evidence_refs[0].reference_kind = "knowledge_evidence"
  assert.match(validateZhiyinScoreOutputSemantics(
    score.skill_id,
    evidenceKindDrift,
  ).join(";"), /full AgentEvidenceRef bytes/)

  const scoreNamespaceReceipt = structuredClone(qualify)
  scoreNamespaceReceipt.data.artifact.scoreBindingReceipt.schemaVersion = "buyer-opportunity-score/v1"
  assert.match(validateZhiyinQualifyOutputSemantics(
    qualify.skill_id,
    scoreNamespaceReceipt,
  ).join(";"), /score binding receipt|canonical content/)

  const scoreEvidenceByteDrift = structuredClone(score)
  scoreEvidenceByteDrift.evidence_refs[0].claim = "tampered claim"
  assert.match(validateZhiyinScoreOutputSemantics(
    score.skill_id,
    scoreEvidenceByteDrift,
  ).join(";"), /full AgentEvidenceRef bytes/)

  const qualifyEvidenceByteDrift = structuredClone(qualify)
  qualifyEvidenceByteDrift.evidence_refs[0].captured_at = "2026-08-11T00:00:00.000Z"
  assert.match(validateZhiyinQualifyOutputSemantics(
    qualify.skill_id,
    qualifyEvidenceByteDrift,
  ).join(";"), /full AgentEvidenceRef bytes/)

  const scoreCriticalPresenceDrift = structuredClone(score)
  scoreCriticalPresenceDrift.data.artifact.canonicalInput.evidence[0].critical = false
  delete scoreCriticalPresenceDrift.evidence_refs[0].critical
  assert.match(validateZhiyinScoreOutputSemantics(
    score.skill_id,
    scoreCriticalPresenceDrift,
  ).join(";"), /full AgentEvidenceRef bytes/)

  const qualifyCriticalPresenceDrift = structuredClone(qualify)
  qualifyCriticalPresenceDrift.data.artifact.canonicalInput.evidence[0].critical = false
  delete qualifyCriticalPresenceDrift.evidence_refs[0].critical
  assert.match(validateZhiyinQualifyOutputSemantics(
    qualify.skill_id,
    qualifyCriticalPresenceDrift,
  ).join(";"), /full AgentEvidenceRef bytes/)

  const scoreStatusDrift = structuredClone(score)
  scoreStatusDrift.data.artifact.evaluatorDecisionBinding.status = "needs_review"
  assert.match(validateZhiyinScoreOutputSemantics(score.skill_id, scoreStatusDrift).join(";"), /status does not match evaluator decision binding/)

  const futureEvidence = structuredClone(score)
  futureEvidence.data.artifact.canonicalInput.evidence[0].capturedAt = "2026-08-14T00:00:00.001Z"
  assert.match(validateZhiyinScoreOutputSemantics(score.skill_id, futureEvidence).join(";"), /future capturedAt/)

  const completedNeedsReview = structuredClone(qualify)
  completedNeedsReview.data.artifact.result.decision = "NEEDS_ENRICHMENT"
  assert.match(validateZhiyinQualifyOutputSemantics(qualify.skill_id, completedNeedsReview).join(";"), /completed qualification cannot carry NEEDS_ENRICHMENT/)

  const reviewWithCompletedDecision = structuredClone(qualify)
  reviewWithCompletedDecision.status = "needs_review"
  reviewWithCompletedDecision.data.artifact.result.decision = "PRIORITY"
  assert.match(validateZhiyinQualifyOutputSemantics(qualify.skill_id, reviewWithCompletedDecision).join(";"), /needs_review qualification requires NEEDS_ENRICHMENT/)

  const failedWithArtifact = structuredClone(qualify)
  failedWithArtifact.status = "failed"
  failedWithArtifact.data = { artifact: qualify.data.artifact, summary: "unsafe" }
  failedWithArtifact.evidence_refs = []
  failedWithArtifact.next_handoffs = []
  failedWithArtifact.error = { code: "FAILED", message: "safe", retryable: false }
  assert.match(validateZhiyinQualifyOutputSemantics(qualify.skill_id, failedWithArtifact).join(";"), /terminal data cannot carry artifacts/)

  assert.ok(qualify.data.artifact.canonicalInput, "qualification output must carry canonical V2.1 input for authority binding")

  const validScoreInput = {
    context: {
      tenant_id: score.data.artifact.tenantId,
      as_of: score.data.artifact.evaluatedAt,
      product_profile_version: score.data.artifact.productQualificationProfileVersion,
      product_profile_fingerprint: score.data.artifact.productQualificationProfileFingerprint,
    },
    data: {
      profile_ref: score.data.artifact.upstream.profileRef,
      profile_artifact: {},
      company_identity_ref: score.data.artifact.upstream.companyIdentityRef,
      company_identity_artifact: {},
      qualification_input: score.data.artifact.canonicalInput,
    },
    evidence_refs: score.evidence_refs,
  }
  // The compact public fixture does not carry the full Xiwei/Lieying payloads;
  // input validators therefore report the intentionally absent content rather
  // than silently treating the output identity refs as authoritative.
  assert.match(validateZhiyinScoreInputSemantics(score.skill_id, validScoreInput).join(";"), /profile content fingerprint|native fingerprint/)
  const scoreInputCriticalPresenceDrift = structuredClone(validScoreInput)
  scoreInputCriticalPresenceDrift.data.qualification_input.evidence[0].critical = false
  delete scoreInputCriticalPresenceDrift.evidence_refs[0].critical
  assert.match(validateZhiyinScoreInputSemantics(
    score.skill_id,
    scoreInputCriticalPresenceDrift,
  ).join(";"), /full AgentEvidenceRef bytes/)
  const contextAsOfDrift = structuredClone(validScoreInput)
  contextAsOfDrift.context.as_of = "2026-08-15T00:00:00.000Z"
  assert.match(validateZhiyinScoreInputSemantics(score.skill_id, contextAsOfDrift).join(";"), /as-of|as_of/)

  const contextProfileDrift = structuredClone(validScoreInput)
  contextProfileDrift.context.product_profile_version = "profile/other"
  assert.match(validateZhiyinScoreInputSemantics(score.skill_id, contextProfileDrift).join(";"), /context profile|profile.*binding/)

  const futureUpstream = structuredClone(validScoreInput)
  futureUpstream.data.profile_artifact = { effectiveAt: "2026-08-15T00:00:00.000Z" }
  futureUpstream.data.company_identity_artifact = { evaluatedAt: "2026-08-15T00:00:00.000Z" }
  assert.match(validateZhiyinScoreInputSemantics(score.skill_id, futureUpstream).join(";"), /future.*effectiveAt|future.*evaluatedAt|newer.*as-of/)
  assert.deepEqual(validateZhiyinQualifyInputSemantics(qualify.skill_id, {
    context: { tenant_id: qualify.data.artifact.tenantId },
    data: { score_artifact: score.data.artifact },
    evidence_refs: qualify.evidence_refs,
  }), [])
})

test("enforces Zhiyin value-hypothesis artifact, approval, and terminal semantics", async () => {
  const root = path.join(packageRoot, "agents", "zhiyin", "skills", "form-value-hypothesis", "fixtures")
  const success = JSON.parse(await readFile(path.join(root, "success.json"), "utf8"))
  const stop = JSON.parse(await readFile(path.join(root, "stop.json"), "utf8"))

  assert.deepEqual(validateZhiyinValueOutputSemantics(success.skill_id, success), [])
  assert.deepEqual(validateZhiyinValueOutputSemantics(stop.skill_id, stop), [])

  const approvalDrift = structuredClone(success)
  approvalDrift.evidence_refs[1].reference_kind = "canonical_external"
  assert.match(validateZhiyinValueOutputSemantics(success.skill_id, approvalDrift).join(";"), /approval evidence/)

  const evidenceClosureDrift = structuredClone(success)
  evidenceClosureDrift.data.artifact.evidence_ids = ["ev-1"]
  assert.match(validateZhiyinValueOutputSemantics(success.skill_id, evidenceClosureDrift).join(";"), /artifact and envelope evidence closure/)

  const reviewArtifactOnCompleted = structuredClone(success)
  reviewArtifactOnCompleted.data.review_artifact = structuredClone(success.data.artifact)
  assert.match(validateZhiyinValueOutputSemantics(success.skill_id, reviewArtifactOnCompleted).join(";"), /review artifact/)

  const stoppedWithError = structuredClone(stop)
  stoppedWithError.error = { code: "UNSAFE", message: "should be rejected", retryable: false }
  assert.match(validateZhiyinValueOutputSemantics(stop.skill_id, stoppedWithError).join(";"), /value output data|handoff|evidence|error/)
})

test("enforces Zhiyin value-hypothesis input evidence and tenant closure", async () => {
  const inputFile = path.resolve(packageRoot, "../buyer-qualification/test/fixtures/zhiyin-portable/value-priority/input.json")
  const input = JSON.parse(await readFile(inputFile, "utf8"))
  assert.deepEqual(validateZhiyinValueInputSemantics("zhiyin/form-value-hypothesis", input), [])

  const tenantDrift = structuredClone(input)
  tenantDrift.data.opportunityValue.evidence[0].tenantId = "22222222-2222-4222-8222-222222222222"
  assert.match(validateZhiyinValueInputSemantics("zhiyin/form-value-hypothesis", tenantDrift).join(";"), /tenant/)

  const approvalDrift = structuredClone(input)
  approvalDrift.evidenceRefs[1].referenceKind = "canonical_external"
  assert.match(validateZhiyinValueInputSemantics("zhiyin/form-value-hypothesis", approvalDrift).join(";"), /approval evidence/)

  const missingValueEvidence = structuredClone(input)
  missingValueEvidence.data.opportunityValue.evidence = missingValueEvidence.data.opportunityValue.evidence.filter(({ id }) => id !== "ev-1")
  assert.match(validateZhiyinValueInputSemantics("zhiyin/form-value-hypothesis", missingValueEvidence).join(";"), /exactly close/)
})

test("keeps Zhiyin Skill documents delegated to the authoritative V2.1 evaluator", async () => {
  const files = [
    path.join(packageRoot, "agents", "zhiyin", "skills", "score-buyer-opportunity", "SKILL.md"),
    path.join(packageRoot, "agents", "zhiyin", "skills", "qualify-buyer", "SKILL.md"),
  ]
  const source = (await Promise.all(files.map((file) => readFile(file, "utf8")))).join("\n")
  assert.match(source, /qualification-v2\.1\/2\.1\.0/)
  assert.match(source, /evaluator/)
  for (const literal of [
    "35%", "25%", "20%", "12 points", "8 points", "5 points", "3 points", "2 points",
    "at least 70", "at least 75", "at least 60", "at least 80", "at least 65",
    "90 days", "180 days", "365 days",
  ]) {
    assert.equal(source.includes(literal), false, `copied scoring literal: ${literal}`)
  }
})
