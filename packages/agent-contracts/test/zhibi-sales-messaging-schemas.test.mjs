import assert from "node:assert/strict"
import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import test from "node:test"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"

import * as contractValidator from "../scripts/validate-agent-contracts.mjs"

const packageRoot = path.resolve(import.meta.dirname, "..")
const skillRoot = path.join(packageRoot, "agents/zhibi/skills/manufacturing-export-sales-messaging")

async function validators() {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  const contractsRoot = path.join(packageRoot, "contracts")
  for (const name of await readdir(contractsRoot)) {
    if (!name.endsWith(".schema.json")) continue
    const schema = JSON.parse(await readFile(path.join(contractsRoot, name), "utf8"))
    ajv.addSchema(schema)
  }
  return {
    input: ajv.compile(JSON.parse(await readFile(path.join(skillRoot, "input.schema.json"), "utf8"))),
    output: ajv.compile(JSON.parse(await readFile(path.join(skillRoot, "output.schema.json"), "utf8"))),
  }
}

test("accepts both declared upstream trigger interfaces", async () => {
  const { input } = await validators()
  for (const name of ["value-hypothesis-input.json", "interaction-event-input.json"]) {
    const fixture = JSON.parse(await readFile(path.join(skillRoot, "tests/fixtures", name), "utf8"))
    assert.equal(input(fixture), true, JSON.stringify(input.errors))
  }
})

test("rejects transport and send fields at the messaging boundary", async () => {
  const { input } = await validators()
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "tests/fixtures/value-hypothesis-input.json"), "utf8"))
  fixture.data.send_job_id = "not-owned-by-zhibi"
  assert.equal(input(fixture), false)
  assert.match(JSON.stringify(input.errors), /additionalProperties/)
})

test("requires an explicit upstream trigger binding", async () => {
  const { input } = await validators()
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "tests/fixtures/value-hypothesis-input.json"), "utf8"))
  delete fixture.data.trigger_ref
  assert.equal(input(fixture), false)
  assert.match(JSON.stringify(input.errors), /trigger_ref/)
})

test("requires measured quality in a completed message artifact", async () => {
  const { output } = await validators()
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "fixtures/success.json"), "utf8"))
  delete fixture.data.quality
  assert.equal(output(fixture), false)
  assert.match(JSON.stringify(output.errors), /quality/)
})

test("requires the output artifact to preserve its trigger binding", async () => {
  const { output } = await validators()
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "fixtures/success.json"), "utf8"))
  delete fixture.data.trigger_ref
  assert.equal(output(fixture), false)
  assert.match(JSON.stringify(output.errors), /trigger_ref/)
})

test("pins output identity, sole handoff, and negotiation trade shape", async () => {
  const { output } = await validators()
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "fixtures/success.json"), "utf8"))

  fixture.skill_id = "feishu/execute-channel-send"
  fixture.next_handoffs = ["feishu/execute-channel-send"]
  assert.equal(output(fixture), false)

  fixture.skill_id = "zhibi/manufacturing-export-sales-messaging"
  fixture.next_handoffs = ["shouheng/validate-claims"]
  fixture.data.strategy.negotiation_trade = { send_job_id: "forbidden", provider_payload: {} }
  assert.equal(output(fixture), false)

  fixture.data.strategy.negotiation_trade = null
  fixture.data.trigger_binding.send_job_id = "forbidden"
  assert.equal(output(fixture), false)

  fixture.status = "failed"
  fixture.data = { send_job_id: "forbidden" }
  fixture.next_handoffs = ["feishu/execute-channel-send"]
  fixture.error = { code: "GENERATION_FAILED", message: "Draft generation failed.", retryable: false }
  assert.equal(output(fixture), false)
})

test("pins the specialized input to Zhibi and tenant-owned evidence", async () => {
  const { input } = await validators()
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "tests/fixtures/value-hypothesis-input.json"), "utf8"))

  fixture.context.agent_id = "feishu"
  assert.equal(input(fixture), false)

  fixture.context.agent_id = "zhibi"
  delete fixture.evidence_refs[0].tenant_id
  assert.equal(input(fixture), false)
})

