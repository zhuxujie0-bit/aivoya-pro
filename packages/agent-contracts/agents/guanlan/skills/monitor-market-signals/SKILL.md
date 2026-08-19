---
schema_version: 1
name: monitor-market-signals
description: Monitor normalized market and trade signals for material changes that warrant a new buyer search strategy or product-profile review.
agent_id: guanlan
version: 1.0.0
stage: 7
risk_level: low
side_effect: none
requires_human_approval: false
allowed_tools:
  - market.read-signals
  - analytics.read-outcomes
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - guanlan/design-buyer-search
  - fupan/propose-recalibration
---

# Monitor Market Signals

## Procedure

1. Compare fresh normalized signals with the active strategy's assumptions.
2. Detect material changes in demand, shipment cadence, buyer archetypes, geography, regulation, or channel performance.
3. Separate market movement from tenant-specific campaign noise.
4. Cite the changed evidence and quantify uncertainty.
5. Recommend a strategy review; never activate changes directly.

## Stop or Review

Stop when signals are stale, contradictory, or below the configured materiality threshold.

## Output

Return either `no_material_change` or an evidence-backed change proposal with affected assumptions and handoffs. `no_material_change` is a receipt with no secondary artifact or handoff; a material change is `needs_review` only and emits one proposal artifact with exactly the `guanlan/design-buyer-search` and `fupan/propose-recalibration` intents. Stopped and failed results carry no artifact, evidence projection, or handoff.
