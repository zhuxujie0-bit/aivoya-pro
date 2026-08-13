import { describe, expect, it } from 'vitest'

import type {
  CanonicalBuyerSource,
  CanonicalProductProfileSource,
  CanonicalSourceEvidence,
  ProvenancedValue,
} from './canonical-input-assembler.js'
import {
  createProductQualificationProfile,
  notApplicableProfileFact,
  observedProfileFact,
  type ProductQualificationProfile,
} from './product-qualification-profile.js'
import {
  runHistoricalQualificationShadow,
  serializeHistoricalShadowReportCsv,
  serializeHistoricalShadowReportJson,
  type HistoricalQualificationReadRepository,
} from './historical-shadow-runner.js'

const AT = '2026-08-07T00:00:00.000Z'

// Captured from detached baseline d2d7e71 before runner delegation; the
// temporary baseline worktree/capture test was removed after extraction.
const BASELINE_GOLDEN_JSON = String.raw`
{
  "evaluatedAt": "2026-08-07T00:00:00.000Z",
  "failures": [],
  "mode": "READ_ONLY_HISTORICAL_SHADOW",
  "product": {
    "effectiveAt": "2026-08-01T00:00:00.000Z",
    "id": "product-a",
    "persistenceStatus": "DURABLE",
    "profileFingerprint": "9eefe1e23f6f61b21382af4ef5c290a6aab2b9c0abf77af498e58f2f9f20d50d",
    "profileId": "persisted-product-a/2.1/knowledge-abcd",
    "profileSource": "PERSISTED_VERSION",
    "profileVersion": "product-a/2.1/knowledge-abcd"
  },
  "records": [
    {
      "assemblyWarnings": [
        "suppression_absence_is_not_consent"
      ],
      "comparison": {
        "category": "LEGACY_AND_V2_AGREE_HIGH",
        "comparedAgainst": "search_lead_priority",
        "comparisonKind": "directional_only",
        "decisionDisagreement": false,
        "legacyReferenceScore": 88,
        "reasonCategories": [
          "legacy_semantics_directional_only",
          "missing_or_stale_evidence"
        ],
        "v2OverallDelta": 12
      },
      "identity": {
        "buyerId": "buyer-a",
        "companyId": "company-a",
        "contactId": "contact-a",
        "leadId": "lead-a",
        "productId": "product-a",
        "profileVersion": "product-a/1/knowledge-abcd",
        "tenantId": "tenant-a"
      },
      "legacy": {
        "crm": {
          "credibility": 90,
          "maturity": 85,
          "priority": 87,
          "ruleVersion": "lead-scoring/v1"
        },
        "searchLead": {
          "credibility": 90,
          "maturity": 86,
          "priority": 88,
          "reasons": [
            "Verified legacy fixture"
          ]
        }
      },
      "profile": {
        "effectiveAt": "2026-08-01T00:00:00.000Z",
        "fingerprint": "9eefe1e23f6f61b21382af4ef5c290a6aab2b9c0abf77af498e58f2f9f20d50d",
        "id": "persisted-product-a/2.1/knowledge-abcd",
        "persistenceStatus": "DURABLE",
        "schemaVersion": "product-qualification-profile/2.2.0",
        "source": "PERSISTED_VERSION",
        "version": "product-a/2.1/knowledge-abcd"
      },
      "qualificationV2": {
        "buyerProductFit": 100,
        "companyIdentity": 100,
        "contactConfidence": 100,
        "contradictions": [],
        "decision": "PRIORITY",
        "evaluatedAt": "2026-08-07T00:00:00.000Z",
        "evidenceConfidence": 95,
        "evidenceReferences": [
          "canonical-product",
          "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c",
          "legacy-scoped:8ea28724bc40a3ce20fdb0c0c59f988721d263c64512df849b514c6df3ff74a4",
          "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
        ],
        "failedGates": [],
        "hardFailureFacts": [],
        "ignoredOrExpiredEvidence": [],
        "inputFingerprint": "6b7a4a74b90e124f5dad3d0e199cdae82771bf0359f51bf228818bb4684c53a6",
        "missingEvidenceWarnings": [
          "suppression_absence_is_not_consent"
        ],
        "overall": 100,
        "passedGates": [
          "buyer_product_fit",
          "company_identity",
          "contact_confidence",
          "evidence_confidence",
          "priority_timing",
          "priority_overall",
          "compliance",
          "identity_conflicts",
          "critical_evidence_freshness"
        ],
        "productQualificationProfileVersion": "product-a/1/knowledge-abcd",
        "purchaseTiming": 100,
        "reasons": [
          "All outreach and priority gates pass."
        ],
        "scoringModelVersion": "qualification-v2/1.0.0"
      },
      "qualificationV21": {
        "conflicts": [],
        "decision": "PRIORITY",
        "decisionConfidence": "HIGH",
        "dimensions": {
          "buyerProductFit": {
            "components": [
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "canonical-product",
                  "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
                ],
                "explanation": "Exact normalized name, family, or HS-code equality is used.",
                "ignoredEvidence": [],
                "key": "product_identity",
                "maxScore": 12,
                "score": 12,
                "state": "INFERRED"
              },
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "canonical-product",
                  "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
                ],
                "explanation": "Mandatory certifications are compared by exact normalized value.",
                "ignoredEvidence": [],
                "key": "technical_compatibility",
                "maxScore": 8,
                "score": 8,
                "state": "INFERRED"
              },
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "canonical-product",
                  "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
                ],
                "explanation": "application compatibility uses exact normalized structured values.",
                "ignoredEvidence": [],
                "key": "application_compatibility",
                "maxScore": 5,
                "score": 5,
                "state": "INFERRED"
              },
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "canonical-product",
                  "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c"
                ],
                "explanation": "Only an explicit stored buyer type is compared; no website inference occurs.",
                "ignoredEvidence": [],
                "key": "buyer_archetype",
                "maxScore": 5,
                "score": 5,
                "state": "INFERRED"
              },
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "canonical-product",
                  "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
                ],
                "explanation": "Known buyer order size is compared with known seller MOQ.",
                "ignoredEvidence": [],
                "key": "commercial_compatibility",
                "maxScore": 3,
                "score": 3,
                "state": "INFERRED"
              },
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "canonical-product",
                  "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
                ],
                "explanation": "Known destination and annual volume are checked against structured seller constraints.",
                "ignoredEvidence": [],
                "key": "operational_compatibility",
                "maxScore": 2,
                "score": 2,
                "state": "INFERRED"
              }
            ],
            "confidence": 80.75,
            "coverage": 100,
            "evidenceRefs": [
              "canonical-product",
              "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c",
              "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
            ],
            "ignoredEvidence": [],
            "score": 100
          },
          "companyIdentity": {
            "components": [
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c"
                ],
                "explanation": "Stable provider identifiers.",
                "ignoredEvidence": [],
                "key": "provider_identifiers",
                "maxScore": 15,
                "score": 15,
                "state": "OBSERVED"
              },
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c"
                ],
                "explanation": "Company name agreement.",
                "ignoredEvidence": [],
                "key": "name_agreement",
                "maxScore": 10,
                "score": 10,
                "state": "OBSERVED"
              },
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c"
                ],
                "explanation": "Company domain agreement.",
                "ignoredEvidence": [],
                "key": "domain_agreement",
                "maxScore": 20,
                "score": 20,
                "state": "OBSERVED"
              },
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c"
                ],
                "explanation": "Company phone agreement.",
                "ignoredEvidence": [],
                "key": "phone_agreement",
                "maxScore": 10,
                "score": 10,
                "state": "OBSERVED"
              },
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c"
                ],
                "explanation": "Company address agreement.",
                "ignoredEvidence": [],
                "key": "address_agreement",
                "maxScore": 10,
                "score": 10,
                "state": "OBSERVED"
              },
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c"
                ],
                "explanation": "Company geography agreement.",
                "ignoredEvidence": [],
                "key": "geography_agreement",
                "maxScore": 5,
                "score": 5,
                "state": "OBSERVED"
              },
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c"
                ],
                "explanation": "Stored operating status.",
                "ignoredEvidence": [],
                "key": "operating_status",
                "maxScore": 15,
                "score": 15,
                "state": "OBSERVED"
              },
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c"
                ],
                "explanation": "Stored website ownership verification.",
                "ignoredEvidence": [],
                "key": "website_ownership",
                "maxScore": 10,
                "score": 10,
                "state": "OBSERVED"
              },
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c"
                ],
                "explanation": "Company business category.",
                "ignoredEvidence": [],
                "key": "business_category",
                "maxScore": 5,
                "score": 5,
                "state": "OBSERVED"
              }
            ],
            "confidence": 95,
            "coverage": 100,
            "evidenceRefs": [
              "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c"
            ],
            "ignoredEvidence": [],
            "score": 100
          },
          "contactConfidence": {
            "components": [
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:8ea28724bc40a3ce20fdb0c0c59f988721d263c64512df849b514c6df3ff74a4"
                ],
                "explanation": "Deterministic purchasing-title terms are used.",
                "ignoredEvidence": [],
                "key": "purchasing_influence",
                "maxScore": 25,
                "score": 25,
                "state": "INFERRED"
              },
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:8ea28724bc40a3ce20fdb0c0c59f988721d263c64512df849b514c6df3ff74a4"
                ],
                "explanation": "Deterministic seniority-title terms are used.",
                "ignoredEvidence": [],
                "key": "seniority",
                "maxScore": 15,
                "score": 15,
                "state": "INFERRED"
              },
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:8ea28724bc40a3ce20fdb0c0c59f988721d263c64512df849b514c6df3ff74a4"
                ],
                "explanation": "Stored employment/domain verification.",
                "ignoredEvidence": [],
                "key": "employment_domain_match",
                "maxScore": 25,
                "score": 25,
                "state": "OBSERVED"
              },
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:8ea28724bc40a3ce20fdb0c0c59f988721d263c64512df849b514c6df3ff74a4"
                ],
                "explanation": "Stored channel verification.",
                "ignoredEvidence": [],
                "key": "verified_reachable_channels",
                "maxScore": 20,
                "score": 20,
                "state": "OBSERVED"
              },
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:8ea28724bc40a3ce20fdb0c0c59f988721d263c64512df849b514c6df3ff74a4"
                ],
                "explanation": "Contact freshness uses caller-supplied evaluation time.",
                "ignoredEvidence": [],
                "key": "freshness",
                "maxScore": 10,
                "score": 10,
                "state": "INFERRED"
              },
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:8ea28724bc40a3ce20fdb0c0c59f988721d263c64512df849b514c6df3ff74a4"
                ],
                "explanation": "Two independent stored sources receive full corroboration.",
                "ignoredEvidence": [],
                "key": "corroboration",
                "maxScore": 5,
                "score": 5,
                "state": "INFERRED"
              }
            ],
            "confidence": 87.16,
            "coverage": 100,
            "evidenceRefs": [
              "legacy-scoped:8ea28724bc40a3ce20fdb0c0c59f988721d263c64512df849b514c6df3ff74a4"
            ],
            "ignoredEvidence": [],
            "score": 100
          },
          "purchaseTiming": {
            "components": [
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
                ],
                "explanation": "Import recency uses caller-supplied evaluation time.",
                "ignoredEvidence": [],
                "key": "shipment_recency",
                "maxScore": 40,
                "score": 40,
                "state": "INFERRED"
              },
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
                ],
                "explanation": "Both current and previous structured shipment counts are required.",
                "ignoredEvidence": [],
                "key": "frequency_trend",
                "maxScore": 25,
                "score": 25,
                "state": "INFERRED"
              },
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
                ],
                "explanation": "Cadence uses a stored interval.",
                "ignoredEvidence": [],
                "key": "replenishment_cadence",
                "maxScore": 15,
                "score": 15,
                "state": "INFERRED"
              },
              {
                "confidence": 95,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
                ],
                "explanation": "Stored sourcing trigger.",
                "ignoredEvidence": [],
                "key": "sourcing_trigger",
                "maxScore": 10,
                "score": 10,
                "state": "OBSERVED"
              },
              {
                "confidence": 80.75,
                "coverage": 100,
                "evidenceRefs": [
                  "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
                ],
                "explanation": "Explicit supplier additions and removals are used.",
                "ignoredEvidence": [],
                "key": "supplier_change_potential",
                "maxScore": 10,
                "score": 10,
                "state": "INFERRED"
              }
            ],
            "confidence": 82.18,
            "coverage": 100,
            "evidenceRefs": [
              "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
            ],
            "ignoredEvidence": [],
            "score": 100
          }
        },
        "evaluatedAt": "2026-08-07T00:00:00.000Z",
        "evidenceGaps": [],
        "hardFailureFacts": [],
        "hardGates": [
          {
            "actual": 100,
            "explanation": "Known buyer-product fit must be at least 70.",
            "key": "buyer_product_fit",
            "passed": true,
            "required": 70
          },
          {
            "actual": 100,
            "explanation": "Known company identity must be at least 75.",
            "key": "company_identity",
            "passed": true,
            "required": 75
          },
          {
            "actual": 100,
            "explanation": "Known contact confidence must be at least 60 for outreach.",
            "key": "contact_confidence",
            "passed": true,
            "required": 60
          },
          {
            "actual": 85.24,
            "explanation": "Confidence in known evidence must be at least 70.",
            "key": "evidence_confidence",
            "passed": true,
            "required": 70
          },
          {
            "actual": 100,
            "explanation": "Known purchase timing must be at least 65 for priority.",
            "key": "priority_timing",
            "passed": true,
            "required": 65
          },
          {
            "actual": 100,
            "explanation": "Known qualification strength must be at least 80 for priority.",
            "key": "priority_overall",
            "passed": true,
            "required": 80
          },
          {
            "actual": null,
            "explanation": "No confirmed compliance failure may be present.",
            "key": "compliance",
            "passed": true,
            "required": null
          },
          {
            "actual": null,
            "explanation": "Material identity conflicts must be resolved.",
            "key": "identity_conflicts",
            "passed": true,
            "required": null
          },
          {
            "actual": null,
            "explanation": "Critical evidence must be current.",
            "key": "critical_evidence_freshness",
            "passed": true,
            "required": null
          },
          {
            "actual": null,
            "explanation": "High-impact facts must not be unknown, stale, or contradicted.",
            "key": "high_impact_evidence",
            "passed": true,
            "required": null
          }
        ],
        "ignoredEvidence": [],
        "inputFingerprint": "3f260c28e96d662c22c0a2ebe7098521be7b90b9583fc552a923f790b915488f",
        "overall": {
          "evidenceConfidence": 85.24,
          "evidenceCoverage": 100,
          "qualificationStrength": 100
        },
        "productQualificationProfileFingerprint": "9eefe1e23f6f61b21382af4ef5c290a6aab2b9c0abf77af498e58f2f9f20d50d",
        "productQualificationProfileVersion": "product-a/2.1/knowledge-abcd",
        "reasons": [
          "All outreach and priority gates pass with no high-impact evidence gap."
        ],
        "scoringModelFingerprint": "83a8e56d3168bd2067486ff22a71e98b246b63daa2d1508bad03c2a382556be7",
        "scoringModelVersion": "qualification-v2.1/2.1.0",
        "supportingEvidenceRefs": [
          "canonical-product",
          "legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c",
          "legacy-scoped:8ea28724bc40a3ce20fdb0c0c59f988721d263c64512df849b514c6df3ff74a4",
          "legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885"
        ],
        "warnings": []
      },
      "suppressionEvidenceRefs": []
    }
  ],
  "requested": {
    "buyerId": "buyer-a",
    "limit": 1,
    "profileVersion": null
  },
  "summary": {
    "assembled": 1,
    "disagreementCounts": {
      "LEGACY_AND_V2_AGREE_HIGH": 1
    },
    "failed": 0
  },
  "tenantId": "tenant-a"
}
`.slice(1)

