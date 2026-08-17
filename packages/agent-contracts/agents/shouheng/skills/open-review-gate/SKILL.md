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
  []
---

# Open Review Gate

## Procedure

1. Require the outer run context's tenant/canonical as-of bytes and the submitted immutable `action-preflight/v1` identity. Inject a separately loaded, schema-valid `trusted-action-preflight/v1` receipt plus its independently paired expected receipt identity from the caller/read port, never as editable authority in this manifest; bind its tenant/as-of bytes exactly to the outer context, re-derive the submitted preflight, and accept only an exact `PASSED` match with complete review-subject hashes. `NEEDS_REVIEW`, `STOPPED`, and `FAILED` results are rejected.
2. Create one deterministic `human-review-item/v1` in `PENDING` state with the exact subject, preflight fingerprint, trusted-evaluation fingerprint, evidence closure, and optional risk summary.
3. Replay the same tenant/subject/preflight lineage to the same immutable item identity; changed lineage creates a different identity.
4. Keep the item pending. Authenticated human decisions are external events outside this kernel.

## Stop or Review

Stop when the preflight is stale, the reviewer identity boundary is unavailable, or the subject cannot be represented immutably.

## Output

Return only the pending review item. No decision, token, scheduling, provider, or transport data is created by this skill.
