import { describe, expect, it } from 'vitest'
import {
  observedProfileFact,
  unknownProfileFact,
  type ProductQualificationProfileDraft,
} from '@aivoya/buyer-qualification'

import { ProductQualificationProfileIngestionService } from './product-qualification-profile-ingestion.service.js'

describe('ProductQualificationProfileIngestionService', () => {
  it('rejects unstructured-backed facts before invoking persistence', async () => {
    const profile = profileDraft()
    profile.capabilities.certifications = observedProfileFact(['UL'], ['ev-prose'])
    const service = new ProductQualificationProfileIngestionService({
      append: async () => { throw new Error('PERSISTENCE_MUST_NOT_BE_CALLED') },
    } as never)

    await expect(service.ingest({} as never, context(), {
      profile,
      effectiveAt: '2026-08-07T00:00:00.000Z',
      evidence: [
        { id: 'ev-name', tenantId: 'tenant-a', referenceKind: 'CANONICAL_EXTERNAL' },
        { id: 'ev-prose', tenantId: 'tenant-a', referenceKind: 'CANONICAL_EXTERNAL' },
      ],
    })).rejects.toThrow('STRUCTURED_PROFILE_UNSTRUCTURED_EVIDENCE_USED_AS_FACT:ev-prose')
  })
})

function context() {
  return { tenantId: 'tenant-a', actorId: 'actor-a', requestId: 'request-a' }
}

function profileDraft(): ProductQualificationProfileDraft {
  const strings = () => unknownProfileFact<string[]>('No structured value is available.')
  const bool = () => unknownProfileFact<boolean>('No structured value is available.')
  return {
    tenantId: 'tenant-a', productId: 'product-a', profileVersion: 'seller-profile/1',
    identity: {
      canonicalName: observedProfileFact('Industrial Robot', ['ev-name']),
      aliases: strings(), productFamilies: strings(), hsCodes: strings(), applications: strings(), industries: strings(),
    },
    capabilities: {
      certifications: strings(), materials: strings(), specifications: unknownProfileFact('Specifications are unknown.'),
      oem: bool(), odm: bool(), privateLabel: bool(), customization: bool(),
    },
    commercial: {
      minimumOrderQuantity: unknownProfileFact('MOQ is unknown.'),
      viableOrderSize: unknownProfileFact('Order size is unknown.'),
      annualCapacity: unknownProfileFact('Capacity is unknown.'), leadTimeDays: unknownProfileFact('Lead time is unknown.'),
    },
    markets: { targetCountries: strings(), excludedCountries: strings(), targetRegions: strings() },
    buyerTargeting: { preferredArchetypes: strings(), acceptableArchetypes: strings(), excludedArchetypes: strings() },
    disqualifiers: {
      mandatoryCertifications: strings(), unsupportedMarkets: strings(), incompatibleBuyerTypes: strings(), other: strings(),
    },
    evidenceRefs: ['ev-name', 'ev-prose'], unstructuredEvidenceRefs: ['ev-prose'],
  }
}
