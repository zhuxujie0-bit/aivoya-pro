# VALUE-001 Opportunity Value Ranges Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task in the current worktree.

**Goal:** Add a pure, versioned, tenant-scoped model for evidence-supported ranges covering annual category demand, probable order size, repeat-purchase frequency, and seller-addressable share without manufacturing point estimates.

**Architecture:** Shared Zod contracts define strict range semantics and preserve `OBSERVED`, `INFERRED`, `UNKNOWN`, `CONTRADICTED`, `STALE`, and `NOT_APPLICABLE`. A pure resolver validates structured evidence ownership and caller-time cutoffs, intersects compatible active intervals conservatively, exposes incompatible or disjoint evidence as contradictions, and returns deterministic fingerprints, warnings, and evidence gaps. It is not wired into qualification, persistence, routes, UI, campaigns, CRM, or sending.

**Tech Stack:** TypeScript, Zod, Vitest, Node `crypto`, existing `@aivoya/contracts` and `@aivoya/buyer-qualification` packages.

## Global Constraints

- No LLM, provider call, persistence, production scoring, UI, campaign, CRM, lifecycle, or send behavior.
- Caller-supplied `evaluatedAt` is the only clock.
- `UNKNOWN` remains distinct from a known zero range.
- Monetary ranges require a single explicit ISO currency; no currency conversion.
- Quantity and frequency ranges require explicit units; seller-addressable share is a 0–1 ratio.
- Every known bound requires structured, same-tenant evidence; inferred bounds also require deterministic derivation metadata.
- The output contains lower/upper bounds only and never emits an unsupported point estimate.

---

### Task 1: Shared range contract

**Files:**
- Create: `packages/contracts/src/opportunity-value.ts`
- Create: `packages/contracts/src/__tests__/opportunity-value-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`

**Interfaces:**
- Produces `opportunityValueResultSchema`, `OpportunityValueResult`, `OpportunityValueRange`, and the four fixed metric keys.

- [ ] Write failing contract tests for known zero vs UNKNOWN, inferred derivation requirements, range ordering, ratio bounds, monetary currency, and absence of point-estimate fields.
- [ ] Run the focused contracts test and confirm failure because the module/export does not exist.
- [ ] Implement the strict versioned schemas and export them.
- [ ] Run focused contracts tests, build, typecheck, and lint.

### Task 2: Pure evidence-supported range resolver

**Files:**
- Create: `packages/buyer-qualification/src/opportunity-value.ts`
- Create: `packages/buyer-qualification/src/opportunity-value.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

**Interfaces:**
- Consumes explicit metric assertions and structured evidence references through `resolveOpportunityValueRanges(input)`.
- Produces a deterministic `OpportunityValueResult` with per-metric ranges, evidence gaps, warnings, model/input fingerprints, and no persistence or execution side effects.

- [ ] Write failing tests for complete four-metric input, sparse UNKNOWN output, compatible interval intersection, contradiction, stale evidence, NOT_APPLICABLE, known zero, tenant/unstructured/future rejection, currency/basis mismatch, deterministic ordering, and evidence-metadata fingerprint changes.
- [ ] Run the focused buyer-qualification test and confirm failure because the resolver does not exist.
- [ ] Implement normalization, ownership validation, conservative interval resolution, semantic states, confidence, canonicalization, and fingerprints.
- [ ] Run focused buyer-qualification tests, typecheck, and lint.

### Task 3: Regression validation and durable state

**Files:**
- Modify: `docs/qualification-agent-roadmap.md`
- Modify: `docs/qualification-agent-state.md`

- [ ] Run complete contracts and buyer-qualification test suites.
- [ ] Run touched package builds/typechecks/lint and `git diff --check`.
- [ ] Self-review for unsupported precision, hidden UNKNOWN-to-zero conversions, tenant leakage, current-time use, output activation, and fingerprint instability; fix any defects with failing tests first.
- [ ] Record exact validation results, architectural decisions, limitations, and advance the roadmap to VALUE-002.
