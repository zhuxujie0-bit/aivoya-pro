# DISCOVERY-002 Provider-Neutral Shadow Adapters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans task-by-task.

**Goal:** Normalize recorded ImportYeti and Outscraper/Google Maps provider responses into DISCOVERY-001 raw evidence and canonical candidate-company snapshots while preserving legacy search-route behavior.

**Architecture:** Two pure server-side adapters receive a caller-built canonical discovery run, tenant scope, payload, retrieval time, and source confidence. Each emits raw discovery evidence, candidate snapshots, and explicit warnings; neither fetches, persists, scores, nor mutates a route. A narrow shadow bridge invokes adapters after successful legacy provider responses and discards/records no public result until DISCOVERY-003 persistence exists.

**Constraints:** No UI/API response, CRM, lead, campaign, qualification, send, or provider-request behavior changes. No fabricated company facts. ImportYeti aggregates remain raw-only when a candidate identity cannot be supported. Google Maps fields map only when explicitly present. All output uses DISCOVERY-001 builders.

### Task 1: ImportYeti candidate adapter

**Files:** create `apps/worker/src/discovery/importyeti-canonical-candidate-adapter.ts`, test `importyeti-canonical-candidate-adapter.test.ts`.

- [ ] Write failing recorded-payload tests for importer/company candidates, raw payload preservation, exact provider IDs, explicit facts only, aggregate/missing-identity warnings, same-tenant outputs, and order stability.
- [ ] Implement a pure adapter using `createRawDiscoveryEvidence` and `createCanonicalCandidateCompany`; preserve aggregate rows as raw evidence and emit no candidate where company identity facts are insufficient.
- [ ] Run focused tests and existing ImportYeti adapter/provider regressions.

### Task 2: Outscraper candidate adapter

**Files:** create `apps/worker/src/discovery/outscraper-canonical-candidate-adapter.ts`, test `outscraper-canonical-candidate-adapter.test.ts`.

- [ ] Write failing recorded-payload tests for place ID, name, site/domain, phone, address, category, country/state/city, operating evidence, missing-place-ID fallback, contradictory/missing fields, and ordering.
- [ ] Implement a pure adapter using DISCOVERY-001 builders; raw payload remains immutable and values not present stay absent/UNKNOWN.
- [ ] Run focused tests and relevant Outscraper search/verification regressions.

### Task 3: Shadow bridge

**Files:** create `apps/web/src/server/discovery-canonical-shadow.ts`, test `discovery-canonical-shadow.test.ts`; minimally modify `search-leads-api.ts`.

- [ ] Write a failing test proving a configured successful legacy provider response invokes shadow canonicalization without changing the legacy result, response, persistence calls, or error behavior.
- [ ] Implement a best-effort, in-memory-only bridge behind explicit `BUYER_DISCOVERY_CANONICAL_SHADOW=true`; failures produce internal warnings only and never affect the legacy request.
- [ ] Route ImportYeti and Outscraper payloads to their matching adapter with caller-supplied tenant, time, request fingerprint, and profile/strategy bindings supplied only when available; otherwise do not run shadow and emit no fake defaults.
- [ ] Run focused web tests, legacy search provider tests, typecheck, lint, and diff check.

### Task 4: State and review

- [ ] Add exact validation results and adapter limitations to qualification-agent state/roadmap.
- [ ] Review all touched diffs for vendor payload leakage, fabricated evidence, default tenant use, and runtime behavior changes.
