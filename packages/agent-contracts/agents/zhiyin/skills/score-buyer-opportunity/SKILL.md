---
schema_version: 1
name: score-buyer-opportunity
description: Compute deterministic product fit, purchase timing, company identity, contact confidence, evidence confidence, and overall opportunity from a versioned profile and normalized evidence.
agent_id: zhiyin
version: 2.0.0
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
  - lieying/verify-company-identity
  - lieying/enrich-buyer-contacts
---

# Score Buyer Opportunity

## Authority and scope

Use the authoritative deterministic `qualification-v2.1/2.1.0` evaluator for every score. Its model configuration, weights, thresholds, hard gates, freshness policy, and evidence-gap rules are versioned in code and must not be copied into this contract or reimplemented by the Agent. Never ask a language model to calculate or fill missing scores.

The score projection covers buyer-product fit, purchase timing, company identity, contact confidence, evidence coverage, evidence confidence, conflicts, gaps, supporting evidence, and ignored evidence. Preserve `UNKNOWN`, `STALE`, and `CONTRADICTED` as explicit states; do not convert them to false or compensate for them with another dimension.

## Procedure

1. Bind inputs to the exact Xiwei `product_qualification_profile_ref` (tenant, product, version, native and content fingerprints) and the Lieying `verified_company_identity` artifact (tenant, resolved company, version, fingerprints), and open the bound Xiwei profile content.
2. Derive every V2.1 per-criterion judgement from that profile plus the supplied raw buyer facts and source evidence through the canonical input assembler. A historical caller-supplied `signals` object may be present during migration, but it is ignored and is never authoritative.
3. Require `context.as_of` to equal the normalized V2.1 `evaluatedAt`; close every derived evaluator evidence ID with exactly one same-tenant evidence reference, and reject lineage or evidence bytes that do not match the declared non-judgement binding.
4. Cross-check the derived company-identity judgements and conflicts against the bound Lieying `verified_company_identity` artifact; fail closed on contradiction.
5. Stop without any artifact when no current usable structured evidence exists or all critical evidence is stale at the caller as-of.
6. Call the `qualification-v2.1/2.1.0` evaluator exactly once; never copy its model numbers, thresholds, gates, or scoring tables.
7. Persist an immutable score snapshot with dimensions, overall strength, evidence coverage and confidence, hard-failure facts, conflicts, evidence gaps, supporting and ignored evidence, model/profile/as-of/input fingerprints, the canonical evaluator input snapshot needed for replay, and the evaluator decision binding (terminal status plus a hash of the authoritative decision-bearing result). The binding is not a copied decision tree or a raw score decision.

## Output

Return exactly one score artifact per scored run. The artifact must never contain `decision`, `decisionConfidence`, `hardGates`, lead stage, action, eligibility, or send recommendation — those belong to qualify-buyer. Completed runs record only the `zhiyin/qualify-buyer` intent; `NEEDS_ENRICHMENT` runs record only deterministic enrichment intents (identity gaps to 猎影 verification, contact gaps to 猎影 contact enrichment).
