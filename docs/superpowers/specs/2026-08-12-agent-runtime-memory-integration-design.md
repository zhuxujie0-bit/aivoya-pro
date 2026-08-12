# Agent Runtime Memory Integration Design

## Goal

Connect the unified Agent Runtime to the frozen `MemoryGateway` contract. The first production integration is Xiwei (`xiwei`), Aivoya's product-analysis agent. Its formal end-to-end acceptance must prove this causal chain:

`human correction -> business Event -> Experience -> Hindsight -> new-task Recall -> changed Xiwei decision path -> validation against current Evidence`

After Xiwei passes, integrate Guanlan, Lieying, Zhiyin, Zhibi, Shouheng, Feishu, and Fupan in that order. Each integration must use a real backend execution path. A UI-only or simulated executor does not count as an integrated agent.

## Scope and frozen boundaries

- Do not change the Memory System V1 kernel protocol unless an independently reproducible defect requires it.
- All runtime memory access goes through `MemoryGateway`; Agent code cannot access Hindsight or memory tables.
- PostgreSQL remains the source of truth for products, knowledge versions, Evidence, Events, jobs, and outcomes.
- Hindsight stores transferable Experience and learned observations, never canonical product facts.
- No Graphiti, Mem0, self-evolution, prompt rewriting, skill rewriting, or scoring-rule mutation is added.
- The first implementation increment contains the shared runtime adapter, the correction Event projector, and the real Xiwei path only.

## Stable agent identities

`AgentCatalog` defines the eight long-lived identities used by every runtime and memory call:

| Agent ID | Codename | Responsibility |
| --- | --- | --- |
| `xiwei` | 析微 | Product analysis |
| `guanlan` | 观澜 | Market research |
| `lieying` | 猎影 | Buyer discovery |
| `zhiyin` | 知音 | Value matching |
| `zhibi` | 执笔 | Content generation |
| `shouheng` | 守衡 | Compliance checking |
| `feishu` | 飞书 | Outreach execution |
| `fupan` | 复盘 | Outcome analysis |

These IDs are stable protocol values, not display strings or user-configurable aliases. Every core agent has long-term memory under its own private identity.

Dynamic subagents do not receive a long-lived identity. A parent gives them an immutable, bounded view of its `ContextPack`. They cannot call recall, record, invalidate, or feedback, and they never own a permanent bank. A parent may later distill a subagent result into its own Experience when the normal admission policy allows it.

## Runtime architecture

### AgentMemoryRuntime

The Worker owns a single runtime adapter above the frozen Gateway:

- `prepare(input)` constructs the long-lived `MemoryAccessContext` and calls `build_context()` with tenant, agent, task, project, entity, goal, query, and fixed budgets.
- It returns a bounded execution context containing business facts, transferable memories, provenance, and evidence references.
- `subagentContext(parentPack, budget)` returns a read-only trimmed view without exposing the Gateway.
- Memory failure is non-fatal for execution. The adapter returns a facts-only or empty memory section and emits safe telemetry without provider payloads.
- The runtime never decides that a model output is a business fact. Business stores retain that responsibility.

### Xiwei processor integration

`ProductParseProcessor` remains the real Xiwei execution path for `product.parse.v1`:

1. Load the current product and document through existing tenant-safe stores.
2. Extract current-document segments.
3. Call `AgentMemoryRuntime.prepare()` as agent `xiwei`, entity `product:<current product id>`, task `<background job id>`, and a query derived from product category, attributes, and extraction goal.
4. Build the structured LLM prompt with two explicitly separated sections:
   - current product input and current Evidence segments;
   - historical Experience guidance from the bounded `ContextPack`.
5. Instruct the model that Experience changes what it checks and how it interprets fields, but cannot support a product claim.
6. Preserve the existing grounding validator: every extracted entry must cite one or more segment IDs from the current document. Old memory IDs or old Evidence IDs are never valid model citations.
7. Commit extracted knowledge, current Evidence, audit, and business Events through the existing PostgreSQL transaction.

The structured Xiwei output gains an internal decision trace for acceptance and observability. For each relevant extracted entry it records which checks were applied and whether a recalled Experience influenced the interpretation. This trace is bounded, excludes chain-of-thought, and is not itself durable memory. The canonical knowledge result remains the evidence-grounded entry.

## Human correction and Event projection

### Business transaction

The knowledge revision transaction is fully decoupled from memory:

- A successful human revision writes the new `HUMAN_REVISED` knowledge version, copies the selected Evidence, writes its audit record, and appends `knowledge.updated` in the same PostgreSQL transaction.
- Once that transaction commits, the business operation is successful.
- It does not call `MemoryGateway`, Hindsight, or the projector. Hindsight failure can never roll back or change the HTTP result of the revision.

The revision Event must carry or allow the projector to resolve the knowledge entry ID, prior version ID, revised version ID, product ID, actor, and occurred time. Canonical text and Evidence remain loaded from PostgreSQL rather than copied into an event payload merely for memory.

### XiweiCorrectionProjector

A Worker-owned asynchronous projector consumes committed human-revision Events. It:

