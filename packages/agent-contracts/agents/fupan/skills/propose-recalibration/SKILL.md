---
schema_version: 1
name: propose-recalibration
description: Propose tenant-specific, versioned changes to qualification profiles, scoring, offers, or sequences after held-out evaluation of attributed outcomes.
agent_id: fupan
version: 1.0.0
stage: 7
risk_level: critical
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - analytics.read-outcomes
  - analytics.write-proposal
  - evidence.read
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - xiwei/refresh-product-profile
  - guanlan/design-buyer-search
  - zhiyin/score-buyer-opportunity
---

# Propose Recalibration

## Procedure

1. Require attributed outcomes with explicit sample size and version bindings.
2. Split historical observations into development and held-out evaluation sets without tenant leakage.
3. Propose the smallest justified change to weights, thresholds, buyer archetypes, timing assumptions, offers, channel selection, or sequence.
4. Compare candidate and active versions on buyer precision, positive reply, meeting, quote, win, bounce, unsubscribe, complaint, provider cost, and calibration.
5. Record expected benefit, regressions, uncertainty, minimum monitoring window, rollback predecessor, and human approval requirement.
6. Never activate a proposal, rewrite history, or retrain a foundation model from raw customer messages.

## Stop or Review

Stop when the sample is insufficient, held-out performance regresses a safety metric, a proposal weakens a hard gate, or evidence crosses tenant boundaries.

## Output

Return a proposed immutable model/profile/strategy version, evaluation report, rollback plan, and downstream handoffs. Human promotion is mandatory.
