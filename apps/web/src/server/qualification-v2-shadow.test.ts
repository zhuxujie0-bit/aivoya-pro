import { describe, expect, it } from 'vitest'
import type { QualificationV2Input, QualificationV2Signal } from '@aivoya/contracts'
import { scoreBuyerOpportunity } from '../lib/buyer-intelligence/scoring'
import { computeLeadScores } from './crm/lead-scoring'
import { scoreLeadCandidate } from './search-leads-api'

import {
  adaptLegacyLeadEvidence,
  compareQualificationV2Shadow,
} from './qualification-v2-shadow'

describe('Qualification V2 read-only shadow comparison', () => {
  it('compares all three current score families without mutating the supplied records', () => {
    const input = qualificationInput()
    const inputBefore = structuredClone(input)
    const buyerIntelligence = scoreBuyerOpportunity({
      asOfDate: input.evaluatedAt,
      productCompatibility: {
        scoreRatio: 1,
        matchedHsCodes: ['8708'],
        evidenceRefs: [{ source: 'importyeti', id: 'ev-product' }],
      },
    })
    const searchLead = scoreLeadCandidate({
      company: {
        id: 'company-shadow',
        name: 'Shadow Buyer',
        normalizedName: 'shadow buyer',
        website: 'https://shadow.example',
        phone: '+1 555 0100',
        category: 'manufacturer',
        rating: 4.8,
        reviewCount: 100,
        sourceIds: ['source-company'],
        createdAt: input.evaluatedAt,
        updatedAt: input.evaluatedAt,
      },
      contact: {
        id: 'contact-shadow',
        companyId: 'company-shadow',
        fullName: 'Pat Buyer',
        title: 'Procurement Manager',
        email: 'pat@shadow.example',
        verificationStatus: 'verified',
        sourceIds: ['source-contact'],
        createdAt: input.evaluatedAt,
        updatedAt: input.evaluatedAt,
      },
      evidence: [],
    })
    const crm = computeLeadScores({
      identity: {
        emailVerification: 'verified',
        companyVerification: 'verified',
        verifiedDomain: true,
        exactContactMatch: true,
        priorLinkage: true,
        conflictingIdentity: false,
        profileCompleteness: 1,
        evidenceReferences: ['ev-identity'],
      },
      evidence: [{ id: 'ev-identity', confidence: 0.95 }],
      semanticSignals: [],
      behavioral: { replyProgression: 100, engagementDepth: 100 },
      priorityFactors: { icpFit: 100, urgency: 100, engagement: 100, compliancePenalty: 0 },
    })

    const comparison = compareQualificationV2Shadow({
      qualificationInput: input,
      buyerIntelligence,
      searchLead,
      crm,
    })

    expect(comparison.mode).toBe('READ_ONLY_SHADOW')
    expect(comparison.legacy.buyerIntelligence?.modelVersion).toBe('buyer-intelligence-opportunity-v1')
    expect(comparison.legacy.searchLead).toMatchObject({ priority: searchLead.priority })
    expect(comparison.legacy.crm).toMatchObject({ ruleVersion: 'lead-scoring/v1' })
    expect(comparison.qualificationV2.decision).toBe('PRIORITY')
    expect(comparison.differences).toEqual({
      buyerIntelligenceOverallDelta: 75,
      searchLeadPriorityDelta: 8,
      crmPriorityDelta: 30.18,
      decisionSummary: [
        'buyer_intelligence:nurture -> qualification_v2:PRIORITY',
        'search_lead:priority=92 -> qualification_v2:overall=100',
        'crm:priority=69.82 -> qualification_v2:overall=100',
      ],
    })
    expect(input).toEqual(inputBefore)
  })

  it('creates a stable tenant-scoped temporary reference when legacy evidence has no canonical ID', () => {
    const first = adaptLegacyLeadEvidence({
      tenantId: 'tenant-shadow',
      evidence: [{
        providerId: 'apollo',
        sourceId: 'apollo-person-42',
        claim: 'Pat Buyer appears as Procurement Manager.',
        capturedAt: '2026-08-01T00:00:00.000Z',
        confidence: 0.8,
      }],
    })
    const second = adaptLegacyLeadEvidence({
      tenantId: 'tenant-shadow',
      evidence: [{
        providerId: 'apollo',
        sourceId: 'apollo-person-42',
        claim: 'Pat Buyer appears as Procurement Manager.',
        capturedAt: '2026-08-01T00:00:00.000Z',
        confidence: 0.8,
      }],
    })

    expect(first).toEqual(second)
    expect(first[0]).toMatchObject({
      tenantId: 'tenant-shadow',
      referenceKind: 'legacy_scoped',
      sourceType: 'contact_provider',
      sourceId: 'apollo-person-42',
    })
    expect(first[0]?.id).toMatch(/^legacy-scoped:[a-f0-9]{64}$/)
  })
})

function qualificationInput(): QualificationV2Input {
  const product = signal('ev-product')
  const timing = signal('ev-timing')
  const identity = signal('ev-identity')
  const contact = signal('ev-contact')
  return {
    tenantId: 'tenant-shadow',
    companyId: 'company-shadow',
    productQualificationProfileVersion: 'product-profile/1.0.0',
    evaluatedAt: '2026-08-07T00:00:00.000Z',
    evidence: [
      evidence('ev-product', 'trade'),
      evidence('ev-timing', 'trade'),
      evidence('ev-identity', 'public_business'),
      evidence('ev-contact', 'email_verifier'),
      evidence('ev-compliance', 'human'),
    ],
    signals: {
      buyerProductFit: {
        productIdentity: { ...product, matchType: 'exact_hs_or_trade' },
        technicalCompatibility: product,
        applicationCompatibility: product,
        buyerArchetype: product,
        commercialCompatibility: product,
        operationalCompatibility: product,
        missingRequiredCapability: false,
        excludedBuyerType: false,
        explicitProductMismatch: false,
      },
      purchaseTiming: {
        shipmentRecency: timing,
        frequencyTrend: timing,
        replenishmentCadence: timing,
        sourcingTrigger: timing,
        supplierChangePotential: timing,
      },
      companyIdentity: {
        providerIdentifiers: identity,
        nameAgreement: identity,
        domainAgreement: identity,
        phoneAgreement: identity,
        addressAgreement: identity,
        geographyAgreement: identity,
        operatingStatus: identity,
        websiteOwnership: identity,
        businessCategory: identity,
        businessClosed: false,
        conflicts: [],
      },
      contactConfidence: {
        present: true,
        purchasingInfluence: contact,
        seniority: contact,
        employmentDomainMatch: contact,
        verifiedReachableChannels: contact,
        freshness: contact,
        corroboration: contact,
      },
      compliance: {
        suppressed: false,
        hardBounce: false,
        complaint: false,
        prohibitedOutreach: false,
        evidenceIds: ['ev-compliance'],
      },
    },
  }
}

function signal(evidenceId: string): QualificationV2Signal {
  return { value: 1, evidenceIds: [evidenceId], explanation: 'Verified shadow fixture.' }
}

function evidence(id: string, sourceType: QualificationV2Input['evidence'][number]['sourceType']) {
  return {
    id,
    tenantId: 'tenant-shadow',
    referenceKind: 'canonical' as const,
    sourceType,
    sourceId: `source-${id}`,
    claim: `Verified shadow evidence for ${id}.`,
    capturedAt: '2026-08-01T00:00:00.000Z',
    expiresAt: '2026-09-01T00:00:00.000Z',
    confidence: 0.95,
    critical: false,
  }
}
