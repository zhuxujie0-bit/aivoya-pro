---
schema_version: 1
name: monitor-channel-risk
description: Monitor delivery, bounce, complaint, unsubscribe, challenge, reply, quota, and account-health signals and pause future sends when thresholds are crossed.
agent_id: feishu
version: 1.0.0
stage: 5
risk_level: critical
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - outreach.read-health
  - outreach.schedule
  - analytics.read-outcomes
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - fupan/classify-outcome
  - shouheng/preflight-action
---

# Monitor Channel Risk

## Procedure

1. Read provider acceptance, delivery, bounce, complaint, unsubscribe, challenge, reply, and quota events.
2. Deduplicate events by provider/account/message identity.
3. Stop remaining sequence steps immediately for a qualified reply, unsubscribe, complaint, or hard bounce.
4. Pause affected accounts or campaigns when configured thresholds are crossed; do not broaden the pause to healthy channels without evidence.
5. Record the triggering evidence, affected jobs, and recovery conditions.

## Stop or Review

Fail closed when health state is unknown or event identity is ambiguous. Require human review before resuming a risk-paused account or materially changed schedule.

## Output

Return normalized channel outcomes, pause actions, affected scope, and evidence references.
