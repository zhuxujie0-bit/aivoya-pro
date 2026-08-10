# DISCOVERY-001 Canonical Candidate-Company Contract Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add deterministic, tenant-safe, provider-neutral contracts for immutable buyer-discovery runs and canonical candidate-company snapshots.

**Architecture:** `@aivoya/contracts` owns strict Zod schemas. `@aivoya/buyer-qualification` owns pure builders, canonicalization, evidence-ownership checks, and SHA-256 fingerprints. This slice is domain-only: no persistence, provider call, HTTP request, lead mutation, scoring, or UI change.

**Tech Stack:** TypeScript, Zod v4, Vitest, Node `crypto`.

## Global Constraints

- Reuse Qualification V2.1 fact states and Qualification V2 evidence descriptors.
- `UNKNOWN` remains distinct from explicit `false`.
- Raw provider payloads remain separate from canonical candidate facts.
- All cited evidence must resolve to the candidate tenant.
- Set-like values are sorted/deduplicated before fingerprinting; opaque JSON arrays retain order.
- Contradictions remain visible; this contract never decides a global company merge.
- Existing search, CRM, campaign, and sending behavior remains unchanged.

---

### Task 1: Public discovery contracts

**Files:**

- Create: `packages/contracts/src/candidate-company.ts`
- Create: `packages/contracts/src/__tests__/candidate-company-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`

**Interfaces:**

- Produces `rawDiscoveryEvidenceSchema`, `discoveryRunDefinitionSchema`, `candidateCompanyProviderIdentitySchema`, `candidateCompanyFactSchema`, and `canonicalCandidateCompanySchema`.
- The canonical candidate is an immutable discovery-time evidence snapshot, not the legacy mutable `Company` or `Lead`.

- [ ] Write failing tests proving the schemas preserve observed `false` separately from `UNKNOWN`, reject observed facts without evidence, reject a contradiction with fewer than two evidence references, and reject raw payload fields on canonical candidates.
- [ ] Run `npm test --workspace @aivoya/contracts -- --run src/__tests__/candidate-company-contracts.test.ts` and verify failure because the contract does not exist.
- [ ] Implement strict schemas with these identities:

```ts
rawDiscoveryEvidence: 'discovery-evidence/raw-v1'
discoveryRun: 'buyer-discovery/run-v1'
candidateCompany: 'candidate-company/v1'
rawEvidenceId: /^raw-discovery:[a-f0-9]{64}$/
runId: /^discovery-run:[a-f0-9]{64}$/
candidateId: /^candidate-company:[a-f0-9]{64}$/
```

- [ ] Require product-profile and search-strategy version/fingerprint bindings on a discovery run, provider request identities, provider company/listing/trade-buyer identities, atomic company facts, conflicts, provenance, and warnings.
- [ ] Export the contracts and rerun the focused contract tests.

### Task 2: Pure canonical builders

**Files:**

- Create: `packages/buyer-qualification/src/canonical-candidate-company.ts`
- Create: `packages/buyer-qualification/src/canonical-candidate-company.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

**Interfaces:**

- Produces `createRawDiscoveryEvidence(input)`, `createDiscoveryRunDefinition(input)`, and `createCanonicalCandidateCompany(input)`.
- Inputs include tenant-scoped Qualification V2 evidence descriptors. Outputs are parsed public contracts.

- [ ] Write failing tests proving reordered provider identities, facts, conflicts, evidence descriptors, and warnings yield byte-identical output.
- [ ] Write failing tests proving unresolved and cross-tenant evidence are rejected before a canonical candidate is created.
- [ ] Run `npm test --workspace @aivoya/buyer-qualification -- --run src/canonical-candidate-company.test.ts` and verify failure because the builder does not exist.
- [ ] Implement pure canonicalization: trim strings, preserve false values, deduplicate/sort set-like collections, retain opaque JSON array order, calculate SHA-256 canonical JSON fingerprints, and validate every referenced evidence descriptor.
- [ ] Ensure inferred facts require deterministic derivation metadata, contradictions retain all references, and no wall-clock time is used.
- [ ] Export builders and rerun the focused tests.

### Task 3: Adversarial semantics and regression validation

**Files:**

- Modify: `packages/contracts/src/__tests__/candidate-company-contracts.test.ts`
- Modify: `packages/buyer-qualification/src/canonical-candidate-company.test.ts`

- [ ] Add cases for raw-payload preservation, provider identity provenance, stale metadata, an optional resolved-company pointer without an automatic merge, semantic fingerprint change on material fact changes, and discovery-run stability under request ordering changes.
- [ ] Run focused tests:

```bash
npm test --workspace @aivoya/contracts -- --run src/__tests__/candidate-company-contracts.test.ts
npm test --workspace @aivoya/buyer-qualification -- --run src/canonical-candidate-company.test.ts src/canonical-trade-evidence.test.ts
```

- [ ] Run static validation:

```bash
npm run typecheck --workspace @aivoya/contracts
npm run typecheck --workspace @aivoya/buyer-qualification
npm run lint --workspace @aivoya/contracts
npm run lint --workspace @aivoya/buyer-qualification
git diff --check
```

### Task 4: Durable project state

**Files:**

- Modify: `docs/qualification-agent-roadmap.md`
- Modify: `docs/qualification-agent-state.md`

- [ ] Add a Buyer Discovery section, mark `DISCOVERY-001` as `PASSED` only after Tasks 1–3 pass, and add `DISCOVERY-002` through `DISCOVERY-005` as not started with their dependencies.
- [ ] Record exact validation results, the pure/no-side-effect boundary, and `DISCOVERY-002` as the next eligible discovery task.
- [ ] Self-review with `git diff --check`, `git status --short`, and a focused diff over contracts, domain builders, tests, and state docs.