const BASELINE_GOLDEN_CSV = String.raw`
tenant_id,product_id,profile_version,buyer_id,lead_id,company_id,contact_id,legacy_buyer_intelligence_score,legacy_search_priority,legacy_crm_priority,legacy_reasons,v2_buyer_product_fit,v2_purchase_timing,v2_company_identity,v2_contact_confidence,v2_evidence_confidence,v2_overall,v2_decision,passed_gates,failed_gates,evidence_references,ignored_or_expired_evidence,contradictions,missing_evidence_warnings,hard_failure_facts,disagreement_category,disagreement_reasons,input_fingerprint,v21_buyer_product_fit_score,v21_buyer_product_fit_coverage,v21_buyer_product_fit_confidence,v21_purchase_timing_score,v21_purchase_timing_coverage,v21_purchase_timing_confidence,v21_company_identity_score,v21_company_identity_coverage,v21_company_identity_confidence,v21_contact_confidence_score,v21_contact_confidence_coverage,v21_contact_confidence_confidence,v21_qualification_strength,v21_evidence_coverage,v21_evidence_confidence,v21_decision,v21_decision_confidence,v21_failed_gates,v21_evidence_gaps,v21_ignored_evidence,v21_profile_version,v21_profile_fingerprint,v21_model_version,v21_model_fingerprint,v21_input_fingerprint,profile_id,profile_source,profile_persistence_status,profile_effective_at,profile_schema_version
tenant-a,product-a,product-a/1/knowledge-abcd,buyer-a,lead-a,company-a,contact-a,,88,87,Verified legacy fixture,100,100,100,100,95,100,PRIORITY,buyer_product_fit | company_identity | contact_confidence | evidence_confidence | priority_timing | priority_overall | compliance | identity_conflicts | critical_evidence_freshness,,canonical-product | legacy-scoped:77272a61136c2db50089dce89a9fc7bf113e6fc7a814d5e9452b0f4ef7b4318c | legacy-scoped:8ea28724bc40a3ce20fdb0c0c59f988721d263c64512df849b514c6df3ff74a4 | legacy-scoped:d6a4cce2c1ac0986897b70974e8e9599623ac75f72bfe76e7f2679c0af44e885,,,suppression_absence_is_not_consent,,LEGACY_AND_V2_AGREE_HIGH,legacy_semantics_directional_only | missing_or_stale_evidence,6b7a4a74b90e124f5dad3d0e199cdae82771bf0359f51bf228818bb4684c53a6,100,100,80.75,100,100,82.18,100,100,95,100,100,87.16,100,100,85.24,PRIORITY,HIGH,,,,product-a/2.1/knowledge-abcd,9eefe1e23f6f61b21382af4ef5c290a6aab2b9c0abf77af498e58f2f9f20d50d,qualification-v2.1/2.1.0,83a8e56d3168bd2067486ff22a71e98b246b63daa2d1508bad03c2a382556be7,3f260c28e96d662c22c0a2ebe7098521be7b90b9583fc552a923f790b915488f,persisted-product-a/2.1/knowledge-abcd,PERSISTED_VERSION,DURABLE,2026-08-01T00:00:00.000Z,product-qualification-profile/2.2.0
`.slice(1)

