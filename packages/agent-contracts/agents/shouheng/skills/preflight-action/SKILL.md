---
schema_version: 1
name: preflight-action
description: Preflight a proposed outreach or sensitive data action against identity, qualification, suppression, channel, audience, schedule, attachment, and policy controls.
agent_id: shouheng
version: 1.0.0
stage: 5
risk_level: critical
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - evidence.read
  - outreach.read-health
  - review.open
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - shouheng/open-review-gate
---

# Preflight Action

## Procedure

1. Require a passed claim validation bound to the same content version.
2. Recheck buyer qualification, contact-channel ownership, suppression, unsubscribe, complaint, bounce, and reply-stop state.
3. Check account health, availability, daily caps, quiet hours, schedule, attachments, audience scope, and idempotency binding.
4. Classify the action's risk and list every condition a human will authorize.
5. Fail closed when any channel or policy fact is unknown.

## Stop or Review

Stop on stale qualification, changed content/audience/channel/schedule, unavailable transport, suppression, missing consent where required, or unresolved high-risk condition.

## Output

Return the preflight result and a complete immutable review subject. Do not approve or send.
