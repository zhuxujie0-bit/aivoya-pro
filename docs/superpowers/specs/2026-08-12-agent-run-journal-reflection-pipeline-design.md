# Agent Run Journal and Reflection Pipeline Design

## Objective

Add a PostgreSQL-backed, provenance-first execution archive above the frozen Memory Kernel:

`Run Journal -> Run Summary -> Agent Reflection -> ExperienceCandidate -> Generic Projector -> Hindsight`

The Journal records what a long-lived Agent did without storing chain-of-thought. A Summary is a bounded continuity artifact. Reflection is separately gated and may only stage candidates; it can never call `MemoryGateway` directly.

## Frozen boundaries

- Do not change `@aivoya/memory` contracts, routing, admission, persistence, or Hindsight mapping.
- Business PostgreSQL remains the source of truth for products, evidence, events, outputs, and outcomes.
- Dynamic Subagents have an audited run ID but no permanent memory identity.
- Reflection authority comes from the registered Profile Admission Rule, never from an Agent or Adapter.
- No Skill, Prompt, Profile, or scoring-rule mutation is in scope.

## Data model

`agent_runs` identifies one execution attempt. Job retries create distinct Runs. It records Agent/Profile/Tuning identity, goal, task/project/entity, chain/parent links, runtime and business states, and archive metadata.

`agent_run_journal_entries` is append-only and ordered by `(run_id, sequence)`. Entries contain bounded safe payloads and typed references. Prompt text, provider responses, chain-of-thought, secrets, and uncontrolled external payloads are forbidden.

`agent_run_context_manifests` captures the exact Context boundary. Every mutable reference carries the strongest available `version`, `resourceVersion`, `contentHash`, and `capturedAt`. Business facts and recalled memories always carry a content hash even when their source model exposes no numeric version.

`agent_run_summaries` stores bounded PHASE or FINAL summaries and their source Journal manifest hash. PHASE summaries support continuity and compaction recovery. FINAL summaries are the default Reflection source.

`agent_reflections` records deterministic eligibility and optional generator execution. `agent_reflection_candidates` stores immutable 0..N candidate drafts. A completed Reflection emits `agent.reflection.completed`; a generic Event Adapter loads the staged candidates and submits them to the existing Generic Projector.

## Controlled references

A Journal reference includes a stable kind and ID plus mutable-state guards when available:

```json
{
  "kind": "knowledge-version",
  "id": "uuid",
  "version": 3,
  "resourceVersion": 7,
  "contentHash": "sha256",
  "capturedAt": "ISO-8601"
}
```

External Tool Results that affect Agent output, Summary, or Reflection must resolve to an existing business entity or first be persisted as a controlled Artifact/Evidence. A bare content hash is insufficient for such a result.

## Summary and Reflection

Summary generation is independent of Reflection. A deterministic Summary builder always produces a bounded fallback from the Journal. An optional model may enrich only schema-bounded action, exception, and future-attention fields.

The V1 deterministic Reflection Eligibility Gate admits only:

- failed, blocked, or partial Runs;
- completed Runs later linked to an authoritative human knowledge correction;
- PHASE summaries carrying a major-event marker.

An ordinary successful Run receives a Summary and `NOT_ELIGIBLE`; no Reflection model is invoked. FINAL summaries are the default Reflection source. PHASE Reflection requires `majorEvent=true` and a stable Event or Outcome reference.

Terminal status and eligibility signals are first written to the immutable `RUN_TERMINATED` Journal entry. Retries and crash recovery reload that persisted value; caller-supplied retry arguments cannot change the original Reflection decision. V1 does not expose unverified success-side signal flags. A human correction instead creates a strict `agent.run.signal_authorized` Event in the same business transaction as the `HUMAN_REVISED` KnowledgeVersion. That version must point to the exact source Agent Run.

## Crash recovery

Terminal Runs missing a FINAL Summary or final Reflection receipt are claimed asynchronously. Claims use a five-minute database lease and compare-and-set update so concurrent Workers cannot process the same Run. Failed recovery releases its lease and applies bounded exponential backoff. The scan assigns a per-tenant quota and rotates its starting tenant between ticks, preventing one noisy tenant from monopolizing a small batch. A failure scanning one tenant does not block the others.

The recovery scan also closes the narrow crash window after business commit but before Run termination. It may deterministically reconcile a Xiwei `RUNNING` Run to `SUCCEEDED/SUCCESS` only when the same job generation eventually reached `SUCCEEDED` and at least one committed KnowledgeVersion points to that exact source Run. This deliberately covers a hard exit before the original JobAttempt success row was written. The reconstructed terminal Journal entry uses one bounded Product aggregate reference whose hash includes the source Run and committed-version count, so even a legal 1,000-entry extraction remains within Journal limits; no model inference is involved.

Post-terminal authorization Events have an independent receipt ledger. The scanner materializes one receipt per tenant/Event/Agent as soon as the Event appears, including while the Run is still `RUNNING`. The receipt freezes actor, resource version, occurrence time, payload, and payload hash; claiming waits for a terminal Run and no longer depends on the short replay TTL of `system_events`. The scanner applies a per-tenant batch quota with a rotating start tenant, claims with `FOR UPDATE SKIP LOCKED`, and records retry/backoff state. Completed receipts are excluded before batching; after five failures a receipt becomes `DEAD`, so a poison Event cannot starve newer signals. The signal Reflection key is `signal:<eventId>`, independent of the original FINAL eligibility receipt.

## Retention and archive

Journal entries are logically append-only while live. FINAL Summary, Reflection receipts, Experience provenance, and business outcomes remain in PostgreSQL. Old terminal Run Journals may later be exported as a canonical, checksummed object-store archive. Only after archive verification may entry payload rows be pruned. `agent_runs` retains archive object identity, SHA-256, byte count, and archival timestamp so the original journal remains recoverable and verifiable.

## Xiwei first slice

Product parsing creates a Xiwei Run per job attempt, records input references, captures the Context Manifest, records structured output references or a safe failure, and closes the Run. A failed evidence-validation Run is eligible for Reflection. Xiwei's Reflection generator may stage a reusable evidence-grounding failure lesson backed by a FINAL Run Summary reference. The registered `run-journal-evidence` authority validates that reference against the source Reflection Event before the Generic Projector can write an Experience.

Knowledge extraction writes the exact Xiwei `sourceAgentRunId` onto each generated KnowledgeVersion. A later human revision commits the business change and a pending authorization Event transactionally, even if asynchronous Run closure has not completed yet. The signal scanner waits for a terminal Run, while recovery can reconcile the narrowly interrupted Run from committed business/job facts. Signal Reflection and Hindsight failure can never roll back the revision.

The E2E proves:

1. a failed Xiwei Run produces Journal and FINAL Summary;
2. the deterministic gate invokes Reflection for that important failure;
3. a staged candidate passes Profile/Authority/Projector;
4. the next product task recalls the Experience;
5. the recalled guidance changes the structured processing path while current product Evidence remains authoritative.
