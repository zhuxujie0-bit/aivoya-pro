import { describe, expect, it } from 'vitest'

import {
  computeAgentCanonicalFingerprint,
  type QualificationV21Result,
} from '@aivoya/contracts'

import {
  assembleCanonicalQualificationV21Input,
} from './canonical-input-assembler-v2-1.js'
import type {
  CanonicalBuyerSource,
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
  evaluateQualificationV21,
  QUALIFICATION_V21_MODEL_FINGERPRINT,
} from './qualification-v2-1.js'
import { executeZhiyinScoreBuyerOpportunity } from './zhiyin-agent-core.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const AS_OF = '2026-08-14T00:00:00.000Z'

describe('Zhiyin score judgement derivation', () => {
  it('keeps completed status and identical scores after caller judgements are deleted', () => {
    const bound = scoreInput()
    const withoutCallerJudgements = structuredClone(bound)
    delete (withoutCallerJudgements.data.qualificationInput as Record<string, unknown>).signals

    const boundResult = executeZhiyinScoreBuyerOpportunity(bound)
    const derivedResult = executeZhiyinScoreBuyerOpportunity(withoutCallerJudgements)

    expect(boundResult.result.status).toBe('completed')
    expect(derivedResult.result.status).toBe('completed')
    expect(scoreSummary(derivedResult)).toEqual(scoreSummary(boundResult))
    emitAcceptance('anti-binder', {
      withCallerJudgements: { status: boundResult.result.status, scores: compactScores(boundResult) },
      withoutCallerJudgements: { status: derivedResult.result.status, scores: compactScores(derivedResult) },
      scoresEqual: true,
    })
  })

  it('changes the score when underlying trade evidence changes while caller judgements stay fixed', () => {
    const baseline = scoreInput()
    const changed = structuredClone(baseline)
    changed.data.buyer.trade!.latestImportAt = fact('2024-01-01T00:00:00.000Z', ['trade'])

    const baselineResult = executeZhiyinScoreBuyerOpportunity(baseline)
    const changedResult = executeZhiyinScoreBuyerOpportunity(changed)

    expect(baselineResult.result.status).toBe('completed')
    expect(changedResult.result.status).toBe('completed')
    expect(scoreSummary(changedResult)).not.toEqual(scoreSummary(baselineResult))
    emitAcceptance('sensitivity', {
      unchangedCallerJudgements: true,
      baseline: compactScores(baselineResult),
      changedRawTradeEvidence: compactScores(changedResult),
    })
  })

  it('detects a derived company-identity judgement that contradicts the verified identity artifact', () => {
    const contradictory = scoreInput()
    delete contradictory.data.buyer.company.domain

    const execution = executeZhiyinScoreBuyerOpportunity(contradictory)

    expect(execution.result.status).toBe('failed')
    expect(execution.result.data).toMatchObject({ reasonCode: 'ZHIYIN_IDENTITY_DERIVATION_MISMATCH' })
    expect(execution.artifacts).toEqual([])
    emitAcceptance('identity-cross-check', {
      status: execution.result.status,
      reasonCode: execution.result.data.reasonCode,
      artifactCount: execution.artifacts.length,
    })
  })
})

