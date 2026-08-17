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

1. Require an exact, current `verified-company-identity/v1` artifact plus its trusted candidate lineage artifact; the company domain and provider identity set come only from that lineage, never from caller self-report.
2. Resolve an immutable `lieying-contact-enrichment-response/v1` through the capability/read-port boundary and bind it exactly to the declared input-side expected identity (adapter, policy, provider request, idempotency key, request fingerprint, requestedAt, strategy version/fingerprint); a re-signed request for the same company fails closed. File fixtures and test transports are provider-neutral simulations; this Skill does not call a live Provider.
3. Prefer purchasing, sourcing, supply-chain, category, engineering, or owner roles only when title evidence supports the bounded role category.
4. Verify employment/domain relationship, title relevance, channel reachability state, source, and freshness. `CURRENT`, `UNKNOWN`, `STALE`, and `CONTRADICTED` are distinct; verified reachability never means consent or send permission.
5. Deduplicate deterministically and retain conflicting titles/employers as visible warnings. Do not persist unbounded biography or raw Provider payloads.

## Stop or Review

Stop on unresolved/stale company identity, provider challenge/rate limit, tenant mismatch, explicit suppression, all-stale contact evidence, or no usable contact. `UNKNOWN` suppression is not clear. A company may proceed without a contact, but this Skill never produces outreach-ready, approval, token, scheduling, or send authority.

## Output

Return a versioned enriched-contact-set with exact full EvidenceRefs, bounded role/reachability states, conflicts/warnings, or a diagnostic/terminal receipt. A completed result emits only the Zhiyin scoring handoff intent; it is never automatically dispatched.
