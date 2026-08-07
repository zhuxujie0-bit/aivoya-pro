---
schema_version: 1
name: schedule-approved-outreach
description: Convert an authenticated, unrevoked human approval into idempotent channel jobs using existing campaign and send-job infrastructure.
agent_id: feishu
version: 1.0.0
stage: 5
risk_level: critical
side_effect: internal_write
requires_human_approval: true
allowed_tools:
  - review.read-decision
  - outreach.schedule
  - outreach.read-health
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - feishu/execute-channel-send
---

# Schedule Approved Outreach

## Procedure

1. Load the authenticated review decision and verify it is approved, unrevoked, and unexpired.
2. Recompute content, audience, channel, schedule, attachment, and idempotency hashes; require exact agreement with the approval.
3. Recheck suppression, reply-stop state, account health, quiet hours, daily caps, and channel ownership.
4. Create one durable idempotent job per recipient and campaign step through `outreach.schedule`.
5. Preserve the approval and preflight IDs on every job.

## Stop or Review

Stop on any binding change, duplicate idempotency key, unavailable channel, suppression, or qualified reply. Return material changes to 守衡 for new review.

## Output

Return scheduled job IDs and their immutable approval bindings. Do not call a provider in this skill.