function scoreInput() {
  const profile = productProfile()
  const buyer = buyerSource()
  const sourceEvidence = evidenceSource()
  const assembly = assembleCanonicalQualificationV21Input({
    tenantId: TENANT,
    evaluatedAt: AS_OF,
    profile,
    buyer,
    evidence: sourceEvidence,
  })
  const evaluated = evaluateQualificationV21(assembly.input)
  const identityArtifact = companyIdentityArtifact(evaluated)
  const profileArtifact = {
    adapterId: 'xiwei.product-profile-store/1',
    tenantId: TENANT,
    productId: profile.productId,
    profileVersionId: '55555555-5555-4555-8555-555555555555',
    profileVersion: profile.profileVersion,
    profileFingerprint: profile.profileFingerprint,
    semanticFingerprint: 'd'.repeat(64),
    effectiveAt: '2026-08-01T00:00:00.000Z',
    profile,
    evidence: [],
    evidenceRefs: [],
    sourceBundles: [],
  }
  return {
    context: {
      tenantId: TENANT,
      actorId: ACTOR,
      agentId: 'zhiyin',
      agentRunId: '33333333-3333-4333-8333-333333333333',
      skillRunId: '44444444-4444-4444-8444-444444444444',
      productProfileVersion: profile.profileVersion,
      productProfileFingerprint: profile.profileFingerprint,
      idempotencyKey: 'zhiyin-score-derivation',
      asOf: AS_OF,
    },
    data: {
      profileRef: {
        artifactId: 'xiwei-profile-ref:derivation',
        artifactType: 'product_qualification_profile_ref',
        schemaVersion: 'product-qualification-profile-v2-2/1',
        version: profile.profileVersion,
        fingerprint: profile.profileFingerprint,
        contentFingerprint: computeAgentCanonicalFingerprint(profileArtifact),
        tenantId: TENANT,
        entityId: profile.productId,
        effectiveAt: profileArtifact.effectiveAt,
      },
      profileArtifact,
      companyIdentityRef: {
        artifactId: identityArtifact.artifactId,
        artifactType: identityArtifact.artifactType,
        schemaVersion: identityArtifact.schemaVersion,
        version: identityArtifact.version,
        fingerprint: identityArtifact.fingerprint,
        contentFingerprint: identityArtifact.contentFingerprint,
        tenantId: TENANT,
        entityId: identityArtifact.entityId,
        evaluatedAt: identityArtifact.evaluatedAt,
      },
      companyIdentityArtifact: identityArtifact,
      qualificationInput: assembly.input,
      buyer,
      sourceEvidence,
    },
    evidenceRefs: assembly.input.evidence.map((entry) => ({
      ...entry,
      referenceKind: entry.referenceKind === 'canonical' ? 'canonical_external' as const : 'legacy_scoped' as const,
    })),
  }
}

