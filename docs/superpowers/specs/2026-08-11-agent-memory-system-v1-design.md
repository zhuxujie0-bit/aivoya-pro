# Agent Memory System V1 Design

## Goal

Build one long-term memory substrate for eight long-lived agents and dynamically created subagents. Business PostgreSQL remains the source of truth for products, customers, evidence, events, jobs, and outcomes. Hindsight stores only agent experiences and Hindsight-derived observations or mental models.

## Boundaries

- Agents consume memory only through `MemoryGateway`.
- No application package may call Hindsight or query memory tables directly.
- V1 exposes `recordExperience`, `recall`, `buildContext`, `invalidate`, and `feedback`.
- V1 does not modify skills, prompts, scoring rules, or agent code.
- V1 does not add Graphiti, Mem0, or another memory engine.
- Raw execution traces and routine successful steps are not durable memory.

## Reused platform capabilities

- Prisma 7 and PostgreSQL 16 are the product data store.
- `withTenantTransaction` supplies trusted tenant, actor, and request settings to PostgreSQL RLS.
- Knowledge versions and evidence excerpts provide source-backed product facts.
- Background jobs, outbox delivery, active-tenant enumeration, and worker loops provide a future durable scheduling path.
- Audit and system-event patterns define append-only operational records.

## Memory layers

1. Working Memory is request-local input owned by the agent runtime. It is never persisted automatically.
2. Experience Memory is explicitly admitted through `recordExperience` when it is a human correction, real outcome, important success or failure, anomaly, or high-value decision.
3. Learned Memory is Hindsight observation output produced during consolidation. Recall prefers observations over their source facts to avoid duplicate context.

Dynamic subagents cannot call `recordExperience`. They receive a `ContextPack` from their parent. A long-lived parent may later record a distilled experience and cite the subagent task as its source.

## Isolation and bank routing

Every Gateway call carries an immutable `MemoryAccessContext` containing `tenantId`, `agentId`, actor kind, and request identity. Bank IDs are opaque SHA-256-derived identifiers; raw tenant, agent, and project names are not sent in URLs.

- `TASK` and `AGENT` use a private bank derived from tenant plus long-lived agent. TASK records also carry an exact task tag.
- `PROJECT` uses a shared bank derived from tenant plus project.
- `TENANT` uses a shared bank derived from tenant.
- `GLOBAL` is a reserved, read-only platform bank in V1. Tenant agents may recall curated global memory, but cannot record an experience into it.

The business database stores the bank class, opaque bank ID, owner agent, scope, scope key, external Hindsight unit IDs, and lifecycle state. Repository methods always filter by tenant and enforce the private owner for TASK and AGENT records. Hindsight calls repeat the applicable scope tags as defense in depth.

## PostgreSQL model

`agent_memory_records` is the durable control ledger, not the semantic memory store. It records admission reason, original experience, content hash, scope, bank identity, Hindsight document/unit IDs, lifecycle state, expiry, supersession, and failure state. Exact duplicates are rejected with a scoped unique key.

`agent_memory_feedback` is append-only feedback tied to tenant, recalling agent, bank, remote unit, optional local source record, task, signal, and comment. It supports later evaluation without teaching Hindsight directly in V1.

Both tables are tenant-RLS protected and use the existing application/worker role grants. Private record reads additionally require the owning agent in repository predicates. Cross-bank operations are rejected before an external call.

## Hindsight adapter

Only `HindsightMemoryEngine` knows the HTTP API:

- create/update a bank with observation consolidation enabled;
- retain one admitted experience with a stable `document_id`;
- list generated units for that document so invalidation is addressable;
- recall `experience` and `observation` units with bounded tokens and strict tags;
- soft-invalidate generated units;
- trigger consolidation for relevant observation scopes.

The engine is injected behind a `MemoryEngine` port so unit and PostgreSQL integration tests are deterministic. HTTP contract tests verify paths, bodies, authorization, response validation, timeouts, and safe errors.

## Gateway behavior

### recordExperience

Validate actor and admission reason, route the bank, create or replay a PENDING control record, retain synchronously, discover generated unit IDs, and mark ACTIVE. Failures are marked FAILED with a safe code. If `supersedesMemoryId` is supplied, the prior record is invalidated only after the replacement is active.

### recall

Build the caller's accessible bank set, query only the relevant private/task, project, tenant, and optional global scopes, merge by reciprocal rank, deduplicate text, cap results/tokens, and map remote units back to local source records when possible.

### buildContext

Read source-backed business facts through a `BusinessFactSource`, recall relevant experiences and observations, then allocate a fixed token budget. Facts and memories are ranked and trimmed; no unbounded history is returned. `ContextPack` identifies its tenant, agent, task, project, entity, goal, evidence references, memory provenance, and estimated tokens.

### invalidate and feedback

Invalidation verifies ownership/access, soft-invalidates every remote unit, then marks the control record INVALIDATED. Feedback verifies that the bank is in the caller's accessible bank set and writes an append-only feedback row.

## Consolidation

`MemoryConsolidator` enumerates eligible banks from active control records, archives expired or invalidated records locally, asks Hindsight to consolidate scoped observations, and reports per-bank safe failures. Exact deduplication is enforced during admission; explicit supersession resolves known conflicts; Hindsight performs semantic consolidation and observation extraction.

## End-to-end acceptance

An integration test creates a tenant and long-lived agent context, records an important experience, reconstructs the Gateway as a new task, builds a context pack, and proves that the prior experience is recalled and selected within the context budget. Separate tests prove tenant isolation, private-agent isolation, subagent write denial, global write denial, invalidation exclusion, feedback isolation, and compact context construction.

