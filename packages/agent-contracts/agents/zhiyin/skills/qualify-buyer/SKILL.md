---
schema_version: 1
name: qualify-buyer
description: Apply non-compensating hard gates to a scored buyer and assign rejected, needs-enrichment, qualified-company, nurture, outreach-ready, or priority.
agent_id: zhiyin
version: 1.0.0
stage: 3
risk_level: critical
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - evidence.read
  - lead.write-score
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - lieying/enrich-buyer-contacts
  - zhiyin/form-value-hypothesis
---

# Qualify Buyer

## Hard Gates

- Require buyer-product fit at least 70 for any qualified state.
- Require company identity at least 75 and evidence confidence at least 70.
- Require contact confidence at least 60 for outreach-ready or priority.
- Require overall opportunity at least 80 and purchase timing at least 65 for priority.
- Fail closed on explicit product mismatch, excluded buyer type, closed business, irreconcilable identity, suppression, hard bounce, complaint, prohibited outreach, or expired critical evidence.
- Never let overall opportunity compensate for a failed dimension.

## Decisions

- Assign `rejected` for an evidenced mismatch or prohibition.
- Assign `needs_enrichment` for plausible but missing, stale, or conflicting evidence.
- Assign `qualified_company` when product, identity, and evidence gates pass but contact confidence is below 60.
- Assign `nurture` when genuine fit and identity pass but current timing is weak.
- Assign `outreach_ready` when all fit, identity, evidence, contact, suppression, and compliance gates pass.
- Assign `priority` only when outreach-ready, overall opportunity is at least 80, and timing is at least 65.

## Procedure

1. Validate that the score snapshot and evidence share tenant, company, profile, and model versions.
2. Evaluate exclusions and compliance facts before numeric thresholds.
3. Assign exactly one decision and persist the stage transition with reasons.
4. Route contact gaps to 猎影 and qualified states to value-hypothesis formation.

## Output

Return the qualification result, failed/passed gates, evidence references, reasons, warnings, and immutable versions.
