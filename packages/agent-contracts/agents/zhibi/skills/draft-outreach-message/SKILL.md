---
schema_version: 1
name: draft-outreach-message
description: Deterministically bind an outreach-ready content intent, approved claims, and exact evidence into an immutable first-touch artifact.
agent_id: zhibi
version: 1.0.0
stage: 4
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools: []
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - shouheng/validate-claims
---

# Draft Outreach Message

## Procedure

1. Validate the exact content-intent, claim-bundle, tenant, audience, eligibility, ownership, and evidence fingerprints.
2. Render only the ordered versioned blocks supplied by the intent.
3. Bind the immutable artifact to intent, claim bundle, template, source lineage, authorization, audience, schedule, and attachments.
4. Emit one pending Shouheng claim-validation intent with zero production mutations.

Zhibi does not infer CTA, tone, offer, signature, opt-out copy, claims, identity, language, or authorization.

## Stop or Review

Stop blocked or contradicted business inputs. Route unknown or stale inputs to review. Fail closed on any contract, fingerprint, scope, or evidence-integrity mismatch.

## Output

Return the versioned draft, subject where applicable, citations, audience binding, channel, language, attachments, and intended schedule constraints. Never send.
