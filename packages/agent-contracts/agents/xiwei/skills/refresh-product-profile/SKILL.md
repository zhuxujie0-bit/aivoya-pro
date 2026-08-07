---
schema_version: 1
name: refresh-product-profile
description: Propose a new product qualification profile version when new evidence or measured customer outcomes challenge existing criteria.
agent_id: xiwei
version: 1.0.0
stage: 7
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - evidence.read
  - product.write-profile
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - xiwei/build-product-profile
---

# Refresh Product Profile

## Procedure

1. Load the active profile, new product evidence, and approved recalibration proposal.
2. Classify each proposed change as factual correction, added compatibility, new exclusion, commercial constraint, or learned hypothesis.
3. Require direct evidence for factual changes and held-out outcome evidence for learned hypotheses.
4. Produce a semantic diff and a new proposed profile version; preserve the active predecessor for rollback.
5. Never activate the version or rewrite historical score snapshots.

## Stop or Review

Stop on tenant mismatch, missing predecessor version, insufficient sample evidence, or a proposal that weakens a hard safety exclusion.

## Output

Return the proposed version, predecessor, evidence-backed diff, evaluation notes, and review requirements.
