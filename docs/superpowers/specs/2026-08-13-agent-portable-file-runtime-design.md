# Agent Portable File Runtime Design

**Date:** 2026-08-13
**Status:** Implementation in progress; portable contracts and file adapters complete
**Branch:** `codex/agents-runtime-foundation-20260813`

## Objective

Give every Aivoya Agent a portable, file-driven execution surface while preserving one business implementation. A module must be runnable from a synthetic directory of JSON artifacts and source files before Web UI, Agent-to-Agent dispatch, or production worker registration exists. Later integration replaces file adapters with PostgreSQL, JobRunner, and Provider adapters; it does not rewrite the Agent's contracts or business decisions.

This is an execution and acceptance harness, not a knowledge-base, Memory, vector-retrieval, Radix Cache, UI, orchestration, or production-activation framework.

## Invariants

1. **One contract:** file and database modes parse the same versioned Agent input, result, artifact, evidence, and domain schemas.
2. **One core:** Agent decisions live in provider-neutral `prepare` functions. No business branch checks `fileMode`, database type, queue type, or UI source.
3. **Adapters only:** file, PostgreSQL, Provider, and Job adapters implement narrow ports around the same core.
4. **No fake authority:** a file case carries synthetic provenance for deterministic execution, but it never proves authentication, tenant membership, a claimed BackgroundJob, or production authorization.
5. **Portable output:** every run produces bounded, secret-free, content-addressed files that another module or future integration can validate without importing implementation internals.
6. **Parity is executable:** the same golden case must produce the same normalized domain objects, artifact native fingerprints, evidence closure, status, and handoff intent through file and PostgreSQL adapters. Runtime IDs and telemetry timestamps are excluded from semantic parity.
7. **No hidden I/O:** clocks, IDs, Providers, source readers, artifact readers, and writers are explicit ports. Network access is disabled unless a case explicitly selects an authorized Provider adapter.

## Architecture

```mermaid
flowchart LR
  Case["Portable case directory"] --> FilePorts["File adapters"]
  DB["PostgreSQL + Job claim"] --> DbPorts["Database adapters"]
  Fixtures["Provider fixtures / local source files"] --> ProviderPorts["Provider ports"]
  FilePorts --> Core["Agent module prepare core"]
  DbPorts --> Core
  ProviderPorts --> Core
  Core --> Prepared["Prepared result + artifacts + domain mutations"]
  Prepared --> FileCommit["Atomic file commit"]
  Prepared --> DbCommit["Atomic PostgreSQL commit"]
  FileCommit --> Parity["Golden parity verifier"]
  DbCommit --> Parity
```

The portable runner and database runtime meet at `PreparedAgentExecution`. The core computes this value; commit adapters only validate and persist it. Provider work may happen before `prepare`, but its normalized output is an explicit versioned artifact and can be replaced by a fixture in file mode.

## Shared Module Boundary

The shared package exposes a provider-neutral interface equivalent to:

```ts
interface PortableAgentModule {
  readonly agentId: AgentId
  readonly moduleVersion: string
  readonly skillIds: readonly AgentSkillId[]
  prepare(
    context: PortableExecutionContext,
    input: AgentSkillInput,
    ports: PortableReadPorts,
  ): Promise<PreparedAgentExecution>
}
```

`PortableExecutionContext` contains the same normalized tenant, actor, request, correlation, `asOf`, profile version/fingerprint, Run, and Skill identities used by Foundation contracts. In file mode these values are synthetic test data. In database mode they are reconstructed from persisted Run/Skill rows and claimed-job provenance; job payload values never become authority.

`PortableReadPorts` resolve exact immutable references by full identity: artifact ID, type, schema version, artifact version, native fingerprint, tenant, and product/entity binding where applicable. Ports never return raw Provider responses, prompts, credentials, authorization headers, or unbounded source bytes.

`PreparedAgentExecution` contains:

- the exact tenant identity that anchors every projected evidence reference;
- one validated Foundation `AgentSkillResult`;
- zero or more typed secondary Agent artifacts;
- zero or more typed, module-owned domain mutations;
- normalized evidence projections and exact lineage references;
- no persistence handles, SQL, filesystem paths, Provider payloads, secrets, or dispatched handoffs.

The result status controls mutations: `completed` may contain the canonical mutations owned by that Skill; `needs_review`, `stopped`, and `failed` contain none. Commit adapters reject any violation instead of filtering it silently.

