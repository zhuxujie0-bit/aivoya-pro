# Xiwei Standalone Agent Runtime Design

**Date:** 2026-08-13
**Status:** Approved for implementation inside the isolated Xiwei worktree
**Branch:** `codex/xiwei-runtime-20260813`
**Base:** `codex/agents-runtime-foundation-20260813` at `d4c42c1`
**Required before portable conformance:** merge Foundation `d393f40` or later without rewriting Xiwei history

## Objective

Implement Xiwei as the first independently runnable Aivoya Agent module. The module must execute all three declared skills—`extract-product-evidence`, `build-product-profile`, and `refresh-product-profile`—against strict versioned contracts, preserve tenant-scoped evidence provenance, and record all four terminal states through the Agent Runtime Foundation.

Xiwei is complete only when a tenant-owned product file can be read through the existing object-storage/document-extractor boundary, converted by a strict structured LLM call into cited product observations, committed as canonical `KnowledgeEvidence`, assembled into the V2.2 fact-state product profile, and either committed atomically or returned as a non-authoritative review proposal.

This slice adds no Web UI, generic Agent-to-Agent dispatcher, production worker registration, CRM/campaign/send mutation, Memory Platform, knowledge-base framework, Radix Cache, self-improvement loop, or live Provider activation.

## Existing Boundaries Reused

- `AgentRunStore` is the run, skill, immutable artifact, evidence projection, telemetry, replay, and four-status journal.
- `ProductQualificationProfileStore` is the authoritative append-only product-profile store. Its V2.2 profile model preserves `OBSERVED`, `INFERRED`, `UNKNOWN`, `CONTRADICTED`, `STALE`, and `NOT_APPLICABLE` as distinct states.
- `KnowledgeStore` is the authoritative source for tenant-owned extracted knowledge and `KnowledgeEvidence` locators.
- `ObjectStorageProvider`, `DocumentExtractorRegistry`, and `LlmProvider.completeStructured` are the existing provider-neutral extraction boundaries.
- `BackgroundJob`, Outbox, JobRunner, and `agent_job_execution_context` remain the reliable execution and trusted worker-provenance path.

The Agent runtime never becomes a second source of truth for product facts. It stores immutable execution receipts and provider-neutral artifact references or safe projections. Canonical business rows remain in PostgreSQL domain tables.

## Approaches Considered

### Reference-first full three-skill runtime — selected

Implement the three skills on Foundation now, while keeping authoritative knowledge and profiles in their current domain stores. Secondary `AgentArtifact` rows contain typed immutable bundles, proposals, diffs, and canonical domain references; each skill's primary artifact remains the complete `skill_result` receipt created by `AgentRunStore.finishSkillRun`.

This preserves existing evidence and profile semantics, avoids a second business-fact database, and still produces a complete standalone Xiwei execution surface.

### Flat legacy profile wrapper — rejected

The legacy Agent JSON schema cannot represent V2.2 fact states, deterministic derivations, contradictions, staleness, evidence roles, or the distinction between structured and unstructured evidence. A lossy down-conversion would make `UNKNOWN` indistinguishable from false or empty and would break historical replay.

The old schema remains a legacy contract for consumers not yet migrated. Xiwei introduces a versioned V2.2 schema and does not silently down-cast it.

### Generic dispatcher first — deferred

A cross-Agent dispatcher is not necessary to make Xiwei independently runnable and would expand the critical path into all eight Agents. Xiwei records `nextHandoffs` only as validated intent. No handoff is dispatched in this slice.

## Architecture

```mermaid
flowchart LR
  Source["Tenant ProductFile + ParseJob"] --> Extract["Xiwei extract service"]
  Extract --> Storage["ObjectStorageProvider read"]
  Storage --> Doc["DocumentExtractorRegistry"]
  Doc --> LLM["Strict LlmProvider observation schema"]
  LLM --> Normalize["Deterministic observation normalization"]
  Normalize --> Knowledge["KnowledgeStore + KnowledgeEvidence"]
  Knowledge --> Bundle["product_evidence_bundle AgentArtifact"]
  Bundle --> Build["build / refresh pure assembler"]
  Build --> Gate{"deterministic review policy"}
  Gate -->|completed| Profile["ProductQualificationProfileStore V2.2"]
  Gate -->|needs_review| Proposal["non-authoritative proposal AgentArtifact"]
  Profile --> Result["skill_result receipt"]
  Proposal --> Result
  Result --> Journal["AgentRun / SkillRun / Artifact / Evidence"]
```