describe('historical Qualification V2 shadow runner', () => {
  it('runs one explicitly scoped buyer and explains legacy/V2 agreement', async () => {
    const repository = readRepository([buyer('tenant-a', 'buyer-a')])

    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      buyerId: 'buyer-a',
      evaluatedAt: AT,
      repository,
    })

    expect(report.records).toHaveLength(1)
    expect(report.records[0]).toMatchObject({
      identity: { tenantId: 'tenant-a', productId: 'product-a', buyerId: 'buyer-a' },
      legacy: { searchLead: { priority: 88 } },
      qualificationV2: { decision: 'PRIORITY', overall: 100 },
      qualificationV21: {
        decision: 'PRIORITY',
        overall: { qualificationStrength: 100, evidenceCoverage: 100 },
        productQualificationProfileFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
      profile: {
        id: 'persisted-product-a/2.1/knowledge-abcd',
        version: 'product-a/2.1/knowledge-abcd',
        source: 'PERSISTED_VERSION',
        persistenceStatus: 'DURABLE',
      },
      comparison: {
        category: 'LEGACY_AND_V2_AGREE_HIGH',
        comparedAgainst: 'search_lead_priority',
        comparisonKind: 'directional_only',
      },
    })
    expect(report.records[0]?.qualificationV2.passedGates.length).toBeGreaterThan(0)
    expect(report.records[0]?.qualificationV2.failedGates).toEqual([])
    expect(report.records[0]?.qualificationV21.evidenceGaps).toEqual([])
  })

  it('keeps a tenant-mismatched buyer out of the successful batch', async () => {
    const repository = readRepository([
      buyer('tenant-a', 'buyer-a'),
      buyer('tenant-b', 'buyer-b'),
    ])

    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      limit: 2,
      evaluatedAt: AT,
      repository,
    })

    expect(report.records.map(({ identity }) => identity.buyerId)).toEqual(['buyer-a'])
    expect(report.failures).toEqual([{
      buyerId: 'buyer-b',
      code: 'TENANT_MISMATCH',
      reasons: ['buyer:company-b'],
    }])
  })

  it('classifies a legacy-high suppressed buyer as LEGACY_HIGH_V2_REJECTED', async () => {
    const suppressed = buyer('tenant-a', 'buyer-suppressed')
    suppressed.buyer.suppression = [{ kind: 'unsubscribe', channel: 'email', evidenceKey: 'suppression' }]

    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      buyerId: 'buyer-suppressed',
      evaluatedAt: AT,
      repository: readRepository([suppressed]),
    })

    expect(report.records[0]?.comparison.category).toBe('LEGACY_HIGH_V2_REJECTED')
    expect(report.records[0]?.comparison.reasonCategories).toContain('suppression_or_compliance_gate')
    expect(report.records[0]?.qualificationV2.failedGates).toContain('compliance')
    expect(report.records[0]?.qualificationV2.evidenceReferences).toContain('canonical-suppression')
  })

  it('reports insufficient evidence instead of forcing a numeric comparison', async () => {
    const sparse = buyer('tenant-a', 'buyer-sparse')
    sparse.buyer.trade = undefined
    sparse.buyer.contact = undefined
    sparse.buyer.legacy = undefined

    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      buyerId: 'buyer-sparse',
      evaluatedAt: AT,
      repository: readRepository([sparse]),
    })

    expect(report.records[0]?.comparison.category).toBe('INSUFFICIENT_EVIDENCE')
    expect(report.records[0]?.qualificationV2.missingEvidenceWarnings).toEqual(expect.arrayContaining([
      'purchase_timing_evidence_missing',
      'contact_evidence_missing',
    ]))
  })

  it('generates deterministic JSON with complete review fields', async () => {
    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      limit: 1,
      evaluatedAt: AT,
      repository: readRepository([buyer('tenant-a', 'buyer-a')]),
    })

    const first = serializeHistoricalShadowReportJson(report)
    const second = serializeHistoricalShadowReportJson(structuredClone(report))
    const parsed = JSON.parse(first) as Record<string, unknown>

    expect(second).toBe(first)
    expect(parsed).toMatchObject({ mode: 'READ_ONLY_HISTORICAL_SHADOW', tenantId: 'tenant-a' })
    expect(first).toContain('inputFingerprint')
    expect(first).toContain('reasonCategories')
  })

  it('matches the complete pre-refactor d2d7e71 JSON and CSV byte goldens', async () => {
    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      buyerId: 'buyer-a',
      evaluatedAt: AT,
      repository: readRepository([buyer('tenant-a', 'buyer-a')]),
    })

    expect(serializeHistoricalShadowReportJson(report)).toBe(BASELINE_GOLDEN_JSON)
    expect(serializeHistoricalShadowReportCsv(report)).toBe(BASELINE_GOLDEN_CSV)
  })

  it('generates one reviewable CSV row per successful buyer with escaped explanations', async () => {
    const record = buyer('tenant-a', 'buyer-a')
    record.buyer.legacy!.searchLead!.reasons = ['Verified, but directional only']
    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      limit: 1,
      evaluatedAt: AT,
      repository: readRepository([record]),
    })

    const csv = serializeHistoricalShadowReportCsv(report)
    const lines = csv.trim().split('\n')

    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('v2_buyer_product_fit')
    expect(lines[0]).toContain('v21_buyer_product_fit_coverage')
    expect(lines[0]).toContain('v21_profile_fingerprint')
    expect(lines[0]).toContain('failed_gates')
    expect(lines[1]).toContain('LEGACY_AND_V2_AGREE_HIGH')
    expect(lines[1]).toContain('"Verified, but directional only"')
  })

  it('has no persistence capability and does not mutate repository records', async () => {
    const records = [buyer('tenant-a', 'buyer-a')]
    const before = structuredClone(records)
    const repository = readRepository(records)

    await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      limit: 1,
      evaluatedAt: AT,
      repository,
    })

    expect(records).toEqual(before)
    expect(Object.keys(repository).sort()).toEqual(['getProductProfile', 'listBuyers'])
  })

  it('replays v1 byte-identically after v2 exists and selects v2 only after its effective timestamp', async () => {
    const records = [buyer('tenant-a', 'buyer-a')]
    const v1 = qualificationProfile('tenant-a', 'product-a')
    const v2Draft = structuredClone(v1)
    v2Draft.profileVersion = 'product-a/2.2/knowledge-efgh'
    v2Draft.commercial.minimumOrderQuantity = observedProfileFact(1_000, ['canonical-product'])
    const v2 = createProductQualificationProfile(v2Draft)
    const repository = readRepository(records, [
      { profile: v1, id: 'persisted-v1', effectiveAt: '2026-08-01T00:00:00.000Z' },
      { profile: v2, id: 'persisted-v2', effectiveAt: '2026-08-03T00:00:00.000Z' },
    ])

    const original = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a', productId: 'product-a', buyerId: 'buyer-a',
      evaluatedAt: '2026-08-02T00:00:00.000Z', repository,
    })
    const replay = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a', productId: 'product-a', buyerId: 'buyer-a',
      evaluatedAt: '2026-08-02T00:00:00.000Z', repository,
    })
    const current = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a', productId: 'product-a', buyerId: 'buyer-a',
      evaluatedAt: '2026-08-04T00:00:00.000Z', repository,
    })

    expect(serializeHistoricalShadowReportJson(replay)).toBe(serializeHistoricalShadowReportJson(original))
    expect(original.records[0]?.profile.id).toBe('persisted-v1')
    expect(current.records[0]?.profile.id).toBe('persisted-v2')
    expect(current.records[0]?.qualificationV21.productQualificationProfileFingerprint)
      .not.toBe(original.records[0]?.qualificationV21.productQualificationProfileFingerprint)
    expect(current.records[0]?.qualificationV21.inputFingerprint)
      .not.toBe(original.records[0]?.qualificationV21.inputFingerprint)
  })
})

