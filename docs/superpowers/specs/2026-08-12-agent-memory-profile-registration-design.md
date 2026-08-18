# Agent Memory Profile and Registration Design

## Status

Approved for implementation on 2026-08-12.

This design replaces Agent-specific memory integration in the Worker Runtime with a static, versioned registration contract. It does not change the frozen Memory System V1 protocols, bank derivation, persistence rules, or `MemoryGateway` interface.

## Goals

- Let independently developed long-lived Agents acquire memory by exporting one registration.
- Keep identity, permissions, Evidence authority, and admission decisions static and versioned.
- Keep context budgets, Recall Top-K, and importance thresholds separate so they can move to dynamic configuration later.
- Replace the Xiwei-specific projector with the first ordinary Event Adapter.
- Preserve Tenant isolation, Agent-private isolation, provenance, safe degradation, and bounded ContextPack behavior.
- Keep dynamic Subagents without a permanent memory identity.

## Non-goals

- No database-backed Profile registration or hot reload.
- No changes to `MemoryGateway`, Memory Kernel contracts, Hindsight routing, or Memory System V1 schemas.
- No new integration for Guanlan, Lieying, Zhiyin, Zhibi, Shouheng, Feishu, or Fupan.
- No Graphiti, Mem0, self-evolution, Skill mutation, Prompt mutation, or scoring-rule mutation.
- No arbitrary event predicate DSL or user-provided Evidence Authority implementation.

## Architecture

Each Agent package exports a static `AgentMemoryRegistration`:

```ts
type AgentMemoryRegistration = Readonly<{
  profile: AgentMemoryProfile
  tuning: AgentMemoryRuntimeTuning
  eventAdapters: readonly AgentMemoryEventAdapter[]
}>
```

The Worker assembles all registrations at startup. `AgentMemoryRegistry` validates the complete set, rejects conflicts, computes immutable digests, freezes the resulting snapshot, and exposes lookup-only access to the Runtime and projector.

The three registration parts have deliberately different authority:

- `profile` is the versioned security contract.
- `tuning` contains operational limits that cannot expand Profile permissions.
- `eventAdapters` translate domain Events into untrusted Experience candidates.

Neither Profiles nor Adapters access Hindsight, the Memory database, projection receipts, or `MemoryGateway` directly.

## Static Profile Security Contract

```ts
type AgentMemoryProfile = Readonly<{
  agentId: string
  profileVersion: string
  scopePolicy: Readonly<{
    writableScopes: readonly ('TASK' | 'AGENT' | 'PROJECT' | 'TENANT')[]
    readableScopes: readonly ('TASK' | 'AGENT' | 'PROJECT' | 'TENANT' | 'GLOBAL')[]
  }>
  relevantEntities: readonly Readonly<{
    entityType: string
    operations: readonly ('RECALL' | 'RECORD')[]
  }>[]
  recallPolicy: Readonly<{
    requireEntityMatch: boolean
    allowTaskMemory: boolean
    allowProjectMemory: boolean
    allowTenantMemory: boolean
    allowGlobalMemory: boolean
  }>
  experienceAdmissionPolicy: Readonly<{
    rules: readonly ExperienceAdmissionRule[]
  }>
  evidenceAuthority: Readonly<{
    allowedAuthorities: readonly string[]
  }>
  sharedMemoryPermissions: Readonly<{
    project: 'NONE' | 'READ' | 'READ_WRITE'
    tenant: 'NONE' | 'READ' | 'READ_WRITE'
    global: 'NONE' | 'READ'
  }>
  subagentPolicy: Readonly<{
    mayReceiveBusinessFacts: boolean
    mayReceiveRecalledMemory: boolean
    maxDelegationDepth: number
  }>
}>
```

The Registry enforces these invariants before the Worker starts:

- `agentId` uses a stable, non-empty identifier. `profileVersion` uses
  `<semver>+sha256.<12-hex-prefix>`, where the suffix is computed from the
  canonical security contract excluding `profileVersion`.