1. Loads the Event and verifies it represents a non-noop `HUMAN_REVISED` knowledge transition.
2. Loads the prior AI-extracted version, revised version, selected Evidence, and bounded product category/attribute context from PostgreSQL.
3. Rejects revisions without an AI-to-human correction transition or without relevant Evidence.
4. Distills a transferable correction rule, not a copy of the business fact.
5. Calls `MemoryGateway.record_experience()` as `xiwei`, scope `AGENT`, reason `HUMAN_CORRECTION`, with `sourceEventId` and current knowledge Evidence references.

For the tolerance example, the Experience should express the method:

> When this class of tolerance expression appears, explicitly identify the controlled field and confirm its value from the current product's Evidence; never substitute a default tolerance or transfer a prior product's numeric value.

The first product's `±0.02 mm` remains a PostgreSQL fact and may appear only as bounded correction context explaining what changed. It is not treated as the default for later products.

Projection idempotency is bound to at least `(sourceEventId, agentId)`. Delivery is at-least-once: the projector can retry after Hindsight or network failure, and duplicate delivery must resolve to the same admitted Experience without recall pollution. Projection failure emits safe telemetry and leaves the committed Event available for retry.

## Context and prompt safety

- Context budgets are fixed per runtime and enforced again before the LLM call.
- Product facts and current Evidence precede memory guidance in the prompt.
- Each recalled item includes its memory record ID and optional source Event and Evidence provenance.
- Only traceable, active, unexpired items supplied by the Gateway may enter the prompt.
- Current Evidence always wins when it conflicts with Experience.
- If Experience suggests a check but current Evidence is absent or ambiguous, Xiwei must mark the conclusion as unconfirmed or omit it; it cannot infer the old product's value.
- Disabling or invalidating an Experience removes its influence from subsequent context and decisions without changing business facts.

## Failure handling

- Hindsight unavailable during `build_context`: Xiwei continues with current product input and Evidence; the job is not failed solely because memory is unavailable.
- Hindsight unavailable during projection: the human revision stays successful; the projector retries asynchronously.
- Event replay: the `(sourceEventId, agentId)` idempotency key and Gateway deduplication prevent duplicate Experiences.
- Missing or foreign-tenant Event, version, product, or Evidence: projection fails closed without a Hindsight write.
- Stale/invalid memory: the existing Gateway lifecycle filter excludes it from normal Context.
- Current Evidence conflicts with recalled guidance: the structured path records the check, but the result follows current Evidence or becomes `UNCONFIRMED`.

## Xiwei formal E2E acceptance

The first formal Memory Integration E2E uses real PostgreSQL, real Hindsight, the real Xiwei processor, and an explicitly enabled real LLM provider. A deterministic integration suite covers the same invariants for normal CI; the live provider case is conditionally enabled like the existing live Hindsight test.

1. Create product A and run the first real `product.parse.v1` task with Evidence whose tolerance expression is initially misinterpreted.
2. Revise the generated knowledge entry through the real human revision business path to the evidence-supported correction, such as `±0.02 mm`.
3. Verify the committed `knowledge.updated` Event and that business success does not depend on Hindsight availability.
4. Run the asynchronous Xiwei projector and verify exactly one active Experience in Hindsight/control ledger.
5. Verify Experience content is a transferable correction method, not a universal `±0.02 mm` fact.
6. Verify provenance resolves from the recalled memory ID to the human revision Event and product A Evidence.
7. Create a different but similar product B with its own independent Evidence supporting the applicable tolerance.
8. Capture a baseline with the Experience disabled or invalidated: its ContextPack excludes the correction and its structured handling path does not report the learned tolerance check.
9. Activate the Experience and run product B in a new task. Verify the ContextPack recalls it and the structured handling path now applies the expected tolerance-field/evidence-confirmation check.
10. Verify the final product B knowledge conclusion cites only product B segment IDs and persists only product B Evidence IDs. Product A Evidence must not appear in product B knowledge provenance.
11. Disable or invalidate the Experience and run a counterfactual product B task. Verify the ContextPack no longer includes it and the learned check no longer influences the structured path. The assertion does not rely solely on free-form text differences.

The E2E passes only when recall, provenance, structured behavior change, current-Evidence grounding, and the invalidation counterfactual all pass. Merely reproducing old memory text is a failure.

## Rollout after Xiwei

After Xiwei's formal E2E passes, integrate one real agent path at a time in this required order:

1. Guanlan
2. Lieying
3. Zhiyin
4. Zhibi
5. Shouheng
6. Feishu
7. Fupan

Each agent reuses `AgentMemoryRuntime`, defines its own high-value Event-to-Experience admission mapping, preserves current business Evidence/Outcome as the decision authority, and adds a behavior-change E2E before the next agent begins. If an agent has no backend executor yet, implement or schedule that executor as a separate product increment; do not claim memory integration using a mock agent.

## Non-goals

- Changing the frozen MemoryGateway API or bank-routing rules.
- Automatically persisting every task, prompt, tool call, or successful step.
- Letting Hindsight become the source of truth for product knowledge.
- Giving dynamic subagents independent permanent memory.
- Automatically editing prompts, Skills, evaluation rules, or model configuration.
- Adding another memory or graph system.