Provider reads and the LLM call happen before the commit transaction. After the provider returns, the worker revalidates the live job claim. Knowledge/profile writes, typed artifacts, evidence projections, the primary skill result, and the final Run status commit in one tenant transaction. A stale claim commits nothing.

## Versioned Contracts

Add `@aivoya/contracts` schemas under `xiwei-runtime/1` and matching Agent JSON Schemas.

### Common identifiers

- Agent ID is exactly `xiwei`.
- Skill IDs are exactly the three registered Xiwei skills.
- `profileVersion` remains an opaque trimmed string of 1–128 characters; it is not forced to SemVer.
- Fingerprints are lowercase SHA-256 hex.
- All caller times use the Foundation RFC 3339 form with an offset and zero to three fractional digits.
- Runtime envelopes retain the Foundation 1 MiB UTF-8 limit and recursive secret/provider-payload rejection.

### Product criteria

The evidence bundle uses the exact V2.2 criterion registry:

```text
identity.canonicalName
identity.aliases
identity.productFamilies
identity.hsCodes
identity.applications
identity.industries
capabilities.certifications
capabilities.materials
capabilities.specifications
capabilities.oem
capabilities.odm
capabilities.privateLabel
capabilities.customization
commercial.minimumOrderQuantity
commercial.viableOrderSize
commercial.annualCapacity
commercial.leadTimeDays
markets.targetCountries
markets.excludedCountries
markets.targetRegions
buyerTargeting.preferredArchetypes
buyerTargeting.acceptableArchetypes
buyerTargeting.excludedArchetypes
disqualifiers.mandatoryCertifications
disqualifiers.unsupportedMarkets
disqualifiers.incompatibleBuyerTypes
disqualifiers.other
```

Criterion-specific parsing rejects wrong value shapes. The LLM never emits authoritative fact states. It emits bounded observations with a criterion, an assertion kind of `VALUE` or `NOT_APPLICABLE`, a criterion-typed value when applicable, reason, confidence, optional observed/expiry instants, and one or more existing segment IDs. Deterministic code converts observations to V2.2 facts:

- no supported observation → `UNKNOWN`;
- compatible directly cited observations → `OBSERVED`;
- incompatible cited observations → `CONTRADICTED` with both evidence sides;
- expired time-bounded evidence → `STALE`;
- `INFERRED` only through an explicit versioned deterministic rule and its input evidence;
- `NOT_APPLICABLE` only from an explicitly cited `NOT_APPLICABLE` assertion, never from absence. The existing V2.2 fact validator is extended compatibly to preserve those evidence references and their confidence/timestamps; legacy not-applicable facts with an empty evidence list remain readable, while Xiwei-produced facts require a non-empty cited closure.

### Extract input and output

`extract-product-evidence` input data contains:

- `productId`, `productFileId`, and `parseJobId` UUIDs;
- `bundleVersion`, an opaque 1–128 character version;
- `extractionSchemaVersion: 'xiwei-product-observations/1'`;
- no object key, provider payload, prompt, credential, or raw source bytes.

The completed secondary artifact has type `product_evidence_bundle`, schema `xiwei-product-evidence-bundle/1`, and contains:

- tenant/product/file/parse identities;
- bundle version and fingerprint;
- the complete criterion-keyed V2.2 fact set;
- knowledge-version IDs and normalized `knowledge_evidence` references;
- source-file SHA-256 and capture/evaluation times;
- explicit unstructured evidence references and warnings.

The primary result refers to that artifact by ID, version, and fingerprint. Completed extraction records `nextHandoffs: ['xiwei/build-product-profile']` as intent only. Missing rights, deleted/unstable files, empty extractable content, or no citable observations stop without domain writes. Retryable storage/LLM failures remain running until JobRunner exhausts retries; non-retryable or exhausted failures finish as `failed` with a sanitized error.

### Build input and output

`build-product-profile` input data contains:

- `productId`;
- exact `evidenceBundleArtifactId`, version, and fingerprint;
- `targetProfileVersion` and `effectiveAt`;
- `reviewPolicy: 'AUTO_COMMIT_IF_UNAMBIGUOUS' | 'PROPOSE_ONLY'`.

