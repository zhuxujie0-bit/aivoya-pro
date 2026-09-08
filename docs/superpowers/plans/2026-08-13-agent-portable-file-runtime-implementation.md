# Agent Portable File Runtime Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build one strict file-driven Agent runner and parity harness that all eight independently runnable Agent modules can reuse without duplicating business logic.

**Architecture:** A new provider-neutral portable-runtime package owns case/run schemas, path-safe file adapters, atomic output, replay, and parity. Each Agent exposes one `PortableAgentModule.prepare` core and typed adapters; file and PostgreSQL execution persist the same `PreparedAgentExecution`.

**Tech Stack:** TypeScript, Zod 4, Node.js 24, Vitest, existing `@aivoya/contracts`, PostgreSQL 16 integration tests where parity requires persistence.

## Global Constraints

- No UI, API route, Agent-to-Agent dispatcher, production/default worker registration, CRM, campaign, outreach, send, Memory, knowledge-base, vector retrieval, or Radix Cache.
- File mode is a synthetic execution/acceptance surface, not an authentication or authorization boundary.
- File and database modes share contracts and Agent core; adapters contain no business decisions.
- Checked-in cases use synthetic data and deterministic Provider fixtures only.
- Paths remain beneath the declared case/output root; reject absolute paths, parent traversal, symlink escape, and logical-ID collisions.
- Reject recursive credentials, authorization data, prompts, Provider payloads, secret URL queries, non-JSON values, and payloads over 1 MiB UTF-8 unless a stricter Agent schema applies.
- Follow RED → observed expected failure → minimal GREEN for every production behavior.

---

### Task 1: Portable Case, Run, and Prepared Execution Contracts

**Files:**
- Create: `packages/agent-portable-runtime/package.json`
- Create: `packages/agent-portable-runtime/tsconfig.json`
- Create: `packages/agent-portable-runtime/src/contracts.ts`
- Create: `packages/agent-portable-runtime/src/contracts.test.ts`
- Create: `packages/agent-portable-runtime/src/index.ts`
- Modify: `packages/contracts/src/agent-runtime.ts`
- Modify: `package-lock.json`

**Interfaces:**
- Produces `PortableAgentModule`, `PortableExecutionContext`, `PortableReadPorts`, and tenant-anchored `PreparedAgentExecution`.
- Produces `agentPortableCaseSchema` (`agent-portable-case/1`) and `agentPortableRunSchema` (`agent-portable-run/1`).
- Reuses Foundation Agent/Skill registries, input/result/evidence schemas, safe JSON rules, timestamps, and fingerprint helpers; any currently private Foundation helper needed for reuse is exported without changing its accepted behavior. It does not fork them.

- [x] **Step 1: Write contract RED tests**

Test exact 8-Agent/24-Skill ownership, strict case/run objects, required `asOf`, opaque versions, lowercase SHA-256 fingerprints, tenant-anchored evidence closure, distinct output-idempotency and semantic-output fingerprints, unique artifact/evidence IDs, relative paths, allowed Provider fixture declarations, and four-status mutation rules. Add negative cases for unknown/wrong-owner skills, duplicate IDs, `../`, absolute paths, symlink-declared paths, recursive secrets/provider payloads, NaN/BigInt/cycles, and UTF-8 payloads over 1 MiB.

- [x] **Step 2: Run RED**

```bash
npm test --workspace @aivoya/agent-portable-runtime -- src/contracts.test.ts
```

Expected: workspace/package or exports are missing.

- [x] **Step 3: Implement the minimum strict contracts**

Export only the contracts required by the tests. `PreparedAgentExecution` must require a parsed Foundation result, typed secondary artifacts, typed domain mutations, and evidence projections. Reject domain mutations unless status is `completed`; do not silently strip them.

- [x] **Step 4: Run GREEN and package gates**

```bash
npm test --workspace @aivoya/agent-portable-runtime -- src/contracts.test.ts
npm run typecheck --workspace @aivoya/agent-portable-runtime
npm run lint --workspace @aivoya/agent-portable-runtime
git diff --check
```

- [x] **Step 5: Commit**

