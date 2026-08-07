---
schema_version: 1
name: execute-channel-send
description: Execute one approved, durable, idempotent email, LinkedIn, or WhatsApp send and report sent only after provider or worker acceptance.
agent_id: feishu
version: 1.0.0
stage: 5
risk_level: critical
side_effect: external
requires_human_approval: true
allowed_tools:
  - review.read-decision
  - outreach.read-health
  - outreach.send
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - feishu/monitor-channel-risk
  - fupan/classify-outcome
---

# Execute Channel Send

## Preconditions

Require a claimed durable job and a human approval token bound to immutable content version, audience hash, channel, schedule hash, and idempotency key.

## Procedure

1. Revalidate approval, suppression, reply-stop state, account health, quota, quiet hours, and job lease immediately before the external call.
2. Send through `outreach.send`; allow the existing transport registry to select email, LinkedIn, or WhatsApp.
3. Serialize sends per account and obey channel-specific delays and challenge handling.
4. Record provider acceptance ID and timestamp before reporting `sent`; otherwise report pending, retryable, failed, or uncertain.
5. Reconcile uncertain outcomes before retrying so one idempotency key cannot send twice.

## Stop or Review

Stop on revoked approval, changed binding, suppression, reply, unavailable account, exceeded quota, authentication challenge, or lost job lease.

## Output

Return provider acceptance, delivery state, attempt count, job ID, approval ID, and evidence. This is the only skill permitted to communicate externally.