- Agent IDs are unique across registrations.
- Profile rule IDs and Adapter IDs are unique within an Agent.
- An Adapter selector is unique within an Agent.
- Each Admission Rule references an Adapter in the same registration.
- Each rule Evidence Authority exists in the Worker-owned authority registry and is allowed by the Profile.
- Rule Scope, Reason, and Entity constraints cannot exceed the Profile.
- Shared memory Scope access agrees with `sharedMemoryPermissions`.
- GLOBAL remains read-only in V1.
- The declared Profile Version digest suffix must match the computed canonical
  Profile digest. Any security-contract change therefore requires an explicit
  `profileVersion` change and cannot silently drift under an old version.
- Registrations and returned snapshots are deeply frozen.

The Registry validates Profile data with a strict runtime Schema even when TypeScript types compile. Invalid, duplicate, incomplete, or conflicting registration prevents Worker startup.

## Runtime Tuning

```ts
type AgentMemoryRuntimeTuning = Readonly<{
  tuningVersion: string
  contextMaxTokens: number
  recallTopK: number
  importanceThreshold: number
  subagentContextMaxTokens: number
  subagentRecallTopK: number
}>
```

Tuning is retrieved through an `AgentMemoryTuningProvider`. V1 uses a static provider backed by the registration. A future dynamic provider can replace it without changing Profile, Runtime, or Adapter contracts.

Tuning can only narrow execution:

- Caller-requested context tokens are capped at `contextMaxTokens`.
- Caller-requested memory items are capped at `recallTopK`.
- Candidates below `importanceThreshold` are ignored.
- Subagent ContextPack is capped by both Subagent tuning and Profile permissions.
- Tuning cannot add a Scope, Entity type, Reason, Evidence Authority, or shared-memory permission.

Every Tuning object has an explicit `tuningVersion`.

## Admission Rules and Evidence Authority

```ts
type ExperienceAdmissionRule = Readonly<{
  admissionRuleId: string
  adapterId: string
  allowedScopes: readonly ('TASK' | 'AGENT' | 'PROJECT' | 'TENANT')[]
  allowedReasons: readonly ExperienceReason[]
  allowedEntityTypes: readonly string[]
  evidence: Readonly<{
    authorityId: string
    requirement: 'REQUIRED' | 'OPTIONAL' | 'FORBIDDEN'
    minimumEvidenceCount?: number
  }>
  transferableGuidance: Readonly<{
    minimumLength: number
    maximumLength: number
  }>
}>
```

Evidence authority is determined only by the matched Profile Admission Rule. Candidates and Adapters cannot select, replace, or weaken it.

Evidence Authority implementations are Worker-owned infrastructure:

```ts
interface EvidenceAuthority {
  readonly authorityId: string
  verify(input: Readonly<{
    tenantId: string
    sourceEventId: string
    entity?: MemoryEntityRef
    evidenceRefs: readonly string[]
  }>): Promise<Readonly<{ status: 'VERIFIED' | 'INVALID'; reason?: string }>>
}
```

An Authority verifies reference format, Tenant ownership, Event or Entity relationship, lifecycle validity, and the rule's minimum count. Agent packages may reference a known Authority ID but cannot register Authority code.

## Event Adapter Contract

```ts
type AgentMemoryEventAdapter = Readonly<{
  adapterId: string
  adapterVersion: string
  selector: Readonly<{
    eventName: string
    aggregateType: string
  }>
  loadCandidates(event: UnifiedSystemEvent): Promise<readonly ExperienceCandidate[]>
}>

type ExperienceCandidate = Readonly<{
  candidateKey: string
  admissionRuleId: string
  scope: 'TASK' | 'AGENT' | 'PROJECT' | 'TENANT'
  reason: ExperienceReason
  transferableGuidance: string
  importance: number
  entity?: MemoryEntityRef
  taskId?: string
  projectId?: string
  outcome?: 'SUCCESS' | 'FAILURE' | 'PARTIAL' | 'UNKNOWN'
  evidenceRefs: readonly string[]
  metadata: Readonly<Record<string, unknown>>
}>
```

Adapters translate a canonical PostgreSQL Event and related business data into zero or more candidates. They do not make security decisions. `candidateKey` must be deterministic from stable domain identifiers and must not contain a random UUID generated for projection.