```bash
git add packages/agent-portable-runtime package-lock.json
git commit -m "feat(agents): define portable file runtime contracts"
```

### Task 2: Path-Safe Case Reader and Atomic Output Store

**Files:**
- Create: `packages/agent-portable-runtime/src/file-case-reader.ts`
- Create: `packages/agent-portable-runtime/src/file-case-reader.test.ts`
- Create: `packages/agent-portable-runtime/src/file-output-store.ts`
- Create: `packages/agent-portable-runtime/src/file-output-store.test.ts`
- Modify: `packages/agent-portable-runtime/src/index.ts`

**Interfaces:**
- Produces `FileCaseReader.open(caseRoot): Promise<PortableCaseSnapshot>`.
- Produces `FileOutputStore.commit({ outputRoot, portableCase, prepared }): Promise<PortableRunRecord>`.
- Resolves artifact/evidence/source IDs through validated manifests; callers never construct paths from untrusted IDs.

- [x] **Step 1: Write reader RED tests**

Use temporary synthetic directories. Prove exact JSON read-back and rejection of missing files, content/manifest identity mismatch, duplicate IDs, invalid UTF-8, per-file or aggregate oversized JSON, traversal, absolute paths, symlink escape, and case-insensitive path collision. Prove artifact native/content identity, evidence content fingerprints, artifact-to-evidence closure, and bounded lazy source reads.

- [x] **Step 2: Run reader RED**

```bash
npm test --workspace @aivoya/agent-portable-runtime -- src/file-case-reader.test.ts
```

Expected: reader module is missing.

- [x] **Step 3: Implement the minimum reader and rerun GREEN**

Open roots with realpath containment checks, validate the complete JSON graph before exposing content, sort logical IDs deterministically, and never return raw filesystem handles. Validate source metadata at open time but read bounded source bytes lazily through the port.

- [x] **Step 4: Write output-store RED tests**

Cover sibling temporary directory writes, final atomic rename, exact replay without mutation, changed-input or changed-lineage conflict, interrupted temporary output, deterministic ordering/fingerprints, tampered/symlinked replay data, bounded sequential replay reads across the complete output graph, and refusal to overwrite an unrelated existing directory. Assert no absolute path is persisted.

- [x] **Step 5: Implement the minimum output store and run GREEN**

```bash
npm test --workspace @aivoya/agent-portable-runtime -- src/file-case-reader.test.ts src/file-output-store.test.ts
```

- [x] **Step 6: Commit**

```bash
git add packages/agent-portable-runtime/src
git commit -m "feat(agents): add safe portable file adapters"
```

### Task 3: Shared Runner, Explicit Module Registry, and CLI

**Files:**
- Create: `packages/agent-portable-runtime/src/module-registry.ts`
- Create: `packages/agent-portable-runtime/src/module-registry.test.ts`
- Create: `packages/agent-portable-runtime/src/portable-agent-runner.ts`
- Create: `packages/agent-portable-runtime/src/portable-agent-runner.test.ts`
- Create: `packages/agent-portable-runtime/src/cli.ts`
- Create: `packages/agent-portable-runtime/src/cli.test.ts`
- Modify: `packages/agent-portable-runtime/package.json`
- Modify: `packages/agent-portable-runtime/src/index.ts`
- Modify: root `package.json`

**Interfaces:**
- Produces `PortableAgentModuleRegistry`, which accepts explicit test/harness modules and has no production default entries.
- Produces `PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry })`.
- Produces `npm run agent:run-file -- --case <dir> --out <dir> --module <agent>`.

- [x] **Step 1: Write registry and runner RED tests**

Assert exact Agent/Skill ownership, missing/duplicate module rejection, input parsing before module execution, explicit read-port injection, prepared-result validation before commit, exact replay, changed-input conflict, and no handoff dispatch. Poison adapters must prove invalid input causes no output writes.

- [x] **Step 2: Run RED**

```bash
npm test --workspace @aivoya/agent-portable-runtime -- src/module-registry.test.ts src/portable-agent-runner.test.ts
```

