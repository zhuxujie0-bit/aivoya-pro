---
schema_version: 1
name: qualify-buyer
description: Apply non-compensating hard gates to a scored buyer and assign rejected, needs-enrichment, qualified-company, nurture, outreach-ready, or priority.
agent_id: zhiyin
version: 1.0.0
stage: 3
risk_level: critical
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - evidence.read
  - lead.write-score
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - lieying/verify-company-identity
  - lieying/enrich-buyer-contacts
  - zhiyin/form-value-hypothesis
---

# Qualify Buyer

## Authority and scope

`qualification-v2.1/2.1.0` and its `evaluateQualificationV21` implementation are the sole authority for scoring, thresholds, hard gates, freshness, evidence-gap routing, and decision semantics. Do not copy that model configuration or write a second decision tree in this Skill. Adopt the evaluator's decision, confidence, and hard-gate facts verbatim.

Preserve the evaluator's terminal meanings: confirmed non-compensating failures remain `REJECTED`; unresolved, stale, or contradictory high-impact facts remain `NEEDS_ENRICHMENT`; and the other evaluator decisions (`QUALIFIED_COMPANY`, `NURTURE`, `OUTREACH_READY`, `PRIORITY`) remain distinct. `UNKNOWN` is never `FALSE`, and no dimension may compensate for a failed gate.

## Procedure

1. Validate the immutable score snapshot: recompute its fingerprints, replay its canonical input through the same `qualification-v2.1/2.1.0` evaluator, verify the evaluator decision binding against that replay, and byte-semantically compare the recomputed projection. Any score, model, profile, as-of, fingerprint, identity, decision-binding, or evidence drift fails closed with zero outputs.
2. Stop without outputs when an internally valid score's as-of or profile binding does not apply to the requested qualification context.
3. Adopt the replayed evaluator's `decision`, `decisionConfidence`, and `hardGates` verbatim; never run a second decision tree or restate its numeric policy.
4. Persist exactly one qualification artifact binding the source-score identity, the evaluator result, profile/model/as-of fingerprints, and the evidence closure.
5. Record persisted handoff intents only: `rejected` records none; `qualified_company` records contact enrichment and value-hypothesis intents; `nurture`/`outreach_ready`/`priority` record the value-hypothesis intent; `needs_enrichment` routes identity gaps to 猎影 verification and contact gaps to 猎影 contact enrichment.

## Output

Return the qualification result, failed/passed gates, evidence references, reasons, warnings, and immutable versions.