function readRepository(
  records: HistoricalBuyerFixture[],
  profiles: Array<{ profile: ProductQualificationProfile; id: string; effectiveAt: string }> = [{
    profile: qualificationProfile('tenant-a', 'product-a'),
    id: 'persisted-product-a/2.1/knowledge-abcd',
    effectiveAt: '2026-08-01T00:00:00.000Z',
  }],
): HistoricalQualificationReadRepository {
  return {
    async getProductProfile({ tenantId, productId, profileVersion, effectiveAt }) {
      const selected = [...profiles]
        .filter((item) => item.profile.tenantId === tenantId && item.profile.productId === productId)
        .filter((item) => !profileVersion || item.profile.profileVersion === profileVersion)
        .filter((item) => !effectiveAt || item.effectiveAt <= effectiveAt)
        .sort((left, right) => right.effectiveAt.localeCompare(left.effectiveAt))[0]
      if (!selected) return null
      return {
        profile: profile(tenantId, productId),
        qualificationProfile: selected.profile,
        evidence: productEvidence(tenantId),
        qualificationProfileEvidence: productEvidence(tenantId),
        profileId: selected.id,
        profileSource: 'PERSISTED_VERSION',
        persistenceStatus: 'DURABLE',
        effectiveAt: selected.effectiveAt,
        schemaVersion: 'product-qualification-profile/2.2.0',
        warnings: [],
      }
    },
    async listBuyers({ buyerId, limit }) {
      return records.filter((record) => !buyerId || record.buyer.buyerId === buyerId).slice(0, limit)
    },
  }
}

