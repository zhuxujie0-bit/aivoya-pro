---
schema_version: 1
name: draft-outreach-message
description: Draft concise recipient-language first-touch email, LinkedIn, or WhatsApp content from an outreach-ready buyer, approved claims, and a cited value hypothesis.
agent_id: zhibi
version: 1.0.0
stage: 4
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - content.generate
  - evidence.read
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - shouheng/validate-claims
---

# Draft Outreach Message

## Procedure

1. Require `outreach_ready` or `priority`, a relevant verified contact, and a current value hypothesis.
2. Follow the recipient's language; default US prospects to concise professional English.
3. Connect one verified buyer signal to one relevant seller outcome and one low-friction CTA.
4. Use only profile-approved proof and claims. Include required signature, identity, and opt-out content for the channel.
5. Produce an immutable content version bound to buyer, contact, channel, attachments, and evidence.

## Stop or Review

Stop when identity, contact, channel, suppression, language, evidence, or approved proof is missing. Never claim guaranteed outcomes or invent familiarity.

## Output

Return the versioned draft, subject where applicable, citations, audience binding, channel, language, attachments, and intended schedule constraints. Never send.
