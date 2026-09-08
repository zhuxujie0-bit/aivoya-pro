# Manufacturing Export Sales Messaging Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `zhibi/manufacturing-export-sales-messaging` as a tested, deterministic-router-backed draft-generation Workflow Skill for manufacturing export sales.

**Architecture:** Keep the Skill beside Zhibi's existing three Skills. A Python standard-library CLI routes intent and validates inputs/drafts; strict JSON Schemas and fixtures register the Skill without activating any provider or sender. Method and cultural guidance live in focused references, while `SKILL.md` stays as the orchestration entry.

**Tech Stack:** Markdown/YAML, Python 3 standard library, JSON Schema 2020-12/Ajv, TypeScript/Zod, Node.js 24/npm 11, PostgreSQL migration SQL.

**Spec:** `docs/superpowers/specs/2026-09-01-manufacturing-export-sales-messaging-design.md`

## Global Constraints

- The Skill generates or revises drafts only; it never selects a transport, schedules, sends, or records delivery.
- Preserve tenant/evidence/version provenance and `UNKNOWN != FALSE`.
- Only approved evidence may support material product, buyer, price, certification, delivery, or commercial claims.
- Country priors never become person facts.
- Core cold-email body targets 45-75 words and 45%-65% estimated mobile fill; signature/footer are excluded.
- Use Node.js 24 and npm 11; add no new dependency.
- Do not register a production module, API route, worker, provider, dispatcher, campaign mutation, or send path.

---

### Task 1: Freeze the fourth Zhibi Skill identity

**Files:**
- Modify: `packages/contracts/src/__tests__/agent-runtime-contracts.test.ts`
- Modify: `packages/agent-portable-runtime/src/contracts.test.ts`
- Modify: `packages/agent-contracts/test/validate-agent-contracts.test.mjs`
- Modify: `packages/agent-contracts/test/runtime-parity.test.mjs`
- Modify: `packages/contracts/src/agent-runtime.ts`
- Modify: `packages/agent-contracts/scripts/validate-agent-contracts.mjs`
- Modify: `packages/agent-contracts/agents/zhibi/AGENT.md`
- Modify: `packages/agent-contracts/agents/zhiyin/skills/form-value-hypothesis/SKILL.md`
- Modify: `packages/agent-contracts/agents/fupan/skills/classify-outcome/SKILL.md`

**Interfaces:**
- Produces: `AgentSkillId` member `zhibi/manufacturing-export-sales-messaging`.
- Preserves: exact manifest-directory equality and external-side-effect ownership.
- Produces: optional upstream handoff edges into the specialized Zhibi node.

- [ ] **Step 1: Write failing registry/count tests for 8 agents, 25 skills, 54 fixtures and the new ID.**
- [ ] **Step 2: Run the focused contract and agent-contract tests; verify failure is caused by the missing ID/directory.**
- [ ] **Step 3: Add the new ID and Zhibi declaration; replace the exactly-three validator check with declaration-vs-directory truth while retaining non-empty skill lists.**
- [ ] **Step 3a: Add optional `value_hypothesis` and `interaction_event` handoff edges; keep generic Zhibi routes available.**
- [ ] **Step 4: Run the focused tests and confirm only the not-yet-created Skill directory remains red.**

### Task 2: Define the strict Skill contract and fixtures

