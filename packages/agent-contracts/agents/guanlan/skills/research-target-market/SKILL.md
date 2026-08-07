---
schema_version: 1
name: research-target-market
description: Research a target market for an approved product profile and produce sourced buyer archetypes, demand patterns, constraints, and timing hypotheses.
agent_id: guanlan
version: 1.0.0
stage: 1
risk_level: medium
side_effect: none
requires_human_approval: false
allowed_tools:
  - market.research
  - evidence.normalize
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - guanlan/design-buyer-search
---

# Research Target Market

## Procedure

1. Read the active product profile and seller-selected geography.
2. Gather only approved market and trade evidence through `market.research`.
3. Identify buyer archetypes, applications, relevant product terms, HS codes, regional constraints, typical purchase cadence, and known disqualifiers.
4. Label estimates, ranges, statistical periods, source quality, and freshness.
5. Normalize cited market evidence without assigning company-level qualification.

## Stop or Review

Stop when the product profile is missing, the requested geography is excluded, or available sources cannot support the proposed archetypes.

## Output

Return a market brief with target and excluded buyer archetypes, search vocabulary, timing hypotheses, constraints, and evidence references.
