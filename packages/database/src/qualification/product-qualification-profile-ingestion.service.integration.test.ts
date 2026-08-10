import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  observedProfileFact,
  unknownProfileFact,
  type ProductQualificationProfileDraft,
  type StructuredProductQualificationProfileIngestionInput,
} from '@aivoya/buyer-qualification'

import type { DatabaseClient } from '../client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { ProductQualificationProfileIngestionService } from './product-qualification-profile-ingestion.service.js'
import { ProductQualificationProfileStore } from './product-qualification-profile-store.js'

describe('structured ProductQualificationProfile ingestion on PostgreSQL 16', () => {
  let admin: DatabaseClient
  let actorId: string
  let tenantId: string
  let productId: string
  const profiles = new ProductQualificationProfileStore()
  const ingestion = new ProductQualificationProfileIngestionService(profiles)

  beforeAll(async () => {
    admin = getPostgres16Fixture().createAdminClient()
    actorId = (await admin.user.create({ data: {
      emailNormalized: `profile-ingestion-${randomUUID()}@aivoya.local`, displayName: 'Profile ingestion author',
    } })).id
    tenantId = (await admin.tenant.create({ data: {
      slug: `profile-ingestion-${randomUUID()}`, name: 'Profile ingestion', createdById: actorId,
    } })).id
    productId = (await admin.product.create({ data: {
      tenantId, name: 'Industrial Robot', createdById: actorId, updatedById: actorId,
    } })).id
  })

  afterAll(async () => admin.$disconnect())

  it('creates v1, reuses semantic duplicates, appends changed v2, and preserves exact v1', async () => {
    const v1Input = input('seller-profile/1')
    const v1 = await ingest(v1Input)
    const reordered = input('seller-profile/reordered')
    reordered.profile.evidenceRefs.reverse()
    reordered.evidence.reverse()
    const replay = await ingest(reordered)
    const v2Input = input('seller-profile/2')
    v2Input.profile.commercial.minimumOrderQuantity = observedProfileFact(1_000, ['ev-commercial'])
    v2Input.profile.evidenceRefs.push('ev-commercial')
    v2Input.evidence.push({ id: 'ev-commercial', tenantId, referenceKind: 'CANONICAL_EXTERNAL' })
    const v2 = await ingest(v2Input)
    const exactV1 = await withTenantTransaction(context(), (tx) => profiles.getExact(tx, {
      productId, profileVersion: 'seller-profile/1',
    }))

    expect(v1).toMatchObject({ replayed: false, version: { versionNumber: 1 } })
    expect(replay).toMatchObject({ replayed: true, version: { id: v1.version.id } })
    expect(v2).toMatchObject({ replayed: false, version: { versionNumber: 2 } })
    expect(v2.version.semanticFingerprint).not.toBe(v1.version.semanticFingerprint)
    expect(exactV1?.profile.profileFingerprint).toBe(v1.version.profile.profileFingerprint)
    expect(exactV1?.profile.commercial.minimumOrderQuantity.state).toBe('UNKNOWN')
    await expect(admin.productQualificationProfileVersion.count({ where: { tenantId, productId } })).resolves.toBe(2)
  })

  it('rejects cross-tenant evidence before creating a profile version', async () => {
    const isolatedProductId = (await admin.product.create({ data: {
      tenantId, name: 'Isolated Robot', createdById: actorId, updatedById: actorId,
    } })).id
    const candidate = input('seller-profile/cross-tenant')
    candidate.profile.productId = isolatedProductId
    candidate.evidence = candidate.evidence.map((item) => ({ ...item, tenantId: randomUUID() }))

    await expect(ingest(candidate)).rejects.toThrow('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_TENANT_MISMATCH')
    await expect(admin.productQualificationProfileVersion.count({
      where: { tenantId, productId: isolatedProductId },
    })).resolves.toBe(0)
  })

  function ingest(candidate: StructuredProductQualificationProfileIngestionInput) {
    const transactionContext = context()
    return withTenantTransaction(transactionContext, (tx) => ingestion.ingest(tx, transactionContext, candidate))
  }

  function context(): TenantTransactionContext {
    return { tenantId, actorId, requestId: randomUUID() }
  }

  function input(profileVersion: string): StructuredProductQualificationProfileIngestionInput {
    return {
      profile: draft(tenantId, productId, profileVersion),
      effectiveAt: '2026-08-07T00:00:00.000Z',
      evidence: [
        { id: 'ev-name', tenantId, referenceKind: 'CANONICAL_EXTERNAL' },
        { id: 'ev-capability', tenantId, referenceKind: 'CANONICAL_EXTERNAL' },
      ],
    }
  }
})

function draft(tenantId: string, productId: string, profileVersion: string): ProductQualificationProfileDraft {
  const strings = () => unknownProfileFact<string[]>('No structured value is available.')
  const bool = () => unknownProfileFact<boolean>('No structured value is available.')
  return {
    tenantId, productId, profileVersion,
    identity: {
      canonicalName: observedProfileFact('Industrial Robot', ['ev-name']),
      aliases: strings(), productFamilies: strings(), hsCodes: strings(), applications: strings(), industries: strings(),
    },
    capabilities: {
      certifications: strings(), materials: strings(), specifications: unknownProfileFact('Specifications are unknown.'),
      oem: observedProfileFact(false, ['ev-capability']), odm: bool(), privateLabel: bool(), customization: bool(),
    },
    commercial: {
      minimumOrderQuantity: unknownProfileFact('MOQ is unknown.'), viableOrderSize: unknownProfileFact('Order size is unknown.'),
      annualCapacity: unknownProfileFact('Capacity is unknown.'), leadTimeDays: unknownProfileFact('Lead time is unknown.'),
    },
    markets: { targetCountries: strings(), excludedCountries: strings(), targetRegions: strings() },
    buyerTargeting: { preferredArchetypes: strings(), acceptableArchetypes: strings(), excludedArchetypes: strings() },
    disqualifiers: {
      mandatoryCertifications: strings(), unsupportedMarkets: strings(), incompatibleBuyerTypes: strings(), other: strings(),
    },
    evidenceRefs: ['ev-name', 'ev-capability'], unstructuredEvidenceRefs: [],
  }
}