The runtime loads the artifact under RLS and additionally validates tenant, product, artifact type/schema, content fingerprint, native fingerprint, and complete evidence closure. It does not trust the caller's reference by ID alone.

`AUTO_COMMIT_IF_UNAMBIGUOUS` completes only when:

- `identity.canonicalName` is directly observed;
- there is no `CONTRADICTED` fact;
- no expired critical identity, capability, commercial, or disqualifier evidence is treated as current;
- every supporting, contradicting, and derivation reference resolves to same-tenant evidence;
- the structured-ingestion V2.2 invariants pass.

`UNKNOWN` remains a first-class gap and is never converted to false or zero. Unknown non-critical fields do not alone reject the profile.

On completed, one transaction appends or replays the canonical profile and writes a `product_qualification_profile_ref` artifact plus the result receipt. On `PROPOSE_ONLY` or a review-gate failure, the transaction writes a `product_profile_proposal` artifact with the safe draft, exact evidence descriptors, review reasons, and source bundle reference; it does not call profile ingestion or advance the domain current version.

### Refresh input and output

`refresh-product-profile` input data contains:

- `productId`;
- exact predecessor profile-version ID, opaque version, profile fingerprint, and semantic fingerprint;
- one to twenty exact evidence-bundle artifact references;
- `targetProfileVersion`, `effectiveAt`, and the same review policy;
- optional approved recalibration artifact reference. Absence remains explicit; no model invents learning evidence.

The pure refresh assembler loads the predecessor and all referenced bundles. It validates every bundle independently, sorts them by exact artifact identity, and computes one overlay without synthesizing a fake combined bundle or using input order as precedence.

The criterion-level overlay is deterministic and fail-closed:

- every bundle must match the same tenant/product, its exact artifact reference, its native fingerprint, and its full evidence closure;
- duplicate artifact identities are rejected; repeated evidence IDs are allowed only when their normalized evidence content is identical;
- Agent JSON Schemas use the Aivoya `x-aivoya-uniqueBy` validator keyword when uniqueness is defined by `artifact_id`, because standard `uniqueItems` compares complete reference objects rather than immutable artifact identity;
- a new `UNKNOWN` never erases a supported predecessor fact;
- an active predecessor fact participates in the same merge as active new facts; stale new evidence cannot replace an active predecessor;
- set-valued facts use canonical union, dedupe, and sort; keyed specifications merge by normalized key and unit, while different values for the same key/unit become `CONTRADICTED`;
- scalar, boolean, range, and other structured facts merge only when canonically equal; incompatible values become `CONTRADICTED` rather than last-writer-wins;
- compatible `OBSERVED` evidence outranks `INFERRED`; incompatible observed/inferred values remain a contradiction;
- `NOT_APPLICABLE` versus an applicable value is a contradiction;
- merged evidence references are unique and sorted, confidence is the minimum supporting confidence, and fact-level observation/expiry time is conservative. If the V2.2 fact shape cannot preserve the meaning of a partial-freshness merge, the decision is `needs_review` rather than a lossy fact;
- an existing hard exclusion is never removed automatically. A target/exclusion overlap or any attempted weakening is `needs_review`.

The refresh proposal is refresh-specific: it always carries `operation: 'refresh-product-profile'`, the required exact predecessor, every source-bundle reference, and the optional approved-recalibration reference. Build proposals use `operation: 'build-product-profile'` and one source-bundle reference. The proposal schema never makes the refresh predecessor optional.

The current approved-recalibration input is only an artifact reference; no typed Fupan recalibration payload exists yet. Xiwei records that exact lineage reference but does not infer or apply a policy change from it. When the reference is present before typed recalibration content is available, refresh returns `needs_review` with `RECALIBRATION_CONTENT_UNAVAILABLE` and performs no canonical write.

The assembler emits a criterion-level semantic diff with `ADDED`, `REMOVED`, `CHANGED`, `CONTRADICTED`, `STALE`, or `UNCHANGED` entries and preserves predecessor identity.

Completed refresh atomically appends/replays a canonical profile version and writes a profile reference plus diff artifact. Needs-review writes the proposal/diff only and never advances the canonical current profile. A missing or changed predecessor, tenant mismatch, duplicate/conflicting bundle identity, weakened hard exclusion, or unrepresentable overlay stops or requests review according to the explicit reason code, always without domain writes.

