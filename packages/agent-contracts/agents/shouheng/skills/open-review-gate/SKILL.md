---
schema_version: 1
name: open-review-gate
description: Create an authenticated human review item bound to immutable content, audience, channel, schedule, attachments, and idempotency without self-approval.
agent_id: shouheng
version: 1.0.0
stage: 5
risk_level: critical
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - review.open
  - evidence.read
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - feishu/schedule-approved-outreach
  - zhibi/revise-content
---

# Open Review Gate

## Procedure

1. Require a passed preflight result and complete review subject hashes.
2. Create one idempotent review item with human-readable impact, evidence, risks, content preview, audience, channel, schedule, and attachments.
3. Bind any eventual approval to the exact immutable values and authenticated reviewer.
4. Invalidate applicability if a bound value changes, the review expires, or the reviewer revokes it.
5. Record the review ID and wait; never approve, reject, or mint an approval token.

## Stop or Review

Stop when the preflight is stale, the reviewer identity boundary is unavailable, or the subject cannot be represented immutably.

## Output

Return the open review item and permitted human decisions. Only an authenticated external decision may proceed to scheduling.
