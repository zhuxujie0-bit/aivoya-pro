---
schema_version: 1
name: classify-outcome
description: Classify a validated normalized channel outcome into a deterministic, provider-neutral classified-outcome artifact.
agent_id: fupan
version: 1.0.0
stage: 6
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools: []
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - fupan/attribute-outcomes
  - zhibi/draft-inbox-reply
  - zhibi/manufacturing-export-sales-messaging
---

# Classify Outcome

## Procedure

1. Accept only a `normalized-outcome-source/v1` value in `input.data`; raw messages, prompts, excerpts, provider payloads, and credentials are outside this Skill.
2. Bind the source outcome and every declared evidence reference to the same tenant and source interaction event.
3. Preserve the thirteen normalized outcome values; map only `REPLIED + POSITIVE` to `POSITIVE_REPLY`.
4. Mark `REPLIED + UNKNOWN`, `UNKNOWN`, and `WIN` as `needs_review`; do not infer no-response, intent, thresholds, or commercial loss semantics.
5. Emit one deterministic `classified-outcome/v1` artifact for completed/review states. Stopped and failed states emit no artifact, evidence projection, mutation, or handoff.

## Stop or Review

Stop on tenant mismatch, missing evidence, wrong interaction-event lineage, or invalid manual-override provenance. A win remains review-only even when a manual-review evidence reference is present.

## Output

Return the classified artifact, confidence, intent signal, language, stop-sequence signal, and exact evidence closure. This implementation does not dispatch handoffs or activate production behavior.