Returning zero candidates is a successful enumeration. Duplicate `admissionRuleId + candidateKey` pairs in one enumeration fail that Adapter evaluation; the projector writes no ambiguous receipt.

## Projection Receipts and Idempotency

Projection uses two receipt levels.

### Event Evaluation Receipt

Key:

```text
tenantId + sourceEventId + agentId + adapterId + adapterVersion
```

States:

- `PROCESSING`: one Worker owns a lease and is enumerating candidates.
- `ENUMERATED`: candidate enumeration completed, including a zero-candidate result.
- `FAILED`: candidate enumeration failed and may be independently retried.

The Evaluation Receipt proves enumeration completion only. It never implies every Candidate completed.
It stores `candidate_count` and a canonical hash of the sorted
`admissionRuleId + candidateKey` manifest, never candidate guidance or Evidence
content. A retry re-runs the deterministic Adapter, verifies the manifest hash,
and selects only retryable Candidate receipts. A changed manifest under the same
Adapter Version fails closed as `ADAPTER_OUTPUT_DRIFT`.

### Candidate Projection Receipt

Key:

```text
tenantId + sourceEventId + agentId + admissionRuleId + candidateKey
```

States:

- `PROCESSING`: one Worker owns this Candidate lease.
- `COMPLETED`: one Memory record was written or deduplicated.
- `IGNORED`: admission permanently rejected it, with a bounded reason code.
- `FAILED`: Evidence infrastructure or Memory write failed and only this Candidate is retried.

Candidate order does not affect idempotency. A failed Candidate does not block successful or ignored siblings. A later projector tick re-enumerates an already `ENUMERATED` Adapter only to reconstruct deterministic Candidate data, checks the stored manifest, and processes only retryable Candidate receipts without reclassifying completed siblings. The Event source continues surfacing an Event while either its Adapter Evaluation is retryable or one of its Candidate receipts is retryable.

The existing projection table is extended to the Candidate key and Candidate lifecycle. A separate evaluation table stores enumeration lifecycle. These are Runtime control ledgers, not Memory Kernel storage.

## Generic Projector Flow

For each registered Agent and matching Adapter selector:

1. The generic Event source scans canonical PostgreSQL Events for eligible Adapter evaluations or retryable Candidate work.
2. The projector claims the Evaluation Receipt.
3. The Adapter loads zero to many untrusted candidates.
4. The projector rejects duplicate stable Candidate keys and marks enumeration `ENUMERATED`.
5. Each Candidate is claimed and processed independently.
6. The projector resolves the Profile Admission Rule and current Tuning snapshot.
7. Admission checks Scope, Reason, Entity, shared-memory write permission, guidance length, and importance threshold.
8. The Profile-selected Evidence Authority verifies Evidence.
9. Trusted provenance and policy metadata are added by the projector.
10. The projector calls only `MemoryGateway.record_experience()`.
11. The Candidate receipt becomes `COMPLETED`, `IGNORED`, or `FAILED`.
12. Structured telemetry is emitted without Experience or Evidence content.

Trusted metadata added to every admitted Experience:

```ts
{
  memoryProfileVersion: string
  memoryProfileDigest: string
  memoryTuningVersion: string
  memoryImportanceThreshold: number
  memoryAdapterId: string
  memoryAdapterVersion: string
  memoryAdmissionRuleId: string
  memoryCandidateKey: string
  memoryEvidenceAuthorityId: string
  sourceEventId: string
}
```

Candidate metadata cannot overwrite trusted keys. A collision is an admission rejection.

## Recall and Context Preparation

`AgentMemoryRuntime.prepare()` accepts `agentId`, not a business-specific Agent object.

1. Resolve a frozen registration snapshot; reject an unknown Agent.
2. Validate the requested Entity against `relevantEntities` and the Recall policy.
3. Resolve current Tuning and cap caller budgets.
4. Compute permitted Scopes and exact permitted bank IDs from Profile, Tenant, Agent, Project, and Global access.
5. Apply Scope and bank pruning before retrieval.
6. Call the unchanged `MemoryGateway.build_context()` through a Runtime-owned restricted view that prevents disallowed banks from being queried.
7. Apply provenance, Scope, and bank filtering again after retrieval as defense-in-depth.
8. Return a frozen, compact ContextPack and emit telemetry.