## Review and Activation Semantics

The four terminal states have one meaning across all three skills:

| Status | Domain write | Agent artifacts | Handoff behavior |
| --- | --- | --- | --- |
| `completed` | Allowed and required when the skill owns a canonical write | Typed secondary artifact plus primary result receipt | Intent may be recorded; never dispatched here |
| `needs_review` | Forbidden | Non-authoritative proposal/diff plus primary result receipt | Empty in this standalone phase |
| `stopped` | Forbidden | Primary result receipt only | Empty |
| `failed` | Forbidden | Sanitized primary result receipt only | Empty |

Xiwei does not reuse `shouheng/open-review-gate`; that contract is tied to immutable outreach action approval. This slice adds no generic product-review table or approval UI. A later corrected or explicitly reviewed input starts a new run; history is never rewritten.

## Persistence and Atomicity

- Every run binds one BackgroundJob and one initial Xiwei SkillRun.
- The standalone submission boundary derives stable internal identities from the tenant, skill, and hashed idempotency identity and returns an existing same-request Run before creating a second job.
- For extraction, the Xiwei BackgroundJob may own the associated `ParseJob`; `KnowledgeStore` remains responsible for evidence rows and source validation.
- `KnowledgeStore` exposes a tenant-scoped read model for the exact versions and evidence created by a parse job. It returns provider-neutral IDs, locators, excerpts/hashes, confidence, and timestamps—never raw provider responses.
- `AgentArtifact.nativeFingerprint` stores the domain bundle/profile/diff fingerprint. `contentFingerprint` remains the Foundation envelope fingerprint. They are distinct and both are replay-checked.
- `ProductQualificationProfileStore.append` remains the only profile commit path. No profile status is invented: the current schema has append-only versions and a current-version pointer, not `proposed/active/retired` lifecycle states.
- An additive ACL-only migration grants `aivoya_worker` the minimum profile-authoring privileges required by that existing store: `SELECT, INSERT, UPDATE` on the mutable current-pointer table and `SELECT, INSERT` on immutable version/assertion/evidence tables. It grants no DELETE and no UPDATE on historical tables, changes no schema or lifecycle, and leaves forced RLS in place.
- The worker is a trusted internal role, but its caller is not treated as authority. Before profile authoring, Xiwei must derive tenant/actor/request/correlation from the claimed BackgroundJob and revalidate generation, attempt, Run, and Skill identity. Tests use the real worker role and prove wrong/stale claims cannot write.
- A completed domain write and its Agent receipt are in the same database transaction. If artifact/evidence/finalization fails, the domain write rolls back.
- Needs-review, stopped, and failed paths never call canonical ingestion.

## Standalone Execution Surface

### Portable file surface

Xiwei also implements the shared `PortableAgentModule` contract from the Agent Portable File Runtime. The same three Skill inputs can be executed from a synthetic case directory containing bounded source files, strict Provider fixtures, upstream artifacts, and normalized evidence. The runner writes the same validated Skill result, typed artifacts, profile/diff domain objects, evidence closure, and fingerprints to an atomic output directory.

The file adapter calls the same extraction normalization, multi-bundle overlay, profile assembly, diff, and prepared-execution functions as the PostgreSQL runtime. It contains no profile-building or refresh business rule. The PostgreSQL adapter persists the prepared domain object; the file adapter serializes it. Golden parity tests compare their prepared semantics before generated database identities and runtime telemetry.

File execution is an acceptance and composition surface only. Synthetic tenant/actor/job identities do not prove authentication, membership, RLS, or a claimed BackgroundJob. The file runner does not dispatch `nextHandoffs`, register Xiwei in production, call a live Provider, or become a second product-profile source of truth.

### Injected job surface

Add job type `agent.xiwei.v1` with a small input containing only `agentRunId` and `skillRunId`. The job result contains `agentRunId`, `skillRunId`, terminal status, and primary artifact ID.

`XiweiAgentProcessor` is constructed through dependency injection and may be supplied to `createProcessorRegistry` in tests or an explicit harness. It is not constructed in `apps/worker/src/main.ts`, is not exposed through an API route, and is absent from the default production registry.

The processor:

