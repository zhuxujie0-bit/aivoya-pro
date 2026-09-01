---
schema_version: 1
name: manufacturing-export-sales-messaging
description: Use when Zhibi must write or revise manufacturing, OEM/ODM, industrial-supply, or export B2B sales messages, especially cold outreach, value-adding follow-up, buyer replies, discovery, objections, proposals, negotiation, localization, or mobile cognitive-load constraints.
agent_id: zhibi
version: 1.0.0
stage: 4
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - content.generate
  - content.revise
  - inbox.read
  - evidence.read
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - shouheng/validate-claims
---

# Manufacturing Export Sales Messaging

## First action

Work from this Skill directory. Run the router before drafting:

```bash
python3 scripts/messaging_workflow.py plan --case <input.json>
```

Execute its steps in order. `BLOCKED` exits non-zero and returns authority to the caller. `CONTINUE` means revise or supply recoverable evidence; it is not success.

## Outcome

Return one immutable, evidence-bound message draft for the requested intent, plus strategy fields, unresolved unknowns, risk flags, and measured cognitive-load metadata. Never return a transport action, campaign mutation, schedule, approval token, provider payload, or delivery state.

## Zhibi routing

Use this Skill whenever the seller sector is manufacturing, manufacturing export, OEM/ODM, industrial supply, or export distribution; the requested output is a sales message; the intent is supported; and the caller supplies an identified company or persisted conversation plus evidence. This predicate takes priority over generic sibling routes.

Keep sibling Skills only when that predicate is false:

- `draft-outreach-message`: generic first touch;
- `draft-inbox-reply`: generic direct reply;
- `revise-content`: revision driven by human edits or validation feedback.

Read `references/integration-contract.md` for trigger and artifact interfaces.

## Workflow

1. Run `check-input`. Preserve missing facts as unknown; do not draft through `BLOCKED`.
2. Run `prepare-draft`. Fill exactly the returned draft contract using the case and evidence.
3. Load only the relevant method/state guidance:
   - cold/follow-up: `sales-methods.md` + `conversation-states.md`;
   - reply/objection/discovery/negotiation: the same two references, using the matching state row;
   - any localization: `cultural-adaptation.md`;
   - every message: `cognitive-load.md`.
4. Generate one draft. One objective, one primary CTA, one issue per negotiation message.
5. Run `check-message`. Revise only reported defects and rerun until `DONE` or `BLOCKED`.
6. Emit the strict output artifact with evidence refs and `next_handoffs=["shouheng/validate-claims"]`. This handoff is intent only.

## Non-negotiable generation rules

- A verified premise may become relevance; an assumption may not become a buyer fact.
- Every declarative sentence in the core body must be mapped as a product claim, buyer fact, approved commercial term, commercial unknown, hypothesis, or courtesy. Evidence/term references must close against the tenant-owned input envelope.
- Hypotheses require evidence and cannot downgrade guarantees, superlatives, certifications, cases, relationships, numbers, or commercial terms. Commercial unknowns require a typed unknown-registry ID and explicit uncertainty wording; courtesy has a narrow non-factual allowlist.
- Answer an explicit buyer question before asking a new one. If the answer needs an unapproved term, state what is missing.
- A silent follow-up must add new value, evidence, or angle. Silence is not an objection.
- A follow-up must bind and visibly use its value-delta reference and remain materially different from prior message bodies.
- Preserve protected names, models, standards, certifications, HS codes, Incoterms, quantities, units, tolerances, prices, payment, and delivery terms exactly.
- Country priors may adjust only initial formality, directness, greeting length, or translation-review advice. Person and conversation evidence override them.
- Cultural priority is explicit person preference > current conversation > public person signal > company > country prior. Confidence caps are respectively 1.0, 0.9, 0.6, 0.7, and 0.25; priority and confidence are not the same ordering.
- A concession requires an approved reciprocal condition. Never invent price, MOQ, lead time, payment, delivery, certification, customer case, or relationship.
- Every question or imperative request is an `outbound_ask`; exactly one primary CTA is allowed. Each buyer question has an answer span before that CTA.
- English copy uses deterministic local wording gates. Other languages, or script mismatches, require `qualified_human_review` with a reviewer reference and the final artifact status `needs_review`.
- `OPT_OUT` stops sales-message generation.
- The strict input is tenant-bound to `agent_id=zhibi`, a discriminated upstream trigger, profile version/fingerprint, and `as_of`. `prepare-draft` returns the canonical input fingerprint and result bindings; do not recreate them from memory.
- Final artifacts carry tenant and canonical content/input fingerprints. The paired input-output validator recomputes quality and closes approved claims, terms, tokens, questions, adaptations, unknowns, and lineage.

## Completion

Before returning a draft, run:

```bash
python3 scripts/messaging_workflow.py selfcheck
```

Then return the artifact only when `check-message` is `DONE`. Use `needs_review` when the draft is complete but a human-owned translation, commercial, cultural, or material-claim decision remains.