Pre-retrieval pruning is mandatory. Post-filtering is not the primary access control and cannot justify querying an unauthorized bank.

The frozen Kernel API cannot express every Profile read combination through
`BuildContextInput` alone. Worker composition therefore constructs a normal
`DefaultMemoryGateway` per registered Profile using shared Kernel dependencies
and a `ProfileScopedMemoryBankRouter` that subclasses the existing generic
router. The scoped router calls the canonical router and removes forbidden
banks and tag groups before `DefaultMemoryGateway` invokes the engine. The
Gateway protocol, default router behavior, bank derivation, repositories, and
engine remain unchanged. The Runtime receives the resulting Gateway from a
lookup provider and never queries Hindsight or the Memory database directly.

Context telemetry contains:

```ts
{
  agentId: string
  profileVersion: string
  profileDigest: string
  tuningVersion: string
  requestedContextTokens: number
  appliedContextTokens: number
  requestedTopK: number
  appliedTopK: number
  recalledCount: number
  admittedToContextCount: number
  filteredByScopeCount: number
  memoryDegraded: boolean
}
```

It contains no Experience body, business fact body, Evidence excerpt, API token, or raw provider error.

## Subagent Policy

A dynamic Subagent receives a temporary `subagentRunId` for audit correlation. This ID is not a Memory Agent identity and never participates in bank derivation.

Subagents:

- do not register a Profile;
- cannot call `prepare()`, Recall, feedback, invalidation, or `record_experience()`;
- never receive a Gateway reference;
- receive only a parent-generated, frozen ContextPack;
- are trimmed by the parent's `subagentPolicy` and Tuning;
- carry `parentAgentId`, `subagentRunId`, and delegation depth only in Runtime telemetry;
- produce normal business Events; only the parent Agent's Profile and Admission Rules may later admit an Experience.

The Runtime rejects delegation beyond `maxDelegationDepth` and rejects missing or reused audit parameters within one delegation request.

## Failure Semantics

- Invalid Schema, duplicate IDs, version/digest conflicts, missing Adapter, or missing Authority: fail Worker startup.
- Unknown Agent at Runtime: throw `AGENT_MEMORY_PROFILE_NOT_REGISTERED`.
- Entity, Scope, or shared-memory permission violation: reject; do not degrade around policy.
- Hindsight Recall unavailable: safely return Working Memory and business facts, emit degraded telemetry, and do not fail the Agent task.
- Adapter load failure: mark only Evaluation `FAILED`; the business Event remains committed.
- Candidate admission failure: mark that Candidate `IGNORED` with a stable reason.
- Evidence Authority temporary failure: mark that Candidate `FAILED` for retry.
- Invalid, cross-Tenant, stale, deleted, or unrelated Evidence: mark that Candidate `IGNORED` and emit security telemetry.
- Hindsight write failure: mark that Candidate `FAILED`; never roll back the business transaction.
- One Candidate failure does not block siblings.
- Telemetry failure never changes Agent execution, enumeration, or Candidate outcome.

## Xiwei Migration

Xiwei remains the first compatibility fixture but loses all dedicated projection infrastructure.

- `CORE_AGENTS.xiwei` is replaced at the memory boundary by a static Xiwei registration.
- `XiweiCorrectionProjector` is deleted after its tests are ported to the generic projector.
- `PrismaXiweiCorrectionProjectionDependencies` is split into:
  - a normal `knowledge.updated` Event Adapter that loads domain facts and returns candidates;
  - a Worker-owned knowledge Evidence Authority;
  - shared Prisma Evaluation and Candidate receipt stores.
- `PrismaHumanCorrectionEventSource` becomes a generic registered-selector Event source.
- `MemoryEventProjectorCoordinator` iterates Registry registrations and matching Adapters without importing any Agent catalog constant.
- The existing Xiwei E2E remains behavior-focused and proves the same correction loop through the generic registration path.