test("closes Zhibi sales-message evidence and CTA semantics", async () => {
  assert.equal(typeof contractValidator.validateZhibiSalesMessagingOutputSemantics, "function")
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "fixtures/success.json"), "utf8"))
  assert.deepEqual(contractValidator.validateZhibiSalesMessagingOutputSemantics(
    "zhibi/manufacturing-export-sales-messaging",
    fixture,
  ), [])

  fixture.data.message.cta = "A different ask"
  fixture.evidence_refs = fixture.evidence_refs.filter((ref) => ref.id !== "ev-zhibi-export-site")
  assert.deepEqual(contractValidator.validateZhibiSalesMessagingOutputSemantics(
    "zhibi/manufacturing-export-sales-messaging",
    fixture,
  ), [
    "message CTA must match strategy CTA",
    "content_fingerprint mismatch",
    "unresolved evidence_refs: ev-zhibi-export-site",
    "assertion missing evidence: buyer_fact",
    "invalid primary CTA binding",
  ])
})

test("closes Zhibi sales-message input evidence semantics", async () => {
  assert.equal(typeof contractValidator.validateZhibiSalesMessagingInputSemantics, "function")
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "tests/fixtures/value-hypothesis-input.json"), "utf8"))
  assert.deepEqual(contractValidator.validateZhibiSalesMessagingInputSemantics(
    "zhibi/manufacturing-export-sales-messaging",
    fixture,
  ), [])

  fixture.evidence_refs = fixture.evidence_refs.filter((ref) => ref.id !== "ev-site")
  assert.deepEqual(contractValidator.validateZhibiSalesMessagingInputSemantics(
    "zhibi/manufacturing-export-sales-messaging",
    fixture,
  ), ["unresolved input evidence_refs: ev-site"])
})

test("rejects cross-tenant evidence and inconsistent trigger lineage semantically", async () => {
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "tests/fixtures/value-hypothesis-input.json"), "utf8"))
  fixture.evidence_refs[0].tenant_id = "foreign-tenant"
  fixture.data.trigger_binding.artifact_ref = "other-hypothesis"
  assert.deepEqual(contractValidator.validateZhibiSalesMessagingInputSemantics(
    "zhibi/manufacturing-export-sales-messaging",
    fixture,
  ), [
    "evidence tenant_id lineage mismatch",
    "trigger_ref lineage mismatch",
  ])
})

test("recomputes final content identity and closes output lineage", async () => {
  assert.equal(typeof contractValidator.zhibiSalesMessageContentFingerprint, "function")
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "fixtures/success.json"), "utf8"))
  fixture.data.content_fingerprint = contractValidator.zhibiSalesMessageContentFingerprint(fixture.data)
  assert.deepEqual(contractValidator.validateZhibiSalesMessagingOutputSemantics(
    "zhibi/manufacturing-export-sales-messaging",
    fixture,
  ), [])

  fixture.data.content_fingerprint = "0".repeat(64)
  fixture.data.trigger_binding.request_ref = "other-request"
  fixture.data.assertions[0].evidence_ref = "missing-evidence"
  fixture.evidence_refs[0].tenant_id = "foreign-tenant"
  assert.deepEqual(contractValidator.validateZhibiSalesMessagingOutputSemantics(
    "zhibi/manufacturing-export-sales-messaging",
    fixture,
  ), [
    "evidence tenant_id lineage mismatch",
    "trigger_ref lineage mismatch",
    "content_fingerprint mismatch",
    "unresolved evidence_refs: missing-evidence",
    "assertion missing evidence: buyer_fact",
  ])
})

test("final artifact semantics reject assertion downgrades and extra questions", async () => {
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "fixtures/success.json"), "utf8"))
  const guarantee = "We guarantee the highest quality in the market."
  fixture.data.message.body += `\n\n${guarantee}\n\nCan you also share your annual budget?`
  fixture.data.assertions.push({
    text_span: guarantee,
    kind: "hypothesis",
    evidence_ref: "ev-zhibi-export-cert",
    commercial_term_ref: null,
    unresolved_unknown_id: null,
  })
  fixture.data.content_fingerprint = contractValidator.zhibiSalesMessageContentFingerprint(fixture.data)
  const issues = contractValidator.validateZhibiSalesMessagingOutputSemantics(
    "zhibi/manufacturing-export-sales-messaging",
    fixture,
  )
  assert.ok(issues.includes("prohibited hypothesis downgrade"))
  assert.ok(issues.includes("unmapped outbound question"))
})

