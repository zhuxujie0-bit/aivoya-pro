---
schema_version: 1
name: score-buyer-opportunity
description: Compute deterministic product fit, purchase timing, company identity, contact confidence, evidence confidence, and overall opportunity from a versioned profile and normalized evidence.
agent_id: zhiyin
version: 1.0.0
stage: 3
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - evidence.read
  - lead.write-score
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - zhiyin/qualify-buyer
---

# Score Buyer Opportunity

## Scoring Contract

Use deterministic rules. Never ask a language model to calculate or fill missing scores.

### Buyer-product fit · 35%

- Product identity, 12 points: exact relevant HS code or explicit product trade evidence; verified product-family matches receive partial credit; keyword similarity alone receives no qualifying credit.
- Technical compatibility, 8 points: materials, dimensions, tolerances, standards, certifications, packaging, and regulatory needs match proven seller capabilities.
- Application compatibility, 5 points: the company manufactures, distributes, installs, or sells a product that consumes the seller's product.
- Buyer archetype, 5 points: the company performs a profile-approved purchasing role and is not an excluded intermediary.
- Commercial compatibility, 3 points: plausible MOQ, order volume, cadence, and price position.
- Operational compatibility, 2 points: supported geography, capacity, lead time, shipping, and service requirements.

Normalize the subtotal to 0-100. Set a hard failure for missing required capabilities, explicit exclusions, wrong buyer type, or semantic-only similarity.

### Purchase timing · 25%

Score relevant shipment recency, current-versus-prior frequency and trend, estimated replenishment cadence, expansion or sourcing triggers, and evidence-backed supplier-change potential. Give full default recency credit within 90 days, declining credit through 180 and 365 days, and no current-timing credit beyond the profile window. Never treat supplier concentration alone as switching intent.

### Company identity · 20%

Score cross-source agreement across provider IDs, name, domain, phone, address, geography, operating status, website ownership, business category, freshness, and contradictions.

### Contact confidence · 20%

Score purchasing influence and seniority, employment/domain match, verified reachable channels, freshness, and source corroboration. Missing contacts score zero without rejecting an otherwise qualified company.

### Evidence confidence · independent

Measure source quality, component coverage, freshness, corroboration, and contradiction severity. Do not add this number to opportunity.

## Procedure

1. Bind inputs to immutable product-profile and scoring-model versions.
2. Reject expired or tenant-mismatched evidence before calculation.
3. Calculate every component and weighted overall opportunity.
4. Persist an immutable score snapshot with reasons, warnings, evidence IDs, and capture dates.

## Output

Return all dimension scores, subcomponents, overall opportunity, evidence confidence, hard-gate facts, and versions. Do not assign the final qualification decision in this skill.
