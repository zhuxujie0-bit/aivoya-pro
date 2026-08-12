# Market Search Strategy and Feedback Lineage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the generic buyer-search strategy envelope with deterministic, tenant-safe market briefs and search strategies, connect them to discovery execution, and establish append-only feedback lineage without activating autonomous learning.

**Architecture:** `@aivoya/contracts` owns strict public schemas. `@aivoya/buyer-qualification` owns pure canonical builders and fingerprints. The existing web buyer-intelligence/search-leads services remain the provider execution boundary, while durable profile/brief/strategy/discovery references are persisted tenant-scoped. Feedback lineage is read-only and version-bound.

**Tech Stack:** TypeScript, Zod 4, Vitest, Node `crypto`, Prisma 7, SQLite-compatible web repositories, npm workspaces.

## Global Constraints

- Preserve `UNKNOWN` as distinct from confirmed `false`.
- Preserve raw provider payloads separately from canonical market/search artifacts.
- Every artifact binds to tenant, product-profile version, and exact fingerprint.
- Historical artifacts and qualification snapshots are immutable.
- No provider call, UI change, campaign mutation, CRM-stage mutation, sending, or production learning activation is introduced by the domain tasks.
- Agent execution must fail closed on missing, stale, cross-tenant, or mismatched strategy references.
- Reuse existing provider adapters and search-leads persistence; do not create a second buyer directory.
- Do not modify the active Discovery 001 worktree or depend on its uncommitted files.

---

### Task 1: Market brief and search strategy contracts

**Files:**

- Create: `packages/contracts/src/market-search.ts`
- Create: `packages/contracts/src/__tests__/market-search-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`

**Interfaces:**

- Produce `marketBriefSchema`, `buyerSearchStrategySchema`, and `marketSignalChangeProposalSchema`.
- `MarketBrief` binds `tenantId`, `productId`, `productProfileVersion`, and `productProfileFingerprint`.
- `BuyerSearchStrategy` binds the same product identity plus `marketBriefVersion` and `marketBriefFingerprint`.
- Both artifacts include version, fingerprint, evidence references, freshness, assumptions, inclusion/exclusion rules, and provider-neutral query families.

- [x] Write failing tests for strict schemas, tenant/product bindings, version/fingerprint formats, `UNKNOWN` preservation, evidence references, query families, budgets, and rejection of raw provider payloads in canonical artifacts.
- [x] Run `npm test --workspace @aivoya/contracts -- --run src/__tests__/market-search-contracts.test.ts` and verify RED.
- [x] Implement strict Zod schemas with stable schema versions and SHA-256 fingerprints.
- [x] Export the contracts and rerun the focused tests.
- [x] Run `npm run typecheck --workspace @aivoya/contracts` and `npm run lint --workspace @aivoya/contracts`.

### Task 2: Deterministic market/search builders

**Files:**

