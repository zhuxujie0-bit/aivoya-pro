---
schema_version: 1
name: verify-company-identity
description: Resolve a discovered candidate to one operating company using cross-source name, domain, address, phone, provider IDs, location, category, and status evidence.
agent_id: lieying
version: 1.0.0
stage: 2
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - buyer.verify-company
  - evidence.read
  - evidence.normalize
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - lieying/enrich-buyer-contacts
---

# Verify Company Identity

## Procedure

1. Compare stable provider identifiers, normalized domain, phone, address, name, and geography across sources.
2. Confirm operating status, website ownership, business category, and target-buyer role.
3. Record agreement and contradictions per attribute; do not collapse distinct entities because names are similar.
4. Compute identity confidence from source quality, coverage, freshness, corroboration, and contradiction severity.
5. Persist the resolved identity and all evidence through existing company and verification boundaries.

## Stop or Review

Stop and mark `needs_enrichment` when critical identifiers conflict, the business appears closed, or identity confidence is below 75. Reject directories, unrelated intermediaries, and excluded buyer types only with cited evidence.

## Output

Return the resolved company ID, identity confidence, conflicts, freshness, verification state, and evidence references.
