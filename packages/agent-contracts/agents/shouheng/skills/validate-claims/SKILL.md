---
schema_version: 1
name: validate-claims
description: Validate every material outreach or reply claim against current tenant evidence, approved product-profile claims, and content-version bindings.
agent_id: shouheng
version: 1.0.0
stage: 5
risk_level: critical
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - evidence.read
  - review.open
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - shouheng/preflight-action
  - zhibi/revise-content
---

# Validate Claims

## Procedure

1. Extract material claims from the immutable content version.
2. Match each claim to active product evidence and approved-claim IDs.
3. Verify certification validity, numeric units, dates, customer references, performance statements, and proof scope.
4. Flag absolutes, guarantees, unsupported comparisons, invented familiarity, and stale evidence.
5. Record pass, warning, or fail for every claim without rewriting the content.

## Stop or Review

Fail closed when a material claim has no current evidence, contradicts the product profile, or exceeds its approved scope. Return failed content to 执笔.

## Output

Return a claim-by-claim result, cited evidence, risks, required edits, and immutable content hash.
