import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { isDeepStrictEqual } from "node:util"

import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"
import { parse as parseYaml } from "yaml"

import { registerAivoyaKeywords } from "./ajv-keywords.mjs"

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const expectedStages = new Set([1, 2, 3, 4, 5, 6, 7])

function fail(code, detail) {
  throw new Error(`${code}: ${detail}`)
}

async function json(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"))
  } catch (error) {
    fail("INVALID_JSON", `${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function markdownMetadata(file) {
  const source = await readFile(file, "utf8")
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)
  if (!match) fail("MISSING_FRONTMATTER", file)
  const metadata = parseYaml(match[1])
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    fail("INVALID_FRONTMATTER", file)
  }
  return metadata
}

async function directories(root) {
  const entries = await readdir(root, { withFileTypes: true })
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
}

function requireString(metadata, key, file) {
  if (typeof metadata[key] !== "string" || metadata[key].length === 0) {
    fail("INVALID_METADATA", `${file}: ${key}`)
  }
}

function requireStringList(metadata, key, file) {
  if (!Array.isArray(metadata[key]) || metadata[key].some((value) => typeof value !== "string" || value.length === 0)) {
    fail("INVALID_METADATA", `${file}: ${key}`)
  }
}

function formatAjvErrors(errors = []) {
  return errors.map((error) => {
    const missing = error.params?.missingProperty ? `/${error.params.missingProperty}` : ""
    return `${error.instancePath}${missing} ${error.message ?? error.keyword}`.trim()
  }).join("; ")
}

export function validateGuanlanInputSemantics(skillId, input) {
  if (!skillId.startsWith("guanlan/") || !input?.context || !input?.data) return []
  const issues = []
  const refs = Object.entries(input.data).filter(([, value]) => value && typeof value === "object" && !Array.isArray(value) && typeof value.artifact_type === "string")
  const tenantIds = new Set(refs.map(([, ref]) => ref.tenant_id))
  const productIds = new Set(refs.map(([, ref]) => ref.product_id))
  if (tenantIds.size > 1 || [...tenantIds].some((tenantId) => tenantId !== input.context.tenant_id)) issues.push("tenant_id lineage mismatch")
  if (productIds.size > 1) issues.push("product_id lineage mismatch")
  for (const [refName, ref] of refs) {
    if (typeof ref.entity_id === "string" && ref.entity_id !== ref.product_id) {
      issues.push(`entity_id lineage mismatch: ${refName}`)
    }
  }
  const profileRef = input.data.profile_ref
  if (profileRef && profileRef.version !== input.context.product_profile_version) issues.push("product_profile_version lineage mismatch")
  if (profileRef && input.context.product_profile_fingerprint && profileRef.fingerprint !== input.context.product_profile_fingerprint) {
    issues.push("product_profile_fingerprint lineage mismatch")
  }
  const declaredEvidenceIds = new Set((input.evidence_refs ?? []).map((ref) => ref.id))
  const unresolvedEvidence = (input.data.evidence_refs ?? []).filter((id) => !declaredEvidenceIds.has(id))
  if (unresolvedEvidence.length > 0) issues.push(`unresolved evidence_refs: ${[...new Set(unresolvedEvidence)].join(",")}`)
  if (skillId === "guanlan/design-buyer-search" || skillId === "guanlan/monitor-market-signals") {
    const envelopeRefs = Array.isArray(input.evidence_refs) ? input.evidence_refs : []
    const envelopeSeen = new Map()
    for (const ref of envelopeRefs) {
      const existing = envelopeSeen.get(ref.id)
      if (existing !== undefined) {
        issues.push(isDeepStrictEqual(existing, ref)
          ? `duplicate envelope evidence id: ${ref.id}`
          : `duplicate envelope evidence content mismatch: ${ref.id}`)
      } else {
        envelopeSeen.set(ref.id, ref)
      }
      if (ref.tenant_id !== input.context.tenant_id) {
        issues.push(`cross-tenant envelope evidence: ${ref.id}`)
      }
      if (typeof ref.reference_kind !== "string") issues.push(`missing reference_kind: ${ref.id}`)
    }

    const referencedIds = []
    const collectIds = (label, values) => {
      if (!Array.isArray(values)) return
      const seen = new Set()
      for (const id of values) {
        if (seen.has(id)) issues.push(`duplicate ${label} evidence id: ${id}`)
        seen.add(id)
        referencedIds.push(id)
      }
    }
    collectIds("input", input.data.evidence_refs)
    collectIds("market_evidence", (input.data.market_evidence ?? []).map((entry) => entry.id))
    if (skillId === "guanlan/monitor-market-signals") {
      for (const signal of input.data.signals ?? []) collectIds(`signal ${signal.id}`, signal.evidence_refs)
    }

    const referencedSet = new Set(referencedIds)
    const missing = [...referencedSet].filter((id) => !envelopeSeen.has(id))
    if (missing.length > 0) issues.push(`missing envelope evidence_refs: ${missing.join(",")}`)
    const extra = [...envelopeSeen.keys()].filter((id) => !referencedSet.has(id))
    if (extra.length > 0) issues.push(`extra envelope evidence_refs: ${extra.join(",")}`)
  }
  if (skillId === "guanlan/monitor-market-signals") {
    const brief = input.data.market_brief_ref
    const strategy = input.data.search_strategy_ref
    if (brief && strategy && (
      strategy.version === brief.version ||
      strategy.fingerprint === brief.fingerprint
    )) {
      issues.push("market brief and strategy identities must remain distinct")
    }
  }
  return issues
}

export function validateGuanlanOutputSemantics(skillId, output, normalizedInput) {
  if (!skillId.startsWith("guanlan/") || !output?.data) return []
  const issues = []
  const strictEvidenceBoundary = skillId === "guanlan/design-buyer-search"
    || skillId === "guanlan/monitor-market-signals"
  const expectedTenantId = strictEvidenceBoundary ? normalizedInput?.context?.tenant_id : undefined
  if (strictEvidenceBoundary && typeof expectedTenantId !== "string") {
    issues.push("paired normalized input required for output tenant scope")
  }
  const monitorPayload = skillId === "guanlan/monitor-market-signals"
    ? output.data.proposal ?? output.data
    : output.data
  const payloadTenantId = skillId === "guanlan/design-buyer-search" && output.status === "completed"
    ? output.data.tenant_id
    : skillId === "guanlan/monitor-market-signals" && output.status === "needs_review"
      ? monitorPayload.tenant_id
      : undefined
  if (typeof expectedTenantId === "string" && payloadTenantId !== undefined && payloadTenantId !== expectedTenantId) {
    issues.push("output payload tenant_id does not match paired input")
  }
  const envelopeRefs = Array.isArray(output.evidence_refs) ? output.evidence_refs : []
  if (strictEvidenceBoundary) {
    const dataEvidenceRefs = []
    const visitDataEvidenceRefs = (value) => {
      if (!value || typeof value !== "object") return
      if (!Array.isArray(value) && typeof value.id === "string" && (
        Object.hasOwn(value, "reference_kind")
        || (Object.hasOwn(value, "source_type") && Object.hasOwn(value, "source_id") && Object.hasOwn(value, "claim"))
      )) {
        dataEvidenceRefs.push(value)
      }
      for (const nested of Array.isArray(value) ? value : Object.values(value)) visitDataEvidenceRefs(nested)
    }
    visitDataEvidenceRefs(output.data)
    for (const ref of [...envelopeRefs, ...dataEvidenceRefs]) {
      if (typeof expectedTenantId === "string" && ref.tenant_id !== expectedTenantId) {
        issues.push(`cross-tenant output evidence: ${ref.id}`)
      }
    }
  }
  if ((output.status === "stopped" || output.status === "failed") && skillId !== "guanlan/research-target-market") {
    if ((output.next_handoffs ?? []).length > 0 || (output.evidence_refs ?? []).length > 0) {
      issues.push("terminal stopped/failed results must not carry evidence or handoffs")
    }
    return issues
  }
  const envelopeById = new Map()
  if (strictEvidenceBoundary) {
    const observedTenants = new Set()
    for (const ref of envelopeRefs) {
      const existing = envelopeById.get(ref.id)
      if (existing !== undefined) {
        issues.push(isDeepStrictEqual(existing, ref)
          ? `duplicate output evidence id: ${ref.id}`
          : `duplicate output evidence content mismatch: ${ref.id}`)
      } else {
        envelopeById.set(ref.id, ref)
      }
      if (typeof ref.tenant_id !== "string") issues.push(`missing output evidence tenant_id: ${ref.id}`)
      else observedTenants.add(ref.tenant_id)
      if (typeof ref.reference_kind !== "string") issues.push(`missing output evidence reference_kind: ${ref.id}`)
    }
    if (observedTenants.size > 1) issues.push("output evidence_refs must belong to one tenant")
  } else {
    for (const ref of envelopeRefs) {
      if (!envelopeById.has(ref.id)) envelopeById.set(ref.id, ref)
    }
  }
  if (skillId === "guanlan/design-buyer-search" && output.status === "needs_review" && output.data.kind !== "strategy_review") {
    issues.push("design needs_review must use strategy_review data")
  }
  if (skillId === "guanlan/design-buyer-search" && output.status === "completed") {
    if (output.data.artifact_type !== "buyer_search_strategy" && output.data.kind !== "strategy") {
      issues.push("design completed must carry a buyer search strategy")
    }
    if (JSON.stringify(output.next_handoffs ?? []) !== JSON.stringify(["lieying/discover-buyers"])) {
      issues.push("design completed must carry the exact lieying/discover-buyers handoff")
    }
  }
  if (skillId === "guanlan/design-buyer-search" && output.status === "needs_review" && (output.next_handoffs ?? []).length > 0) {
    issues.push("design needs_review must not carry handoffs")
  }
  if (skillId === "guanlan/monitor-market-signals" && output.status === "completed") {
    if (output.data.kind !== "no_material_change" || output.data.proposal !== null) {
      issues.push("monitor completed must be no_material_change without a proposal")
    }
    if ((output.next_handoffs ?? []).length > 0) issues.push("no_material_change must not carry handoffs")
  }
  if (skillId === "guanlan/monitor-market-signals" && output.status === "needs_review") {
    if (output.data.kind !== "market_signal_change_proposal") issues.push("monitor needs_review must carry a change proposal")
    if (JSON.stringify(output.next_handoffs ?? []) !== JSON.stringify(["guanlan/design-buyer-search", "fupan/propose-recalibration"])) {
      issues.push("monitor material change must carry the two accepted handoff intents")
    }
  }
  const freshness = monitorPayload.freshness
  if (freshness?.observed_from && freshness?.observed_to && freshness.observed_from > freshness.observed_to) issues.push("observed_from must not be after observed_to")
  if (skillId === "guanlan/monitor-market-signals" && Array.isArray(monitorPayload.affected_artifacts)) {
    const declaredVersions = new Set([
      monitorPayload.product_profile_version,
      monitorPayload.market_brief_version,
      monitorPayload.search_strategy_version,
    ])
    const undeclared = [...new Set(monitorPayload.affected_artifacts)].filter((version) => !declaredVersions.has(version))
    if (undeclared.length > 0) issues.push(`affected_artifacts reference undeclared versions: ${undeclared.join(",")}`)
  }
  const envelopeEvidenceIds = new Set(envelopeById.keys())
  const referencedIds = []
  if (Array.isArray(monitorPayload.evidence_refs)) referencedIds.push(...monitorPayload.evidence_refs)
  for (const collectionName of ["timing_hypotheses", "constraints", "assumptions"]) {
    for (const item of monitorPayload[collectionName] ?? []) referencedIds.push(...(item.evidence_refs ?? []))
  }
  const unresolved = [...new Set(referencedIds)].filter((id) => !envelopeEvidenceIds.has(id))
  if (unresolved.length > 0) issues.push(`unresolved evidence_refs: ${unresolved.join(",")}`)
  const requiresExactClosure = (skillId === "guanlan/design-buyer-search" && output.status === "completed")
    || (skillId === "guanlan/monitor-market-signals" && output.status === "needs_review")
  if (requiresExactClosure) {
    const referencedSet = new Set(referencedIds)
    const extra = [...envelopeEvidenceIds].filter((id) => !referencedSet.has(id))
    if (extra.length > 0) issues.push(`extra output evidence_refs outside exact closure: ${extra.join(",")}`)
  }
  return issues
}

function canReach(graph, starts, goal) {
  const queue = [...starts]
  const visited = new Set()
  while (queue.length > 0) {
    const current = queue.shift()
    if (goal(current)) return true
    if (visited.has(current)) continue
    visited.add(current)
    queue.push(...(graph.get(current) ?? []))
  }
  return false
}

export async function validateAgentContracts({ root = packageRoot } = {}) {
  const contractsRoot = path.join(root, "contracts")
  const agentsRoot = path.join(root, "agents")
  const sharedSchemaFiles = (await readdir(contractsRoot))
    .filter((name) => name.endsWith(".schema.json"))
    .sort()
  const sharedSchemas = await Promise.all(sharedSchemaFiles.map((name) => json(path.join(contractsRoot, name))))
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  registerAivoyaKeywords(ajv)
  for (const schema of sharedSchemas) {
    if (!ajv.validateSchema(schema)) fail("INVALID_SHARED_SCHEMA", formatAjvErrors(ajv.errors))
    ajv.addSchema(schema)
  }

  const registry = await json(path.join(contractsRoot, "tool-registry.json"))
  const toolIds = new Set(registry.tools?.map((tool) => tool.id))
  if (toolIds.size !== registry.tools?.length) fail("DUPLICATE_TOOL", "tool-registry.json")

  const agentIds = await directories(agentsRoot)
  const agents = new Map()
  const skills = new Map()
  let fixtureCount = 0

  for (const agentId of agentIds) {
    const agentFile = path.join(agentsRoot, agentId, "AGENT.md")
    const metadata = await markdownMetadata(agentFile)
    requireString(metadata, "id", agentFile)
    requireString(metadata, "display_name", agentFile)
    requireString(metadata, "version", agentFile)
    requireStringList(metadata, "skills", agentFile)
    requireStringList(metadata, "allowed_tool_families", agentFile)
    if (metadata.schema_version !== 1 || metadata.id !== agentId) fail("INVALID_AGENT_ID", agentFile)
    if (metadata.skills.length !== 3) fail("INVALID_AGENT_SKILL_COUNT", agentId)
    agents.set(agentId, metadata)

    const skillRoot = path.join(agentsRoot, agentId, "skills")
    for (const skillName of await directories(skillRoot)) {
      const skillId = `${agentId}/${skillName}`
      const skillFile = path.join(skillRoot, skillName, "SKILL.md")
      const skill = await markdownMetadata(skillFile)
      for (const key of ["name", "description", "agent_id", "version", "risk_level", "side_effect", "input_schema", "output_schema"]) {
        requireString(skill, key, skillFile)
      }
      for (const key of ["allowed_tools", "handoffs"]) requireStringList(skill, key, skillFile)
      if (skill.schema_version !== 1 || skill.name !== skillName || skill.agent_id !== agentId) {
        fail("INVALID_SKILL_ID", skillId)
      }
      if (!Number.isInteger(skill.stage) || skill.stage < 1 || skill.stage > 7) fail("INVALID_STAGE", skillId)
      if (skills.has(skillId)) fail("DUPLICATE_SKILL", skillId)
      for (const tool of skill.allowed_tools) {
        if (!toolIds.has(tool)) fail("UNKNOWN_TOOL", `${skillId}: ${tool}`)
      }
      if (skill.side_effect === "external" && skillId !== "feishu/execute-channel-send") {
        fail("EXTERNAL_SIDE_EFFECT_OWNER", skillId)
      }
      if (skillId === "feishu/execute-channel-send" && skill.requires_human_approval !== true) {
        fail("SEND_APPROVAL_REQUIRED", skillId)
      }

      const inputSchema = await json(path.join(skillRoot, skillName, skill.input_schema))
      const outputSchema = await json(path.join(skillRoot, skillName, skill.output_schema))
      let validateInput
      let validateOutput
      try {
        validateInput = ajv.compile(inputSchema)
        validateOutput = ajv.compile(outputSchema)
      } catch (error) {
        fail("INVALID_SKILL_SCHEMA", `${skillId}: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (!validateInput || !validateOutput) fail("INVALID_SKILL_SCHEMA", skillId)

      const fixtureRoot = path.join(skillRoot, skillName, "fixtures")
      const fixtureFiles = (await readdir(fixtureRoot)).filter((name) => name.endsWith(".json")).sort()
      const expectedFixtureSet = skillId === "guanlan/design-buyer-search" || skillId === "guanlan/monitor-market-signals"
        ? "failed.json,needs-review.json,stop.json,success.json"
        : "stop.json,success.json"
      if (fixtureFiles.join(",") !== expectedFixtureSet) fail("INVALID_FIXTURE_SET", skillId)
      const requiresPairedInput = skillId === "guanlan/design-buyer-search" || skillId === "guanlan/monitor-market-signals"
      let pairedInputFiles = []
      if (requiresPairedInput) {
        try {
          pairedInputFiles = (await readdir(path.join(fixtureRoot, "inputs")))
            .filter((name) => name.endsWith(".json"))
            .sort()
        } catch {
          fail("INVALID_GUANLAN_INPUT_FIXTURE_SET", skillId)
        }
        if (pairedInputFiles.join(",") !== expectedFixtureSet) fail("INVALID_GUANLAN_INPUT_FIXTURE_SET", skillId)
      }
      for (const fixtureFile of fixtureFiles) {
        fixtureCount += 1
        const fixture = await json(path.join(fixtureRoot, fixtureFile))
        if (!validateOutput(fixture)) {
          fail("FIXTURE_SCHEMA_INVALID", `${skillId}/${fixtureFile}: ${formatAjvErrors(validateOutput.errors)}`)
        }
        if (skillId.startsWith("guanlan/")) {
          let normalizedInput
          if (requiresPairedInput) {
            normalizedInput = await json(path.join(fixtureRoot, "inputs", fixtureFile))
            if (!validateInput(normalizedInput)) {
              fail("GUANLAN_INPUT_FIXTURE_SCHEMA_INVALID", `${skillId}/${fixtureFile}: ${formatAjvErrors(validateInput.errors)}`)
            }
            const inputSemanticIssues = validateGuanlanInputSemantics(skillId, normalizedInput)
            if (inputSemanticIssues.length > 0) {
              fail("GUANLAN_INPUT_FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${inputSemanticIssues.join("; ")}`)
            }
          }
          const semanticIssues = validateGuanlanOutputSemantics(skillId, fixture, normalizedInput)
          if (semanticIssues.length > 0) fail("FIXTURE_SEMANTIC_INVALID", `${skillId}/${fixtureFile}: ${semanticIssues.join("; ")}`)
        }
        if (fixture.skill_id !== skillId) fail("FIXTURE_SKILL_MISMATCH", `${skillId}/${fixtureFile}`)
        if (fixtureFile === "success.json" && fixture.status !== "completed") fail("INVALID_SUCCESS_FIXTURE", skillId)
        if (fixtureFile === "needs-review.json" && fixture.status !== "needs_review") fail("INVALID_REVIEW_FIXTURE", skillId)
        if (fixtureFile === "stop.json" && fixture.status !== "stopped") fail("INVALID_STOP_FIXTURE", skillId)
        if (fixtureFile === "failed.json" && fixture.status !== "failed") fail("INVALID_FAILED_FIXTURE", skillId)
      }
      skills.set(skillId, skill)
    }
  }

  for (const [agentId, agent] of agents) {
    const actual = [...skills.keys()].filter((skillId) => skillId.startsWith(`${agentId}/`)).map((skillId) => skillId.split("/")[1]).sort()
    const declared = [...agent.skills].sort()
    if (JSON.stringify(actual) !== JSON.stringify(declared)) fail("AGENT_SKILL_MISMATCH", agentId)
  }

  for (const [skillId, skill] of skills) {
    for (const handoff of skill.handoffs) {
      if (!skills.has(handoff)) fail("UNKNOWN_HANDOFF", `${skillId}: ${handoff}`)
    }
  }

  const stageSet = new Set([...skills.values()].map((skill) => skill.stage))
  if ([...expectedStages].some((stage) => !stageSet.has(stage))) fail("MISSING_WORKFLOW_STAGE", [...stageSet].join(","))
  const graph = new Map([...skills].map(([skillId, skill]) => [skillId, skill.handoffs]))
  const stageOne = [...skills].filter(([, skill]) => skill.stage === 1).map(([skillId]) => skillId)
  const stageSevenIds = new Set([...skills].filter(([, skill]) => skill.stage === 7).map(([skillId]) => skillId))
  if (!canReach(graph, stageOne, (skillId) => stageSevenIds.has(skillId))) fail("INCOMPLETE_FORWARD_LOOP", "stage 1 cannot reach stage 7")
  if (!canReach(graph, stageSevenIds, (skillId) => skills.get(skillId)?.stage === 1)) fail("INCOMPLETE_FEEDBACK_LOOP", "stage 7 cannot reach stage 1")

  return { agentCount: agents.size, skillCount: skills.size, fixtureCount, sharedSchemaCount: sharedSchemas.length }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  validateAgentContracts()
    .then((result) => process.stdout.write(`Validated ${result.agentCount} agents, ${result.skillCount} skills, and ${result.fixtureCount} fixtures.\n`))
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      process.exitCode = 1
    })
}
