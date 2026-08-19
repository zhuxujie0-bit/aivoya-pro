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

Read `possibleDuplicateGroups` as unresolved identity work, not as an informational appendix. Emit one `manualReviewSignals` entry with reason code `POSSIBLE_DUPLICATE_REQUIRES_REVIEW` for every group that lacks either an explicit company-owned registrable domain or two different structured weak facts corroborated by independent providers. A company name is only a weak signal and must never promote or demote an identity assertion by itself.

## Output

Return a versioned, deduplicable candidate-company-set with exact full EvidenceRefs, provider usage, and explicit manual-review signals, or a diagnostic/terminal receipt. A completed result emits only the identity-verification handoff intent; it does not mutate CRM, leads, campaigns, outreach, or send state.