function productProfile(): ProductQualificationProfile {
  const strings = (value: string[]) => observedProfileFact(value, ['ev-product'])
  const na = <T>(reason: string) => notApplicableProfileFact<T>(reason)
  return createProductQualificationProfile({
    tenantId: TENANT,
    productId: 'product-1',
    profileVersion: 'profile/2026-08-01',
    identity: {
      canonicalName: observedProfileFact('industrial bearing', ['ev-product']),
      aliases: strings([]),
      productFamilies: strings([]),
      hsCodes: strings(['848210']),
      applications: strings(['industrial motion']),
      industries: strings(['industrial equipment']),
    },
    capabilities: {
      certifications: strings(['iso 9001']),
      materials: na('Material is not separately scored.'),
      specifications: na('Specifications are not separately scored.'),
      oem: na('OEM is not applicable.'),
      odm: na('ODM is not applicable.'),
      privateLabel: na('Private label is not applicable.'),
      customization: na('Customization is not applicable.'),
    },
    commercial: {
      minimumOrderQuantity: observedProfileFact(100, ['ev-product']),
      viableOrderSize: na('Viable range is not separately scored.'),
      annualCapacity: observedProfileFact(100_000, ['ev-product']),
      leadTimeDays: na('Lead time is not separately scored.'),
    },
    markets: {
      targetCountries: strings(['US']),
      excludedCountries: strings([]),
      targetRegions: na('Country targeting is explicit.'),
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
    evidenceRefs: ['ev-product'],
    unstructuredEvidenceRefs: [],
  })
}

function buyerSource(): CanonicalBuyerSource {
  return {
    tenantId: TENANT,
    buyerId: 'buyer-1',
    company: {
      id: 'company-1',
      name: fact('Acme Bearings', ['company']),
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
      id: 'contact-1',
      title: fact('Procurement Director', ['contact']),
      employmentDomainMatch: fact(true, ['contact']),
      email: fact('pat@acme.example', ['contact']),
      emailVerification: fact('verified', ['contact']),
      verifiedAt: fact('2026-08-01T00:00:00.000Z', ['contact']),
      sourceCount: fact(2, ['contact']),
    },
    suppression: [],
  }
}

function evidenceSource(): CanonicalSourceEvidence[] {
  return [
    evidence('product', 'ev-product', 'knowledge', 'product-1'),
    evidence('company', 'ev-company', 'outscraper', 'company-1'),
    evidence('trade', 'ev-trade', 'importyeti', 'trade-1'),
    evidence('contact', 'ev-contact', 'zerobounce', 'contact-1'),
  ]
}

function evidence(key: string, canonicalId: string, providerId: string, sourceId: string): CanonicalSourceEvidence {
  return {
    key,
    tenantId: TENANT,
    canonicalId,
    providerId,
    sourceId,
    claim: `Structured ${key} evidence.`,
    capturedAt: '2026-08-01T00:00:00.000Z',
    observedAt: '2026-08-01T00:00:00.000Z',
    confidence: 0.95,
    critical: key === 'product',
  }
}

function companyIdentityArtifact(result: QualificationV21Result) {
  const dimension = result.dimensions.companyIdentity
  const content = {
    candidateId: 'candidate-1',
    candidateFingerprint: 'e'.repeat(64),
    discoveryRunId: 'discovery-run-1',
    resolvedCompanyId: 'company-1',
    evaluatedAt: '2026-08-12T00:00:00.000Z',
    scoringModelVersion: 'qualification-v2.1/2.1.0',
    scoringModelFingerprint: QUALIFICATION_V21_MODEL_FINGERPRINT,
    evaluation: {
      identityStrength: dimension.score,
      evidenceCoverage: dimension.coverage,
      evidenceConfidence: dimension.confidence,
      components: dimension.components,
      conflicts: result.conflicts,
      evidenceGaps: result.evidenceGaps
        .filter(({ pillar }) => pillar === 'companyIdentity')
        .map((gap) => ({
          criterion: gap.criterion,
          state: gap.state,
          impact: gap.impact,
          reason: gap.reason,
          evidenceRefs: gap.evidenceRefs,
        })),
      supportingEvidenceIds: dimension.evidenceRefs,
      ignoredEvidenceIds: dimension.ignoredEvidence.map(({ id }) => id),
      unmappedFacts: [],
      warnings: [],
    },
    verificationState: 'VERIFIED' as const,
    evidenceIds: ['ev-company'],
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  return {
    artifactId: `verified-company-identity:${fingerprint.slice(0, 16)}`,
    artifactType: 'verified_company_identity' as const,
    schemaVersion: 'verified-company-identity/v1' as const,
    version: '1.0.0',
    fingerprint,
    contentFingerprint: fingerprint,
    tenantId: TENANT,
    entityId: 'company-1',
    ...content,
  }
}

function fact<T>(value: T, evidenceKeys: string[]): ProvenancedValue<T> {
  return { value, evidenceKeys }
}

function scoreSummary(execution: ReturnType<typeof executeZhiyinScoreBuyerOpportunity>) {
  const artifact = execution.artifacts[0]?.canonicalJson as Record<string, unknown> | undefined
  return artifact ? { dimensions: artifact.dimensions, overall: artifact.overall } : undefined
}

function compactScores(execution: ReturnType<typeof executeZhiyinScoreBuyerOpportunity>) {
  const summary = scoreSummary(execution) as {
    dimensions: Record<string, { score: number | null }>
    overall: { opportunityStrength: number | null; evidenceCoverage: number; evidenceConfidence: number }
  } | undefined
  if (!summary) return undefined
  return {
    dimensions: Object.fromEntries(Object.entries(summary.dimensions).map(([key, value]) => [key, value.score])),
    overall: summary.overall,
  }
}

function emitAcceptance(label: string, value: unknown): void {
  if (process.env.ZHIYIN_ACCEPTANCE_OUTPUT === '1') {
    process.stdout.write(`ZHIYIN_ACCEPTANCE ${label} ${JSON.stringify(value)}\n`)
  }
}
