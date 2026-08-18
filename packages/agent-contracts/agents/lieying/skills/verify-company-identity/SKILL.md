---
schema_version: 1
name: verify-company-identity
description: Verify one tenant-scoped discovery CandidateCompany through the shared Qualification V2.1 identity pillar, preserving evidence closure and deterministic review boundaries.
agent_id: lieying
version: 1.0.0
stage: 2
risk_level: high
side_effect: internal_write
requires_human_approval: false
allowed_tools:
  - buyer.verify-company
  - evidence.read
input_schema: input.schema.json
output_schema: output.schema.json
handoffs:
  - lieying/enrich-buyer-contacts
---

# Verify Company Identity

## Procedure

1. Validate the full CandidateCompany artifact identity, tenant/entity scope, native fingerprint, content fingerprint, and exact RawDiscoveryEvidence closure.
2. Map Candidate facts and provider identities into the shared Qualification V2.1 company-identity evaluator; do not copy its weights or introduce a second evidence-confidence threshold.
3. Preserve active contradictions and high-impact gaps for review. `isOperating=false` is not a durable closed-business assertion, and a URL is not website ownership.
4. Emit exactly one immutable verification or review artifact in file mode; handoff is output intent only and is never dispatched by this Skill.

## Stop or Review

Route `completed` only when identityStrength is at least 75, a tenant-scoped upstream `resolvedCompanyId` exists, no blocking conflict or HIGH identity gap remains, and no explicit evidence-closed business-closed assertion exists. Route `needs_review` for missing/low strength, missing resolved identity, blocking or irreconcilable conflict, explicit closure, or HIGH gaps. Route `stopped` only when all relevant evidence is stale/expired or no usable current identity evidence exists. Active contradiction is usable negative evidence and routes to review. Valid-envelope fixture integrity failures are sanitized `failed` results without artifacts or evidence projections.

## Output

Return `identityStrength`, `evidenceCoverage`, `evidenceConfidence`, all nine component results, conflicts, evidence gaps, supporting/ignored evidence IDs, unmapped facts, warnings, and the versioned artifact identity. `completed` uses `verified-company-identity/v1` and output intent `lieying/enrich-buyer-contacts`; review uses `company-identity-review/v1` and no handoff.
