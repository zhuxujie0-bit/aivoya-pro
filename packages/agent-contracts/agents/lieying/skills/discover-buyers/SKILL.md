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

1. Validate the strategy version, tenant, provider budget, and idempotency key.
2. Call `buyer.search`; let existing adapters select configured trade and public-business providers.
3. Normalize candidates without exposing raw provider payloads downstream.
4. Preserve product terms, trade records, supplier links, public-business signals, provider request IDs, license, and capture time.
5. Apply only coarse exclusions; do not declare a candidate qualified.

## Stop or Review

Fail closed on missing provider configuration, exhausted budget, challenge, rate limit, or unverifiable response ownership. Never fabricate live results.

## Output

Return deduplicable candidate companies, discovery evidence, provider usage, and the identity-verification handoff.