The Xiwei Adapter returns one candidate today, but the generic contract and tests cover zero, one, and multiple candidates.

## Database Changes

An additive migration introduces `agent_memory_event_evaluations` with:

- Tenant, source Event, Agent, Adapter ID, Adapter Version;
- status, attempts, lease owner, lease expiry, failure code;
- candidate count and canonical candidate-manifest hash;
- enumerated timestamp and timestamps;
- unique evaluation key;
- Tenant RLS and Worker-only write policy matching the existing memory control ledger.

`agent_memory_event_projections` becomes Candidate-specific by adding:

- `admission_rule_id`;
- `candidate_key`;
- Profile Version and digest;
- Tuning Version and applied importance threshold;
- Adapter ID and Adapter Version;
- Evidence Authority ID;
- the five-part unique Candidate key.

Existing branch-only Xiwei projection data is test/development data and is migrated to a legacy candidate key only if rows exist. No Hindsight Memory records are rewritten. The Memory record metadata remains the authoritative policy provenance for Recall; receipts provide operational traceability and retry state.

## Testing Matrix

### Registry and Schema

- Accept one valid registration and return a frozen snapshot.
- Reject duplicate Agent IDs, Adapter IDs, selectors, rule IDs, and Candidate keys.
- Reject missing Adapter or Evidence Authority references.
- Reject Profile/Shared Scope contradictions and GLOBAL write.
- Reject same Agent/Profile Version with a different digest.
- Prove Tuning cannot expand Profile permissions.

### Runtime Recall and Context

- Prove unauthorized Tenant, Project, Global, and private banks are not queried.
- Prove post-retrieval filtering rejects a malicious or incorrect Gateway result.
- Cap caller tokens and Top-K by Tuning.
- Reject unknown Agents and irrelevant Entities.
- Preserve safe Hindsight degradation with Profile/Tuning telemetry.
- Include Profile Version, digest, and Tuning Version in every context telemetry record.

### Projector and Admission

- Enumerate zero, one, and multiple candidates.
- Make Candidate order irrelevant.
- Independently complete, ignore, and retry siblings from one Event.
- Never repeat an `ENUMERATED` Adapter solely because one Candidate failed.
- Retry a failed Candidate without rewriting completed siblings.
- Reject duplicate stable Candidate keys.
- Enforce Scope, Reason, Entity, guidance length, shared writes, and importance threshold.
- Prove Evidence Authority comes from the Profile Rule, not the Candidate.
- Reject cross-Tenant, stale, missing, or unrelated Evidence.
- Protect trusted metadata from Candidate overwrite.
- Persist Profile, Tuning, Adapter, Rule, Candidate, Authority, Event, and Evidence provenance.

### Subagents

- Require a temporary `subagentRunId` for audit.
- Prove it does not derive or access a bank.
- Prove no Gateway or write capability reaches a Subagent.
- Enforce parent Profile permissions, budget, and delegation depth.

### Xiwei Compatibility E2E

- First parse produces the baseline behavior.
- Human correction commits its business Event independently.
- Generic Adapter returns a transferable correction candidate.
- Generic projector writes Experience through MemoryGateway.
- Next task recalls that Experience and changes Xiwei's structured decision path.
- Final conclusion cites the second product's Evidence, never the old product value.
- Invalidation removes the behavior influence.
- Real Hindsight controlled-boundary and configured-LLM variants remain opt-in.

### Regression and Boundaries

- Existing Memory System V1 acceptance, isolation, stale/invalid, duplicate, provenance, Context budget, and safe-degradation tests remain green.
- `verify:memory-boundary` proves no Agent or Adapter accesses Hindsight directly.
- A protocol-diff check proves frozen Memory Kernel contracts are unchanged.
- Full Worker unit and integration suites pass.

## Acceptance Criteria

The change is accepted when a synthetic second Agent can gain safe Context preparation and multi-candidate Event projection only by registering a valid Profile, Tuning, and small Event Adapter in tests, without modifying Memory Kernel, Runtime algorithms, or generic projector code. Xiwei's formal E2E must pass through the same generic path.