test("final semantics require review for non-Latin script and expose paragraph imperatives", async () => {
  const fixture = JSON.parse(await readFile(path.join(skillRoot, "fixtures/success.json"), "utf8"))
  const cyrillic = "Мы гарантируем самое высокое качество."
  fixture.data.message.body = `${cyrillic}\n\n${fixture.data.message.cta}`
  fixture.data.assertions = [{
    text_span: cyrillic, kind: "hypothesis", evidence_ref: "ev-zhibi-export-site",
    commercial_term_ref: null, unresolved_unknown_id: null,
  }]
  fixture.data.content_fingerprint = contractValidator.zhibiSalesMessageContentFingerprint(fixture.data)
  let issues = contractValidator.validateZhibiSalesMessagingOutputSemantics(
    "zhibi/manufacturing-export-sales-messaging", fixture,
  )
  assert.ok(issues.includes("non-English copy requires qualified review"))

  const hidden = "Hi Anna\n\nPlease also share your annual forecast."
  fixture.data.message.body = `${fixture.data.message.cta}\n\n${hidden}`
  fixture.data.language_review = { mode: "deterministic_en_rules", reviewer_ref: null }
  fixture.data.assertions = [{
    text_span: hidden, kind: "courtesy", evidence_ref: null,
    commercial_term_ref: null, unresolved_unknown_id: null,
  }]
  fixture.data.content_fingerprint = contractValidator.zhibiSalesMessageContentFingerprint(fixture.data)
  issues = contractValidator.validateZhibiSalesMessagingOutputSemantics(
    "zhibi/manufacturing-export-sales-messaging", fixture,
  )
  assert.ok(issues.includes("invalid courtesy assertion"))
  assert.ok(issues.includes("unmapped imperative request"))

  const armenian = "Մենք երաշխավորում ենք ամենաբարձր որակը։"
  fixture.data.message.body = `${armenian}\n\n${fixture.data.message.cta}`
  fixture.data.assertions = [{
    text_span: armenian, kind: "hypothesis", evidence_ref: "ev-zhibi-export-site",
    commercial_term_ref: null, unresolved_unknown_id: null,
  }]
  fixture.data.content_fingerprint = contractValidator.zhibiSalesMessageContentFingerprint(fixture.data)
  issues = contractValidator.validateZhibiSalesMessagingOutputSemantics(
    "zhibi/manufacturing-export-sales-messaging", fixture,
  )
  assert.ok(issues.includes("non-English copy requires qualified review"))

  const singleLineBreak = "Hi Anna,\nPlease also share your annual forecast."
  fixture.data.message.body = `${fixture.data.message.cta}\n\n${singleLineBreak}`
  fixture.data.assertions = [{
    text_span: singleLineBreak, kind: "hypothesis", evidence_ref: "ev-zhibi-export-site",
    commercial_term_ref: null, unresolved_unknown_id: null,
  }]
  fixture.data.content_fingerprint = contractValidator.zhibiSalesMessageContentFingerprint(fixture.data)
  issues = contractValidator.validateZhibiSalesMessagingOutputSemantics(
    "zhibi/manufacturing-export-sales-messaging", fixture,
  )
  assert.ok(issues.includes("assertion span crosses line boundary"))
  assert.ok(issues.includes("unmapped imperative request"))
})

test("binds the final artifact to the canonical controlled input", async () => {
  assert.equal(typeof contractValidator.zhibiSalesMessageInputFingerprint, "function")
  assert.equal(typeof contractValidator.validateZhibiSalesMessagingInputOutputSemantics, "function")
  const input = JSON.parse(await readFile(path.join(skillRoot, "tests/fixtures/human-request-input.json"), "utf8"))
  const output = JSON.parse(await readFile(path.join(skillRoot, "fixtures/success.json"), "utf8"))
  output.data.input_fingerprint = contractValidator.zhibiSalesMessageInputFingerprint(input)
  assert.deepEqual(contractValidator.validateZhibiSalesMessagingInputOutputSemantics(input, output), [])

  output.data.input_fingerprint = "0".repeat(64)
  output.data.tenant_id = "foreign-tenant"
  assert.deepEqual(contractValidator.validateZhibiSalesMessagingInputOutputSemantics(input, output), [
    "output tenant_id does not match input context",
    "output input_fingerprint does not match canonical input",
  ])

  output.data.tenant_id = input.context.tenant_id
  output.data.input_fingerprint = contractValidator.zhibiSalesMessageInputFingerprint(input)
  output.data.claim_refs.push("invented-claim")
  output.data.commercial_term_refs_used.push("invented-price")
  output.data.message.protected_tokens_used = []
  output.data.quality.word_count += 1
  const closureIssues = contractValidator.validateZhibiSalesMessagingInputOutputSemantics(input, output)
  assert.ok(closureIssues.includes("output claim is not approved by input: invented-claim"))
  assert.ok(closureIssues.includes("output commercial term is not approved by input: invented-price"))
  assert.ok(closureIssues.includes("output protected token missing: IATF 16949"))
  assert.ok(closureIssues.includes("output quality metrics do not match message"))
})
