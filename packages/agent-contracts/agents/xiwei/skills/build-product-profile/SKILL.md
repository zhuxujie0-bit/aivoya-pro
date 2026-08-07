---
schema_version: 1
name: build-product-profile
description: Build a product-specific buyer qualification profile from normalized product evidence before market research, discovery, or scoring begins.
agent_id: xiwei
version: 1.0.0
stage: 1
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - evidence.read
  - product.write-profile
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - guanlan/research-target-market
---

# Build Product Profile

## Preconditions

Require a normalized product evidence bundle with explicit evidence for every required capability and approved claim.

## Procedure

1. Define canonical products, synonyms, HS codes, product families, applications, specifications, certifications, and regulatory constraints.
2. Define compatible alternatives separately from direct matches.
3. Define explicit exclusions for unsupported products, materials, tolerances, applications, buyer types, geographies, volumes, or service obligations.
4. Define the commercial envelope: MOQ, target order size, annual volume, price position, capacity, lead time, and delivery geography.
5. Define approved proof and claims that downstream content may use.
6. Persist a new immutable semantic version through `product.write-profile`; never overwrite an earlier profile.

## Stop or Review

Stop when required capabilities lack evidence or contradictory facts cannot be resolved. Mark the profile as proposed, not active, when material assumptions still require a human.

## Output

Return the profile version, required/compatible/excluded criteria, commercial and operational constraints, approved claims, and citations.
