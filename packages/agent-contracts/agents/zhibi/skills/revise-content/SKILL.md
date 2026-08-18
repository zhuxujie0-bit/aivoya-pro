---
schema_version: 1
name: revise-content
description: Deterministically bind a material replacement intent to an exact predecessor, authenticated feedback, and immutable review history.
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

# Revise Content

## Procedure

1. Recompute the exact predecessor content/native fingerprints, scope, feedback fingerprint, and review-history fingerprint.
2. Validate the caller-supplied replacement intent and approved claim bundle without interpreting free-form instructions.
3. Derive a structural diff for content and immutable lineage bindings; reject an exact no-op.
4. Increment the immutable content version once and invalidate the input-derived prior review IDs.
5. Emit one pending Shouheng claim-validation intent with zero production mutations.

Zhibi does not infer edits, claims, CTA, tone, audience expansion, tracking, or authorization.

## Stop or Review

Stop unauthenticated feedback, hidden tracking, prohibited content, audience expansion, and no-op revisions. Route conflicts or unknown claims to review; fail closed on tamper.

## Output

Return the new content version, structural diff, citations, invalidated review IDs, and claim-validation handoff intent.