**Files:**
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/SKILL.md`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/input.schema.json`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/output.schema.json`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/fixtures/success.json`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/fixtures/stop.json`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/tests/fixtures/value-hypothesis-input.json`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/tests/fixtures/interaction-event-input.json`

**Interfaces:**
- Consumes: strict intent/state/channel/language/evidence/message-context data inside the shared Skill envelope.
- Produces: immutable `manufacturing_export_sales_message_draft` data with strategy, message, quality, unknowns, and evidence closure.

- [ ] **Step 1: Add a failing validator test that rejects a completed new-Skill fixture missing message quality/evidence closure.**
- [ ] **Step 2: Run the validator test and verify the new strict schema is absent.**
- [ ] **Step 3: Add strict input/output schemas and completed/stopped fixtures; add only the minimal SKILL frontmatter needed for contract discovery.**
- [ ] **Step 3a: Add composition inputs for the `value_hypothesis` and `interaction_event` trigger interfaces and reject send/provider fields.**
- [ ] **Step 4: Run `npm run validate --workspace @aivoya/agent-contracts` and package tests; expect 8 agents, 25 skills, 54 fixtures.**

### Task 3: Implement deterministic routing and quality gates with TDD

**Files:**
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/tests/test_workflow.py`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/tests/fixtures/*.json`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/scripts/messaging_workflow.py`

**Interfaces:**
- Produces commands: `plan`, `check-input`, `check-message`, `selfcheck`.
- Produces status envelope: `DONE | CONTINUE | BLOCKED` with `satisfied`, `reasons`, `next_action`, and `quality_source`.

- [ ] **Step 1: Write failing tests for every intent plan and verbatim `why/cmd/expect/on_fail` steps.**
- [ ] **Step 2: Run tests and verify `messaging_workflow.py` is missing.**
- [ ] **Step 3: Implement the pure `plan` router and make routing tests green.**
- [ ] **Step 4: Write failing input-gate tests for state mismatch, missing follow-up delta, missing buyer message, unapproved commercial terms, OPT_OUT, and failed file reads.**
- [ ] **Step 5: Implement `check-input`, including non-zero `BLOCKED`, and make tests green.**
- [ ] **Step 6: Write failing message-gate tests for 101-word cold copy, viewport fill, multiple CTAs, unanswered questions, missing protected tokens, country-prior overreach, unsupported claim refs, and concessions without reciprocal conditions.**
- [ ] **Step 7: Implement `check-message` with explicit `mobile_text_estimate` provenance and make tests green.**
- [ ] **Step 8: Write and pass `selfcheck` tests for operators, required references, fixtures, and executable script readiness.**

### Task 4: Write the operational Skill and focused references

**Files:**
- Modify: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/SKILL.md`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/references/sales-methods.md`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/references/conversation-states.md`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/references/cultural-adaptation.md`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/references/cognitive-load.md`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/references/source-index.md`
- Create: `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/references/integration-contract.md`

**Interfaces:**
- First action: run the router.
- Judgment output: evidence-bound message plan consumed by local draft generation and deterministic checks.

- [ ] **Step 1: Record the observed baseline failure: 101-word cold email self-labelled mobile friendly.**
- [ ] **Step 2: Write the minimal Skill recipe that routes first, loads only intent-relevant references, generates one draft, and validates before returning it.**
- [ ] **Step 3: Add source-backed method, conversation, cultural, and cognitive-load references without copying proprietary scripts.**
- [ ] **Step 3a: Document Zhibi selection predicates, upstream trigger interfaces, output artifact fields, status mapping, and the sole downstream handoff.**
- [ ] **Step 4: Rerun the three pressure scenarios with the Skill loaded and record whether each satisfies the measurable contract.**
- [ ] **Step 5: Refactor guidance only where a pressure test reveals a specific omission or rationalization.**

### Task 5: Preserve runtime persistence parity without activation

**Files:**
- Create: `packages/database/prisma/migrations/20260901200000_add_manufacturing_export_sales_messaging_skill/migration.sql`
- Create: `packages/database/src/agents/manufacturing-export-sales-messaging-skill.integration.test.ts`
- Modify: `packages/database/src/agents/agent-run-store.integration.test.ts`
- Modify: `docs/qualification-agent-roadmap.md`
- Modify: `docs/qualification-agent-state.md`
- Modify: `AGENTS.md`

**Interfaces:**
- Database accepts only the new declared Skill ID in addition to the previous 24.
- Runtime remains unregistered and cannot send.

- [ ] **Step 1: Write a failing PostgreSQL integration assertion that the new Skill ID can be persisted and an unknown Zhibi Skill remains rejected.**
- [ ] **Step 2: Add an additive migration that replaces only `agent_skill_runs_skill_id_check` with the 25-ID set.**
- [ ] **Step 3: Run applicable Prisma/migration integration checks when the local PostgreSQL fixture is available; otherwise report the exact unverified gate.**
- [ ] **Step 4: Update roadmap/state and AGENTS documentation to distinguish contract registration from production activation.**

### Task 6: Final verification and review

**Files:**
- Verify all files above.

**Interfaces:**
- Acceptance: deterministic CLI, strict contract, registry parity, references, and documented inactive boundary.

- [ ] **Step 1: Run Python behavioral tests and all four CLI commands against controlled fixtures.**
- [ ] **Step 2: Run agent-contract validation/tests, contracts tests, portable-runtime tests, focused database checks, typecheck, lint, and `git diff --check`.**
- [ ] **Step 3: Run artifact and frontmatter validators from `$agent-skill-builder`.**
- [ ] **Step 4: Inspect the exact diff for unrelated changes, secrets, sending/provider code, placeholders, and stale 24/48 claims.**
- [ ] **Step 5: Request independent code/Skill review, fix actionable defects, then rerun the affected gates.**