- Create: `packages/buyer-qualification/src/market-search-strategy.ts`
- Create: `packages/buyer-qualification/src/market-search-strategy.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

**Interfaces:**

- Produce `createMarketBrief(input)`, `createBuyerSearchStrategy(input)`, and `createMarketSignalChangeProposal(input)`.
- Inputs consume `ProductQualificationProfile`, typed evidence descriptors, and provider-neutral market/search drafts.
- Outputs are parsed public contracts from Task 1.

- [x] Write failing tests for deterministic output under reordered set-like inputs, cross-tenant evidence rejection, unresolved evidence rejection, profile fingerprint mismatch, stale evidence warnings, and `UNKNOWN` versus `false`.
- [x] Run `npm test --workspace @aivoya/buyer-qualification -- --run src/market-search-strategy.test.ts` and verify RED.
- [x] Implement trimming, sorted/deduplicated set-like values, opaque-array order preservation, canonical JSON, SHA-256 fingerprints, and no wall-clock/provider calls.
- [x] Export the builders and rerun focused tests.
- [x] Run buyer-qualification typecheck and lint.

### Task 3: Guanlan domain schemas and fixtures

**Files:**

- Modify: `packages/agent-contracts/agents/guanlan/skills/research-target-market/input.schema.json`
- Modify: `packages/agent-contracts/agents/guanlan/skills/research-target-market/output.schema.json`
- Modify: `packages/agent-contracts/agents/guanlan/skills/design-buyer-search/input.schema.json`
- Modify: `packages/agent-contracts/agents/guanlan/skills/design-buyer-search/output.schema.json`
- Modify: `packages/agent-contracts/agents/guanlan/skills/monitor-market-signals/input.schema.json`
- Modify: `packages/agent-contracts/agents/guanlan/skills/monitor-market-signals/output.schema.json`
- Modify: corresponding `fixtures/success.json` and `fixtures/stop.json` files

- [x] Add schema assertions for exact market brief, search strategy, and signal proposal payloads.
- [x] Add success fixtures with tenant/product/version/fingerprint/evidence bindings.
- [x] Add stop fixtures for missing profile, stale evidence, tenant mismatch, and budget overflow.
- [x] Run `npm run validate --workspace @aivoya/agent-contracts` and `npm test --workspace @aivoya/agent-contracts`.

### Task 4: Durable profile-to-strategy persistence

**Files:**

- Inspect and modify only the established tenant-scoped persistence boundary under `apps/web/prisma/schema.prisma` and `apps/web/src/server/search-leads-prisma-repository.ts` as required.
- Create colocated repository tests for market briefs, strategies, immutable versions, and discovery bindings.

- [x] Write failing repository tests for append-only versions, exact reads, tenant isolation, profile/brief/strategy mismatch, idempotent identical writes, and immutable historical reads.
- [x] Implement the smallest schema/repository change that stores market brief and search strategy versions/fingerprints and discovery linkage.
- [x] Verify migration/schema behavior using the repository’s supported database commands.
- [x] Run focused repository tests, typecheck, lint, and `git diff --check`.

### Task 5: Strategy compiler and discovery handoff

**Files:**

- Create: `apps/web/src/server/market-search-strategy-compiler.ts`
- Create: `apps/web/src/server/market-search-strategy-compiler.test.ts`
- Modify narrowly: `apps/web/src/server/buyer-intelligence-api.ts`, `apps/web/src/server/search-leads-api.ts`, and related tests.

- [x] Write failing tests proving a valid strategy compiles to existing provider-neutral search input, preserving inclusion/exclusion terms, HS codes, freshness, budgets, and strategy fingerprint.
- [x] Add failures for stale strategy, profile mismatch, tenant mismatch, missing evidence, and provider-call estimate overflow.
- [x] Implement the compiler and integrate it behind the existing server boundary without browser provider calls or demo fallback for agent execution.
- [x] Run focused web tests, web typecheck, web lint, and relevant provider/search regressions.

### Task 6: Append-only feedback lineage foundation

**Files:**

- Modify: `apps/web/prisma/schema.prisma` with `QualificationFeedbackLineage` and `NormalizedOutcomeEvent` models.
- Create: `apps/web/src/server/qualification-feedback-lineage.ts`
- Create: `apps/web/src/server/qualification-feedback-lineage.test.ts`
- Create: `apps/web/src/server/qualification-feedback-lineage-prisma-repository.ts`
- Create: `apps/web/src/server/qualification-feedback-lineage-prisma-repository.test.ts`

**Interfaces:**

- `QualificationFeedbackLineage` stores tenant, lead, artifact type/id/version/fingerprint, optional parent artifact identity, and immutable JSON metadata.
- `NormalizedOutcomeEvent` stores tenant, lead/contact/campaign linkage, channel, normalized outcome type, provider event identity, confidence, observed time, raw event payload, and evidence references.
- `QualificationFeedbackLineageRepository.appendArtifactLink(link)` is append-only and idempotent by tenant plus artifact identity/fingerprint.
- `QualificationFeedbackLineageRepository.appendOutcome(event)` is append-only and idempotent by tenant plus provider event identity.
- `QualificationFeedbackLineageRepository.listByLead(tenantId, leadId)` returns deterministic chronological lineage.

- [x] Write failing tests for tenant-scoped immutable links, exact artifact version/fingerprint joins, duplicate event idempotency, unresolved-link rejection, and raw-event preservation.
- [x] Add the two append-only Prisma models and the repository methods without changing live scoring, sending, or campaign behavior.
- [x] Add tests for `DELIVERED`, `OPENED`, `CLICKED`, `REPLIED`, `MEETING`, `QUOTE`, `WIN`, `REJECTION`, `BOUNCE`, `UNSUBSCRIBE`, `COMPLAINT`, `NO_RESPONSE`, and `UNKNOWN` outcome types.
- [x] Verify tenant isolation, deterministic ordering, duplicate provider-event handling, and preservation of uncertain classifications.
- [x] Run focused feedback tests and relevant email/LinkedIn/WhatsApp regressions.

### Task 7: Whole-slice verification and state documentation

**Files:**

- Modify: `docs/qualification-agent-roadmap.md`
- Modify: `docs/qualification-agent-state.md`

- [x] Record the new market/search deliverables, exact validation results, and the non-activated feedback boundary.
- [x] Mark the market/search slice passed only after Tasks 1–6 pass.
- [x] Run all focused tests, package typechecks, lint, schema validation, agent-contract validation, and `git diff --check`.
- [x] Perform a final review for tenant isolation, raw/canonical separation, immutable history, no provider calls in pure code, and no UI/production activation changes.