## Portable Case Format

Each case is a self-contained directory:

```text
case/
  case.json
  input.json
  artifacts/
    <artifact-id>.json
  evidence/
    <evidence-id>.json
  sources/
    <bounded source files>
  providers/
    <named deterministic fixture responses>
```

`case.json` uses `agent-portable-case/1` and contains:

- `caseId`, `agentId`, `skillId`, and module/contract versions;
- the synthetic execution context and explicit `asOf`;
- relative paths to the input and available artifact/evidence/source indexes;
- the exact Provider fixture adapters allowed for this case;
- an output identity and idempotency fingerprint, never a plaintext production credential.

Paths must be normalized relative paths beneath the case root. Absolute paths, parent traversal, symlink escape, duplicate logical IDs, and case-insensitive path collisions are rejected.

All referenced JSON is strict, size-bounded, UTF-8, and validated before the module runs. Artifact filenames are storage details; identity always comes from validated content and must match the manifest entry.

The complete JSON graph shares one aggregate 1 MiB UTF-8 budget. Source files use a separate declared-size and SHA-256 boundary, are validated when the case opens, and are read lazily through the source port so a snapshot does not retain every source byte in memory. Artifact entries carry both their domain-native fingerprint and a canonical content fingerprint; evidence entries carry a canonical content fingerprint. The reader verifies both content hashes and artifact-to-evidence closure before exposing ports.

## Portable Output Format

The runner writes to a separate output directory:

```text
output/
  run.json
  result.json
  artifacts/
    <artifact-id>.json
  domain/
    <domain-type>/<identity>.json
  evidence/
    <evidence-id>.json
```

`run.json` uses `agent-portable-run/1` and records the tenant, output identity, output idempotency fingerprint, exact input fingerprint, module version, semantic output fingerprint, status, relative output paths, source lineage, and replay identity. The input fingerprint binds the normalized case semantics—including artifact native/content fingerprints, evidence, source, and Provider-fixture identities—while excluding storage paths. The idempotency fingerprint binds the declared output slot; the semantic fingerprint binds normalized prepared output while excluding non-semantic telemetry such as duration and tool-call count. These are distinct values rather than aliases. It does not include raw prompts, Provider responses, secrets, or unstable absolute paths.

Writes use a sibling temporary directory followed by an atomic rename. The emitted and replayed output JSON graph has a fixed 2 MiB aggregate ceiling in addition to the 1 MiB per-document contract limit, and replay validation reads files sequentially. An exact replay validates the existing semantic fingerprint and returns it without rewriting history. Reusing the same case/output identity with different normalized input or lineage is a conflict. Cleanup is limited to the runner-owned temporary directory; existing user data is never recursively deleted.

## File and Database Parity

Every Agent supplies golden cases for each Skill and all four terminal statuses. The parity verifier compares:

- normalized `status`, `skillId`, `data`, `evidenceRefs`, and `nextHandoffs`;
- typed artifact canonical content and native fingerprints;
- module-owned domain objects before persistence;
- evidence IDs, tenant scope, roles, and closure;
- predecessor/source lineage and model/profile/contract versions.

It intentionally ignores generated database UUIDs, storage paths, transaction timestamps, duration, tool-call counts, queue attempt numbers, and Provider acceptance IDs unless they are declared business inputs. Any semantic difference is a test failure. File tests cannot replace PostgreSQL RLS, ACL, transaction, concurrency, or claim-provenance tests; they prove module behavior and composition portability only.

## Provider and Source Strategy

Portable cases default to deterministic fixtures. A module may also expose an explicit local-source adapter, for example a bounded product document under `sources/`. The adapter returns the same normalized provider-neutral value used by database execution. Live Provider adapters are separate, opt-in, and never selected by a checked-in case.

Provider-specific request/response bodies stop at the adapter boundary. Only strict normalized observations, candidate facts, send receipts, or outcome events may enter prepared artifacts. This keeps future Provider replacement from changing the Agent core.

## Composition Contract

Agents remain independently runnable. Later pipeline assembly exchanges only exported artifact files or their PostgreSQL identities. A downstream module validates the upstream artifact's type, schema version, version, fingerprint, tenant, and entity binding through its own reader port. No module imports another Agent's persistence adapter or relies on another Agent process being online.

