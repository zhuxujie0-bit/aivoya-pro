---
schema_version: 1
name: attribute-outcomes
description: Attribute verified outcomes to product profile, buyer segment, evidence quality, score band, offer, content version, sequence step, channel, and timing.
agent_id: fupan
version: 1.0.0
stage: 7
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - analytics.read-outcomes
  - analytics.write-proposal
  - evidence.read
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - fupan/propose-recalibration
---

# Attribute Outcomes

## Procedure

1. Use immutable score, profile, offer, content, approval, send, and outcome versions.
2. Attribute by source, buyer segment, score band, evidence confidence, offer, message variant, sequence step, channel, and schedule.
3. Separate correlation from causal claims and retain unattributed outcomes.
4. Report sample size, exposure, confidence interval or uncertainty, and missingness.
5. Keep tenant data isolated and preserve raw events.

## Stop or Review

Stop when identifiers do not join deterministically, sample size is insufficient, or an outcome was manually overridden without provenance.

## Output

Return an attribution dataset and evidence-backed observations suitable for proposing, not activating, changes.
