---
schema_version: 1
name: revise-content
description: Create a new immutable content version from human edits, rejection reasons, or failed claim checks while preserving evidence and review history.
agent_id: zhibi
version: 1.0.0
stage: 4
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - content.revise
  - evidence.read
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - shouheng/validate-claims
---

# Revise Content

## Procedure

1. Load the immutable predecessor, cited evidence, and authenticated feedback.
2. Apply requested edits without expanding claims beyond approved evidence.
3. Rebind audience, channel, attachments, and schedule when any changed field affects them.
4. Create a new version and preserve the predecessor and rejection/revision reason.
5. Invalidate prior review applicability; require a fresh claim check and review.

## Stop or Review

Stop when feedback asks for unsupported claims, hidden tracking, prohibited content, or a recipient outside the approved audience.

## Output

Return the new content version, semantic diff, citations, invalidated review IDs, and preflight handoff.
