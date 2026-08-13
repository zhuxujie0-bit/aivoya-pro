---
schema_version: 1
name: enrich-buyer-contacts
description: Enrich a verified company with relevant purchasing decision-makers and verified channel reachability using existing Aivoya contact services.
agent_id: lieying
version: 1.0.0
stage: 2
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - buyer.enrich-contact
  - evidence.normalize
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - zhiyin/score-buyer-opportunity
---

# Enrich Buyer Contacts

## Procedure

1. Require a resolved company identity; bind every contact lookup to its domain and provider identifiers.
2. Prefer purchasing, sourcing, supply-chain, category, engineering, or owner roles appropriate to the product profile.
3. Verify employment/domain relationship, title relevance, email deliverability, phone or social reachability, source, and freshness.
4. Deduplicate contacts and retain conflicting titles or employers as warnings.
5. Persist contacts and verification results through existing repositories.

## Stop or Review

Stop on unresolved company identity, provider challenge, tenant mismatch, or suppression. A company may proceed as `qualified_company` without a contact, but never as outreach-ready.

## Output

Return ranked contacts, role relevance, channel verification, contact confidence inputs, warnings, and evidence references.
