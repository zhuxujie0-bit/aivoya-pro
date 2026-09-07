---
schema_version: 1
name: form-value-hypothesis
description: Form a company-specific, evidence-backed value hypothesis and low-friction offer for a qualified or nurture buyer.
agent_id: zhiyin
version: 1.0.0
stage: 4
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - evidence.read
  - lead.read
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - zhibi/draft-outreach-message
  - zhibi/manufacturing-export-sales-messaging
---

# Form Value Hypothesis

## Procedure

1. Require a current `qualified_company`, `nurture`, `outreach_ready`, or `priority` decision.
2. Select one observed buyer need and one seller capability with direct evidence.
3. State the hypothesis as an uncertainty, not a fact about the buyer's internal plans.
4. Choose one relevant outcome, approved proof point, and low-friction CTA.
5. Record why the hypothesis fits, what could invalidate it, and which channel/context it suits.

## Stop or Review

Stop when the qualification is rejected. Return an independent review artifact when the offer depends on an unapproved claim, missing capability, private inference, unresolved value range, or stale buyer evidence.

## Output

Return a cited value hypothesis, offer, proof, CTA, language recommendation, and invalidation conditions. Manufacturing/export sales-message work may continue through `zhibi/manufacturing-export-sales-messaging`; general outreach drafting continues through `zhibi/draft-outreach-message`.

Both handoffs declare where this output flows, not that outreach is approved. Whether to contact the buyer at all remains a human decision, and the drafted message still passes through `shouheng/validate-claims` and the review gate before any send.