1. derives tenant/actor/request/correlation from the claimed BackgroundJob through `AgentRunStore.jobExecutionContext`;
2. loads the immutable SkillRun snapshot and verifies the exact Xiwei skill;
3. executes the selected skill;
4. revalidates the claim before the commit transaction;
5. appends typed artifacts and finishes SkillRun/Run atomically;
6. returns only the compact job result.

The BackgroundJob retry generation reuses the still-running SkillRun. A manual rerun after a terminal result creates a new BackgroundJob, Run, and SkillRun; terminal history is immutable.

## Security and Safety

- All tenant, actor, request, correlation, job generation, and attempt values come from persisted claim provenance, not job input or provider payload.
- Source segments are untrusted data and never become system instructions.
- LLM output is parsed by an exact strict schema, then grounded against known segment IDs.
- Artifact/result JSON rejects recursive credentials, prompts, provider payloads, secret URL queries, non-JSON values, and payloads over 1 MiB UTF-8.
- Evidence IDs are unique, same-tenant, bounded, and closed over the artifact's cited IDs.
- No `.env`, Provider credentials, real tenant data, external send path, or production registration is used in acceptance.
- Provider tests use deterministic fakes. PostgreSQL tests use synthetic tenants and files.

## Testing and Acceptance

### Contracts

- exact 3-skill registry and criterion registry;
- typed value shapes, strict objects, bounds, opaque versions, timestamps, fingerprints, duplicate evidence, secret/provider-payload rejection, and 1 MiB boundaries;
- old flat profile is rejected by the V2.2 Xiwei schema;
- Agent manifest adapters preserve status, evidence, error, and artifact references.

### Pure domain

- every criterion defaults to `UNKNOWN` rather than false/zero;
- observed, contradicted, stale, inferred, and not-applicable semantics;
- incompatible value types and missing evidence fail closed;
- deterministic canonicalization/fingerprints under reordered input;
- one-to-twenty bundle overlays, exact source-bundle lineage, no last-writer-wins, conservative freshness, and hard-exclusion protection;
- refresh proposal requires predecessor and every source bundle; untyped recalibration lineage fails closed to review;
- exact criterion-level refresh diff and predecessor binding;
- review policy separates completed from needs-review without persistence.

### Portable file parity

- completed, needs-review, stopped, and failed cases for all three skills;
- safe case paths, atomic output, exact replay, changed-input conflict, and no live Provider/network access;
- upstream artifact files validate by type/schema/version/fingerprint/tenant/product before use;
- file and PostgreSQL adapters produce identical normalized result data, artifact native fingerprints, evidence closure, profile/diff objects, and lineage;
- no copied extraction, profile, refresh, replay, path, or parity algorithm exists in Xiwei adapters.

### Database and worker

- extraction source ownership, deleted/mismatched file, empty document, ungrounded segment, LLM/provider error mapping;
- KnowledgeEvidence locator/read-back and bundle evidence closure;
- completed build/refresh atomically commit profile plus Agent artifacts;
- needs-review/stopped/failed leave profile current version unchanged;
- idempotent replay, changed-input conflict, crash rollback, stale claim, retry reuse, terminal immutability;
- RLS and cross-tenant artifact/profile/evidence denial under real app/worker roles;
- no secret/raw prompt/provider payload persisted;
- no default/production processor registration.

### Regression gates

- contracts, buyer-qualification, database unit and PostgreSQL integration, worker unit and PostgreSQL integration, and agent-contract validation;
- workspace typecheck, lint, build, Prisma validate/generate, migration drift check, and `git diff --check`;
- no UI, API, CRM, campaign, send, Memory, or production-registration diff.

## Completion Criteria

- All three Xiwei skills are executable through one injected standalone processor and direct test harness.
- All three Xiwei skills are executable from file data through the shared portable runner, and their prepared semantic outputs match PostgreSQL execution.
- A synthetic tenant-owned raw product document can produce canonical KnowledgeEvidence and a strict product-evidence bundle.
- Build and refresh preserve every V2.2 fact state and cannot silently flatten or guess facts.
- Completed writes are atomic with Agent receipts; all non-completed statuses have no canonical profile side effect.
- Replay, tenant isolation, evidence closure, safe errors, and stale-claim behavior pass on PostgreSQL 16.
- Existing package regressions pass with zero open Critical or Important review findings.
- Xiwei remains inactive in production and cannot invoke UI, CRM, campaign, outreach, or send paths.