interface HistoricalBuyerFixture {
  buyer: CanonicalBuyerSource
  evidence: CanonicalSourceEvidence[]
}

function buyer(tenantId: string, buyerId: string): HistoricalBuyerFixture {
  const suffix = buyerId.replace('buyer-', '')
  return {
    buyer: {
      tenantId,
      buyerId,
      leadId: `lead-${suffix}`,
      company: {
        id: `company-${suffix}`,
        name: fact('Acme Bearings', ['company']),
        aliases: fact(['Acme Bearings LLC'], ['company']),
        domain: fact('acme.example', ['company']),
        phone: fact('+1 555 0100', ['company']),
        address: fact('1 Main St', ['company']),
        geography: fact('US', ['company']),
        category: fact('distributor', ['company']),
        buyerType: fact('distributor', ['company']),
        operatingStatus: fact('operating', ['company']),
        websiteOwned: fact(true, ['company']),
        providerIdentifiers: fact(['outscraper:1', 'importyeti:1'], ['company']),
        conflicts: [],
      },
      trade: {
        matchedProductNames: fact(['industrial bearing'], ['trade']),
        matchedHsCodes: fact(['848210'], ['trade']),
        applications: fact(['industrial motion'], ['trade']),
        technicalRequirements: fact(['iso 9001'], ['trade']),
        requiredCertifications: fact(['iso 9001'], ['trade']),
        requiredMinimumOrderQuantity: fact(500, ['trade']),
        requiredAnnualVolume: fact(10_000, ['trade']),
        destinationGeography: fact('US', ['trade']),
        latestImportAt: fact('2026-07-20T00:00:00.000Z', ['trade']),
        currentShipmentCount: fact(24, ['trade']),
        previousShipmentCount: fact(16, ['trade']),
        replenishmentCadenceDays: fact(30, ['trade']),
        sourcingTrigger: fact(true, ['trade']),
        supplierAdditions: fact(1, ['trade']),
        supplierRemovals: fact(1, ['trade']),
      },
      contact: {
        id: `contact-${suffix}`,
        fullName: fact('Pat Buyer', ['contact']),
        title: fact('Procurement Director', ['contact']),
        employmentDomainMatch: fact(true, ['contact']),
        email: fact('pat@acme.example', ['contact']),
        emailVerification: fact('verified', ['contact']),
        verifiedAt: fact('2026-08-01T00:00:00.000Z', ['contact']),
        sourceCount: fact(2, ['contact']),
      },
      suppression: [],
      legacy: {
        searchLead: { credibility: 90, maturity: 86, priority: 88, reasons: ['Verified legacy fixture'] },
        crm: { ruleVersion: 'lead-scoring/v1', credibility: 90, maturity: 85, priority: 87 },
      },
    },
    evidence: [
      evidence(tenantId, 'company', `company-${suffix}`),
      evidence(tenantId, 'trade', `trade-${suffix}`, { providerId: 'importyeti', expiresAt: '2026-09-01T00:00:00.000Z' }),
      evidence(tenantId, 'contact', `contact-${suffix}`, { providerId: 'zerobounce', expiresAt: '2026-09-01T00:00:00.000Z' }),
      evidence(tenantId, 'suppression', `suppression-${suffix}`, { canonicalId: 'canonical-suppression', providerId: 'suppression' }),
    ],
  }
}

