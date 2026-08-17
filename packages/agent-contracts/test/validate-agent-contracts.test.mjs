import assert from "node:assert/strict"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { validateAgentContracts } from "../scripts/validate-agent-contracts.mjs"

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