- [x] **Step 3: Implement registry and runner, then run GREEN**

The runner performs parse → resolve → prepare → validate → atomic commit. It never interprets Agent-specific result data or domain mutations.

- [x] **Step 4: Write CLI RED tests and implement**

Test bounded argument parsing, explicit roots, non-zero exit on validation/conflict, compact JSON status on stdout, sanitized diagnostics on stderr, and no module selection from case-controlled executable paths.

- [x] **Step 5: Run package gates and commit**

```bash
npm test --workspace @aivoya/agent-portable-runtime
npm run typecheck --workspace @aivoya/agent-portable-runtime
npm run lint --workspace @aivoya/agent-portable-runtime
git diff --check
git add packages/agent-portable-runtime package.json package-lock.json
git commit -m "feat(agents): run portable agent cases"
```

### Task 4: Semantic Parity Harness

**Files:**
- Create: `packages/agent-portable-runtime/src/semantic-parity.ts`
- Create: `packages/agent-portable-runtime/src/semantic-parity.test.ts`
- Create: `packages/agent-portable-runtime/src/testing.ts`
- Modify: `packages/agent-portable-runtime/src/index.ts`

**Interfaces:**
- Produces `normalizePreparedAgentExecutionForParity(prepared)`.
- Produces `expectPortableDatabaseParity(filePrepared, databasePrepared)` for Agent package integration tests.
- Excludes only declared runtime/storage fields; it never removes Agent result data, evidence, versions, lineage, or native fingerprints.

- [x] **Step 1: Write parity RED tests**

Prove equality under different generated IDs, durations, tool counts, storage paths, and transaction timestamps. Prove failure for any changed status, result data, handoff intent, evidence ID/kind/tenant, artifact content/native fingerprint, domain object, source/predecessor lineage, model version, or contract version.

- [x] **Step 2: Run RED, implement, and rerun GREEN**

```bash
npm test --workspace @aivoya/agent-portable-runtime -- src/semantic-parity.test.ts
```

- [x] **Step 3: Commit**

```bash
git add packages/agent-portable-runtime/src
git commit -m "test(agents): add portable database parity harness"
```

### Task 5: Xiwei Conformance Adapter and Golden Cases

**Files:**
- Create on the Xiwei branch: `packages/buyer-qualification/src/xiwei-portable-module.ts`
- Create on the Xiwei branch: `packages/buyer-qualification/src/xiwei-portable-module.test.ts`
- Create on the Xiwei branch: `packages/buyer-qualification/test/fixtures/xiwei-portable/`
- Modify on the Xiwei branch: `packages/buyer-qualification/src/index.ts`
- Modify on the Xiwei branch: `packages/database/src/agents/xiwei-profile-runtime.integration.test.ts`

**Interfaces:**
- Produces `XiweiPortableModule implements PortableAgentModule` for the three Xiwei Skills.
- File mode writes the prepared profile under `domain/product-qualification-profile/`; database mode ingests that exact prepared profile object.
- The adapter delegates observation normalization, multi-bundle refresh, diff, and profile preparation to Xiwei pure domain functions; it contains no copy of those algorithms.

- [ ] **Step 1: Write Xiwei file-run RED cases**

Cover completed extraction/build/refresh, multi-bundle contradiction review, stale/insufficient stopped, sanitized failed, exact replay, and changed-input conflict. Cases contain synthetic documents/Provider fixtures only.

- [ ] **Step 2: Run RED**

```bash
npm test --workspace @aivoya/buyer-qualification -- xiwei-portable-module.test.ts
```

Expected: Xiwei portable module is missing.

- [ ] **Step 3: Implement the thin adapter and run file GREEN**

```bash
npm test --workspace @aivoya/buyer-qualification -- xiwei-portable-module.test.ts
portable_run_dir="$(mktemp -d)"
npm run agent:run-file -- --module xiwei --case packages/buyer-qualification/test/fixtures/xiwei-portable/build-completed --out "$portable_run_dir"
```

Keep the reported task-scoped directory for inspection. Do not recursively clean a guessed path or an unresolved variable.

