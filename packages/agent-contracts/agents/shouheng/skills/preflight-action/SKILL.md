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

1. Require the immutable `review-subject/v1` input, outer context tenant/as-of, and a tenant-matching full evidence closure; raw snake_case fields are validated before runtime conversion.
2. Normalize exactly one observation for each of the 18 control keys. A control is `CURRENT`, `UNKNOWN`, `STALE`, or `ERROR`; no implicit false is allowed.
3. Require `CURRENT` observations to carry `ALLOW`/`BLOCK`, evidence references, and caller-supplied freshness metadata. Treat `UNKNOWN` and `STALE` as blocked; surface only bounded sanitized data for `ERROR`.
4. Recheck claim validation, qualification, identity, channel ownership, suppression, unsubscribe, complaint, bounce, reply-stop, consent, health, transport, cap, quiet-hours, schedule, attachments, audience, and channel policy facts.
5. An explicit `elevated_risk` input with both a bounded policy `version` and sanitized `reason` can produce `NEEDS_REVIEW`; the output must preserve that version and reason exactly and cannot create an authorization artifact.

## Stop or Review

Stop on stale qualification, changed content/audience/channel/schedule, unavailable transport, suppression, missing consent where required, or unresolved high-risk condition.

## Output

Return the strict `action-preflight/v1` result and its complete immutable subject binding. The kernel has no reviewer, authorization, provider, or transport boundary.
