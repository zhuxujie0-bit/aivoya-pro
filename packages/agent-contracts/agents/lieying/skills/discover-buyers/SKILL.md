---
schema_version: 1
name: discover-buyers
description: Execute an approved provider-neutral search strategy through Aivoya's existing buyer discovery services and persist normalized candidate companies.
agent_id: lieying
version: 1.0.0
stage: 1
risk_level: medium
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - buyer.search
  - evidence.normalize
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - lieying/verify-company-identity
---

# Discover Buyers

## Procedure

1. Validate the immutable Guanlan strategy artifact (identity `entity_id` equals the strategy product), tenant, product profile, bounded budget, and idempotency identity.
2. Resolve each immutable normalized `lieying-buyer-search-response/v1` through the capability/read-port boundary and bind it exactly to the declared input-side expected identity (adapter, policy, provider request, idempotency key, request fingerprint, requestedAt); a re-signed request for the same strategy fails closed. File fixtures and test transports are provider-neutral simulations; this Skill does not call a live Provider.
3. Normalize candidates without exposing raw provider payloads, credentials, cookies, HTML, or opaque response blobs downstream.
4. Preserve only bounded product terms, trade/public-business observations, provider request identity, license, usage receipt, and capture/expiry times.
5. Deduplicate only by explicit normalized identity keys. Preserve ambiguous names/domains as separate candidates with a review diagnostic; do not silently fuzzy-merge or declare a candidate qualified.

## Stop or Review

Fail closed on missing strategy/response lineage, tenant mismatch, exhausted budget, challenge, rate limit, restricted license, stale-only evidence, or unverifiable response ownership. Never fabricate live results. `next_handoffs` is intent only and is never dispatched.

## Output

Return a versioned candidate-company-set with exact full EvidenceRefs and provider usage, or a diagnostic/terminal receipt. A completed result emits only the identity-verification handoff intent; it does not mutate CRM, leads, campaigns, outreach, or send state.