function profile(tenantId: string, productId: string): CanonicalProductProfileSource {
  return {
    tenantId,
    productId,
    profileVersion: `${productId}/1/knowledge-abcd`,
    canonicalNames: fact(['industrial bearing'], ['product']),
    hsCodes: fact(['848210'], ['product']),
    applications: fact(['industrial motion'], ['product']),
    technicalCapabilities: fact(['iso 9001'], ['product']),
    certifications: fact(['iso 9001'], ['product']),
    buyerArchetypes: fact(['distributor'], ['product']),
    minimumOrderQuantity: fact(100, ['product']),
    annualCapacity: fact(100_000, ['product']),
    supportedGeographies: fact(['US'], ['product']),
  }
}

function qualificationProfile(tenantId: string, productId: string): ProductQualificationProfile {
  const strings = (value: string[]) => observedProfileFact(value, ['canonical-product'])
  const na = <T>(reason: string) => notApplicableProfileFact<T>(reason)
  return createProductQualificationProfile({
    tenantId,
    productId,
    profileVersion: `${productId}/2.1/knowledge-abcd`,
    identity: {
      canonicalName: observedProfileFact('industrial bearing', ['canonical-product']),
      aliases: strings([]),
      productFamilies: strings([]),
      hsCodes: strings(['848210']),
      applications: strings(['industrial motion']),
      industries: strings(['industrial equipment']),
    },
    capabilities: {
      certifications: strings(['iso 9001']),
      materials: na('Material compatibility is not part of this fixture.'),
      specifications: na('No additional specification comparison applies.'),
      oem: na('OEM capability does not apply.'),
      odm: na('ODM capability does not apply.'),
      privateLabel: na('Private-label capability does not apply.'),
      customization: na('Customization capability does not apply.'),
    },
    commercial: {
      minimumOrderQuantity: observedProfileFact(100, ['canonical-product']),
      viableOrderSize: na('Viable-order-size bounds are not evaluated separately.'),
      annualCapacity: observedProfileFact(100_000, ['canonical-product']),
      leadTimeDays: na('Lead time does not apply to this fixture.'),
    },
    markets: {
      targetCountries: strings(['US']),
      excludedCountries: strings([]),
      targetRegions: na('Regions are not evaluated when countries are explicit.'),
    },
    buyerTargeting: {
      preferredArchetypes: strings(['distributor']),
      acceptableArchetypes: strings([]),
      excludedArchetypes: strings(['consumer']),
    },
    disqualifiers: {
      mandatoryCertifications: strings(['iso 9001']),
      unsupportedMarkets: strings([]),
      incompatibleBuyerTypes: strings(['consumer']),
      other: na('No other deterministic disqualifier applies.'),
    },
    evidenceRefs: ['canonical-product'],
    unstructuredEvidenceRefs: [],
  })
}

function productEvidence(tenantId: string): CanonicalSourceEvidence[] {
  return [evidence(tenantId, 'product', 'product-source', { canonicalId: 'canonical-product', providerId: 'knowledge' })]
}

function evidence(
  tenantId: string,
  key: string,
  sourceId: string,
  overrides: Partial<CanonicalSourceEvidence> = {},
): CanonicalSourceEvidence {
  return {
    key,
    tenantId,
    legacyId: `legacy-${key}`,
    providerId: 'outscraper',
    sourceId,
    claim: `Evidence for ${key}.`,
    capturedAt: '2026-08-01T00:00:00.000Z',
    observedAt: '2026-08-01T00:00:00.000Z',
    confidence: 0.95,
    ...overrides,
  }
}

function fact<T>(value: T, evidenceKeys: string[]): ProvenancedValue<T> {
  return { value, evidenceKeys }
}
