---
schema_version: 1
name: design-buyer-search
description: Convert a product profile and market brief into a provider-neutral buyer search strategy with explicit inclusion, exclusion, budget, and evidence requirements.
agent_id: guanlan
version: 1.0.0
stage: 1
risk_level: medium
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - evidence.read
  - market.read-signals
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - lieying/discover-buyers
---

# Design Buyer Search

## Procedure

1. Convert approved products, HS codes, synonyms, applications, buyer types, and geography into a normalized search plan.
2. Add negative terms and excluded company categories before broadening queries.
3. Specify minimum discovery evidence, freshness windows, result budget, provider cost ceiling, and deduplication keys.
4. Separate trade-evidence discovery from public-business discovery so agreement and conflicts remain visible.
5. Version the strategy and bind it to the product profile and market brief versions.

## Stop or Review

Stop when the target definition is broader than the product profile, excludes no obvious intermediaries, or exceeds configured provider spend.

## Output

Return a versioned search strategy that existing Aivoya buyer-search services can execute without vendor-specific instructions.
Completed results carry one canonical `buyer_search_strategy` identity and its evidence closure. `needs_review` carries only a bounded review reason; `stopped` and `failed` carry no artifact, evidence projection, or handoff. A material strategy result may hand off only to `lieying/discover-buyers`.