- [ ] **Step 4: Write PostgreSQL parity RED, implement adapters, and run GREEN**

Run each golden business case through the file module and the real Xiwei PostgreSQL runtime under synthetic tenant/worker context. Compare prepared semantics before generated storage identities.

```bash
npm run test:integration --workspace @aivoya/database -- --run src/agents/xiwei-profile-runtime.integration.test.ts
```

- [ ] **Step 5: Commit on the Xiwei branch**

```bash
git add packages/buyer-qualification packages/database/src/agents/xiwei-profile-runtime.integration.test.ts
git commit -m "test(xiwei): prove portable database parity"
```

### Task 6: Freeze the Reusable Seven-Agent Conformance Queue

**Files:**
- Modify: `docs/qualification-agent-roadmap.md`
- Modify: `docs/qualification-agent-state.md`
- Modify: each remaining Agent implementation plan only to reference this shared runtime and declare its own contracts, core, adapters, and cases

**Interfaces:**
- Defines one reusable gate: core complete → file complete → PostgreSQL parity complete → separately authorized integration.
- Records the dependency order Xiwei → Guanlan → Lieying → Zhiyin → Zhibi → Shouheng → Feishu → Fupan.
- Prevents a Draft PR from becoming Ready or mergeable until the Agent reaches file complete and persistence parity complete.

- [x] **Step 1: Add a conformance card for each remaining Agent**

Each card names the three Skill IDs, exact upstream file artifact schemas, portable domain outputs, PostgreSQL parity repository, completed/needs-review/stopped/failed fixtures, one upstream-to-downstream composition fixture, and explicit production-activation exclusions.

- [x] **Step 2: Verify the cards do not copy shared mechanisms**

Reject any Agent plan that reimplements case parsing, path handling, output commit, replay, registry, or parity. Agent packages own only contracts, pure decisions, domain ports, persistence/provider adapters, and cases.

- [x] **Step 3: Commit the queue update**

```bash
git add docs/qualification-agent-roadmap.md docs/qualification-agent-state.md
git commit -m "docs(agents): sequence portable module conformance"
```

### Task 7: Shared Regression and Delivery

**Files:**
- Modify: `docs/qualification-agent-roadmap.md`
- Modify: `docs/qualification-agent-state.md`
- Modify: `AGENTS.md`

**Interfaces:**
- Records portable runtime as shared infrastructure, not as completion of any Agent.
- Defines the reusable acceptance line for the remaining seven Agents.
- Adds the file-run command and canonical Node 24/npm 11 runtime requirement to project guidance so the new interface is discoverable and the currently drifted Node 20 note is corrected.

- [x] **Step 1: Run shared verification**

```bash
npm test --workspace @aivoya/contracts
npm test --workspace @aivoya/agent-portable-runtime
npm run typecheck --workspace @aivoya/agent-portable-runtime
npm run lint --workspace @aivoya/agent-portable-runtime
npm run validate --workspace @aivoya/agent-contracts
npm run build --workspaces --if-present
git diff --check
```

- [x] **Step 2: Self-review and independent read-only review**

Verify the full branch diff against the design. A read-only Spark review checks path safety, secret boundaries, replay, semantic parity exclusions, and absence of production activation. Resolve every Critical or Important finding through focused RED→GREEN before delivery.

- [x] **Step 3: Update durable state and commit**

```bash
git add docs/qualification-agent-roadmap.md docs/qualification-agent-state.md
git commit -m "docs(agents): record portable runtime foundation"
```

## Self-Review Checklist

- [x] Every design invariant maps to a concrete task and test.
- [x] No Agent-specific decision appears in the shared runner or file adapters.
- [x] File mode never claims production authorization or replaces PostgreSQL security tests.
- [x] File and database parity excludes only runtime/storage noise, never business semantics.
- [x] Paths, replay, atomic output, secret rejection, and incomplete-write recovery are explicit.
- [x] Xiwei is the first conformance module; the remaining Agents reuse the package rather than copy it.
- [x] No `TODO`, `TBD`, placeholder, production registration, UI, dispatcher, Memory, knowledge-base, or send scope is introduced.