The `nextHandoffs` field remains validated intent. The portable runner does not dispatch it. A future orchestrator may map a produced artifact identity into another module's case/input, but that does not alter either module core.

## Xiwei as the First Conformance Module

Xiwei proves the boundary with checked-in synthetic cases for:

1. product source plus Provider fixture to cited evidence bundle;
2. evidence bundle to completed V2.2 profile preparation;
3. one-to-twenty evidence bundles plus exact predecessor to refresh proposal/profile/diff;
4. `needs_review`, `stopped`, and sanitized `failed` outputs with no domain mutation.

The Xiwei file adapter serializes the prepared profile object under `domain/product-qualification-profile/`. The PostgreSQL adapter passes that same prepared object to `ProductQualificationProfileIngestionService`. There is no second profile-building implementation.

## Eight-Agent Conformance Sequence

Xiwei is the first proof, not the only portable module. Every Agent must cross the same gates before its Draft PR can become Ready:

1. **Core complete:** all three Skills use strict versioned contracts and one provider-neutral `prepare` implementation.
2. **File complete:** synthetic file cases cover completed, needs-review, stopped, failed, replay, conflict, and at least one upstream-to-downstream artifact handoff.
3. **Persistence parity complete:** the same cases pass through the Agent's PostgreSQL adapter with identical prepared semantics.
4. **Integration ready:** worker, Provider, API, UI, or dispatcher registration remains a separate approval boundary. A module can be complete without being production-activated.

The delivery order follows artifact dependencies:

| Order | Agent | File input boundary | Portable output boundary | PostgreSQL parity target |
| --- | --- | --- | --- | --- |
| 1 | Xiwei | product sources, extraction fixtures, evidence, predecessor profile | product evidence, product profile, refresh proposal/diff | product qualification profile ingestion |
| 2 | Guanlan | product profile and normalized market evidence | market brief, buyer search strategy, market-signal proposal | immutable market/search artifacts |
| 3 | Lieying | executable search strategy and Provider fixtures | candidates, verified companies, enriched contacts | discovery request/run/candidate/evidence stores |
| 4 | Zhiyin | profile, company, contacts, signals, evidence, model version | score, qualification decision, value hypothesis | immutable qualification snapshots |
| 5 | Zhibi | qualification/value hypothesis, recipient/conversation, approved evidence | outreach draft, inbox reply draft, content revision | immutable content/version records |
| 6 | Shouheng | draft, claims evidence, qualification/contact/channel state | claim report, preflight, human-review request | canonical review/preflight records |
| 7 | Feishu | approved review subject, schedule, channel fixture events | scheduled jobs, send receipt, channel-risk state | send job/attempt and normalized channel outcome records |
| 8 | Fupan | normalized interaction events and immutable lineage | classified outcome, attribution, recalibration proposal | outcome/lineage/recalibration records |

Each row consumes only validated artifact files or equivalent PostgreSQL identities. No downstream module imports an upstream Agent's storage adapter. A Draft PR may exist before these gates for backup and review, but it remains non-mergeable until its module reaches file complete and persistence parity complete.

## Testing and Acceptance

- strict case/run schema tests, UTF-8 size limits, recursive secret rejection, path traversal and symlink escape;
- atomic file commit, exact replay, changed-input conflict, partial-write recovery, and deterministic ordering;
- module-registry rejection of unknown Agent/Skill and wrong Agent-to-Skill ownership;
- golden file execution for completed, needs-review, stopped, and failed;
- file-versus-PostgreSQL semantic parity for every implemented Agent Skill;
- proof that no production/default worker registry, API, UI, CRM, campaign, send, Memory, knowledge-base, or handoff dispatcher is activated;
- full package typecheck, lint, unit/integration tests, schema validation, and `git diff --check`.

## Completion Criteria

- One shared portable-runtime package and one explicit CLI/harness serve all eight Agents.
- Adding an Agent requires only its contracts, pure module core, port adapters, and cases; it does not copy runner, replay, path-safety, serialization, or parity logic.
- Xiwei runs from file data and through PostgreSQL with identical semantic outputs.
- The remaining seven Agents each pass the same four conformance gates in dependency order; no module is marked Ready or merged while only partially complete.
- File output can be passed to a downstream module after schema/fingerprint validation without database access or process-to-process communication.
- Database integration later replaces adapters only; no accepted Agent business algorithm is rewritten.
