import { describe, expect, it } from 'vitest'
import {
  createProductQualificationProfile,
  observedProfileFact,
  unknownProfileFact,
  notApplicableProfileFact,
  type ProductQualificationProfileDraft,
} from '@aivoya/buyer-qualification'

import {
  ProductQualificationProfileStore,
  hydrateProductQualificationProfileVersion,
  serializeProductQualificationProfileAssertions,
} from './product-qualification-profile-store.js'

describe('ProductQualificationProfile persistence mapping', () => {
  it('round-trips false, UNKNOWN, NOT_APPLICABLE, contradiction, freshness, and evidence roles', () => {
    const draft = profileDraft()
    draft.capabilities.privateLabel = observedProfileFact(false, ['ev-support'], {
      observedAt: '2026-08-01T00:00:00.000Z',
      expiresAt: '2027-08-01T00:00:00.000Z',
    })
    draft.capabilities.odm = unknownProfileFact('ODM capability has not been verified.')
    draft.capabilities.oem = notApplicableProfileFact('OEM does not apply to this product.')
    draft.capabilities.customization = {
      state: 'STALE', evidenceRefs: ['11111111-1111-4111-8111-111111111111'],
      reason: 'The capability record has expired.',
      observedAt: '2025-08-01T00:00:00.000Z', expiresAt: '2026-08-01T00:00:00.000Z',
    }
    draft.identity.hsCodes = {
      state: 'CONTRADICTED',
      evidenceRefs: ['ev-support'],
      reason: 'Two structured sources disagree.',
      confidence: 0.5,
      contradiction: { evidenceRefs: ['ev-conflict'], reason: 'Provider supplied a different HS code.' },
    }
    draft.identity.applications = {
      state: 'INFERRED', value: ['Welding'], evidenceRefs: ['ev-support'],
      reason: 'Derived deterministically from a structured application code.', confidence: 0.9,
      derivation: { ruleId: 'profile/application-code/v1', inputEvidenceRefs: ['ev-support'] },
    }
    const profile = createProductQualificationProfile(draft)

    const assertions = serializeProductQualificationProfileAssertions(profile, [
      { id: 'ev-support', tenantId: 'tenant-a', referenceKind: 'CANONICAL_EXTERNAL' },
      { id: 'ev-conflict', tenantId: 'tenant-a', referenceKind: 'LEGACY_SCOPED' },
      { id: '11111111-1111-4111-8111-111111111111', tenantId: 'tenant-a', referenceKind: 'KNOWLEDGE_EVIDENCE' },
    ])
    const hydrated = hydrateProductQualificationProfileVersion(storedVersion(profile, assertions))

    expect(hydrated.profile.capabilities.privateLabel).toMatchObject({
      state: 'OBSERVED', value: false,
      observedAt: '2026-08-01T00:00:00.000Z',
      expiresAt: '2027-08-01T00:00:00.000Z',
    })
    expect(hydrated.profile.capabilities.odm).toMatchObject({ state: 'UNKNOWN' })
    expect(hydrated.profile.capabilities.oem).toMatchObject({ state: 'NOT_APPLICABLE' })
    expect(hydrated.profile.capabilities.customization).toMatchObject({
      state: 'STALE', expiresAt: '2026-08-01T00:00:00.000Z',
    })
    expect(hydrated.profile.identity.hsCodes).toMatchObject({
      state: 'CONTRADICTED',
      contradiction: { evidenceRefs: ['ev-conflict'] },
    })
    expect(hydrated.profile.identity.applications).toMatchObject({
      state: 'INFERRED', evidenceRefs: ['ev-support'],
      derivation: { ruleId: 'profile/application-code/v1', inputEvidenceRefs: ['ev-support'] },
    })
    expect(assertions.find(({ criterion }) => criterion === 'identity.hsCodes')?.evidenceLinks)
      .toEqual([
        expect.objectContaining({ evidenceRef: 'ev-conflict', role: 'CONTRADICTING' }),
        expect.objectContaining({ evidenceRef: 'ev-support', role: 'SUPPORTING' }),
      ])
    expect(assertions.find(({ criterion }) => criterion === 'capabilities.customization')?.evidenceLinks)
      .toEqual([expect.objectContaining({
        referenceKind: 'KNOWLEDGE_EVIDENCE',
        knowledgeEvidenceId: '11111111-1111-4111-8111-111111111111',
      })])
  })

  it('rejects an evidence descriptor owned by another tenant before persistence', () => {
    const profile = createProductQualificationProfile(profileDraft())

    expect(() => serializeProductQualificationProfileAssertions(profile, [
      { id: 'ev-support', tenantId: 'tenant-b', referenceKind: 'CANONICAL_EXTERNAL' },
      { id: 'ev-conflict', tenantId: 'tenant-a', referenceKind: 'LEGACY_SCOPED' },
    ])).toThrow('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_TENANT_MISMATCH')
  })
})

describe('ProductQualificationProfileStore version behavior', () => {
  it('appends changed versions, returns an identical version idempotently, and resolves historical effective time', async () => {
    const tx = memoryTransaction()
    const store = new ProductQualificationProfileStore()
    const firstDraft = profileDraft()
    const first = await store.append(tx as never, context(), {
      draft: firstDraft,
      effectiveAt: '2026-08-01T00:00:00.000Z',
      evidence: evidenceCatalog(),
    })
    const duplicate = await store.append(tx as never, context(), {
      draft: { ...profileDraft(), profileVersion: 'profile/duplicate-name' },
      effectiveAt: '2026-08-02T00:00:00.000Z',
      evidence: evidenceCatalog(),
    })
    const changedDraft = profileDraft()
    changedDraft.profileVersion = 'profile/2'
    changedDraft.commercial.minimumOrderQuantity = observedProfileFact(1_000, ['ev-support'])
    const second = await store.append(tx as never, context(), {
      draft: changedDraft,
      effectiveAt: '2026-08-03T00:00:00.000Z',
      evidence: evidenceCatalog(),
    })

    expect(first).toMatchObject({ replayed: false, version: { versionNumber: 1 } })
    expect(duplicate).toMatchObject({ replayed: true, version: { id: first.version.id, versionNumber: 1 } })
    expect(second).toMatchObject({ replayed: false, version: { versionNumber: 2 } })
    expect(tx.state.versions).toHaveLength(2)
    expect((await store.getExact(tx as never, { productId: 'product-a', profileVersion: 'profile/1' }))?.profile)
      .toEqual(first.version.profile)
    expect((await store.getEffectiveAt(tx as never, {
      productId: 'product-a', effectiveAt: '2026-08-02T12:00:00.000Z',
    }))?.id).toBe(first.version.id)
    expect((await store.getEffectiveAt(tx as never, {
      productId: 'product-a', effectiveAt: '2026-07-31T23:59:59.000Z',
    }))).toBeNull()
    const conflictingDraft = profileDraft()
    conflictingDraft.profileVersion = 'profile/2'
    conflictingDraft.commercial.minimumOrderQuantity = observedProfileFact(2_000, ['ev-support'])
    await expect(store.append(tx as never, context(), {
      draft: conflictingDraft,
      effectiveAt: '2026-08-04T00:00:00.000Z',
      evidence: evidenceCatalog(),
    })).rejects.toMatchObject({ code: 'PROFILE_VERSION_CONFLICT' })
  })
})

function context() {
  return { tenantId: 'tenant-a', actorId: 'actor-a', requestId: 'request-a' }
}

function evidenceCatalog() {
  return [
    { id: 'ev-support', tenantId: 'tenant-a', referenceKind: 'CANONICAL_EXTERNAL' as const },
    { id: 'ev-conflict', tenantId: 'tenant-a', referenceKind: 'LEGACY_SCOPED' as const },
  ]
}

function memoryTransaction() {
  /* eslint-disable @typescript-eslint/no-explicit-any -- generated Prisma delegate inputs are mirrored by this in-memory transaction fake */
  const state: {
    head: null | { id: string; tenantId: string; productId: string; currentVersionNumber: number; version: number }
    versions: Array<Record<string, any>>
  } = { head: null, versions: [] }
  const included = (version: Record<string, any>) => ({ ...version, assertions: version.assertions })
  const transaction = {
    state,
    product: { async findFirst({ where }: any) { return where.id === 'product-a' && where.tenantId === 'tenant-a' ? { id: 'product-a' } : null } },
    productQualificationProfile: {
      async updateMany({ where, data }: any) {
        if (!state.head || state.head.currentVersionNumber !== where.currentVersionNumber) return { count: 0 }
        state.head.currentVersionNumber = data.currentVersionNumber
        state.head.version += 1
        return { count: 1 }
      },
    },
    async $executeRaw(_strings: TemplateStringsArray, ...values: unknown[]) {
      state.head ??= {
        id: 'profile-head-a', tenantId: String(values[0]), productId: String(values[1]),
        currentVersionNumber: 0, version: 1,
      }
      return 1
    },
    async $queryRaw() { return state.head ? [state.head] : [] },
    productQualificationProfileVersion: {
      async findFirst({ where, orderBy }: any) {
        const rows = state.versions.filter((row) => row.productId === where.productId
          && (where.profileVersion === undefined || row.profileVersion === where.profileVersion)
          && (where.effectiveAt?.lte === undefined || row.effectiveAt <= where.effectiveAt.lte)
          && (where.createdAt?.lte === undefined || row.createdAt <= where.createdAt.lte))
        const selected = [...rows].sort((a, b) => orderBy?.[0]?.effectiveAt === 'desc'
          ? b.effectiveAt.getTime() - a.effectiveAt.getTime() || b.versionNumber - a.versionNumber
          : b.versionNumber - a.versionNumber)[0]
        return selected ? included(selected) : null
      },
      async create({ data }: any) {
        if (state.versions.some((version) => version.profileVersion === data.profileVersion)) {
          throw Object.assign(new Error('unique'), { code: 'P2002' })
        }
        const row = {
          ...data,
          id: `version-${state.versions.length + 1}`,
          createdAt: data.effectiveAt,
          assertions: data.assertions.create.map((assertion: any, index: number) => ({
            value: null,
            confidence: null,
            suggestedEvidenceType: null,
            derivationRuleId: null,
            contradictionReason: null,
            observedAt: null,
            expiresAt: null,
            ...assertion,
            id: `assertion-${state.versions.length + 1}-${index}`,
            evidenceLinks: assertion.evidenceLinks?.create ?? [],
          })),
        }
        state.versions.push(row)
        return included(row)
      },
    },
    knowledgeEvidence: { async findMany() { return [] } },
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return transaction
}

function profileDraft(): ProductQualificationProfileDraft {
  const unknownStrings = () => unknownProfileFact<string[]>('No structured value is available.')
  const unknownBoolean = () => unknownProfileFact<boolean>('No structured value is available.')
  return {
    tenantId: 'tenant-a', productId: 'product-a', profileVersion: 'profile/1',
    identity: {
      canonicalName: observedProfileFact('Industrial Robot', ['ev-support']),
      aliases: unknownStrings(), productFamilies: unknownStrings(),
      hsCodes: unknownStrings(), applications: unknownStrings(), industries: unknownStrings(),
    },
    capabilities: {
      certifications: unknownStrings(), materials: unknownStrings(),
      specifications: unknownProfileFact('No specifications are available.'),
      oem: unknownBoolean(), odm: unknownBoolean(), privateLabel: unknownBoolean(), customization: unknownBoolean(),
    },
    commercial: {
      minimumOrderQuantity: unknownProfileFact('MOQ is unknown.'),
      viableOrderSize: unknownProfileFact('Order-size range is unknown.'),
      annualCapacity: unknownProfileFact('Capacity is unknown.'),
      leadTimeDays: unknownProfileFact('Lead time is unknown.'),
    },
    markets: { targetCountries: unknownStrings(), excludedCountries: unknownStrings(), targetRegions: unknownStrings() },
    buyerTargeting: { preferredArchetypes: unknownStrings(), acceptableArchetypes: unknownStrings(), excludedArchetypes: unknownStrings() },
    disqualifiers: { mandatoryCertifications: unknownStrings(), unsupportedMarkets: unknownStrings(), incompatibleBuyerTypes: unknownStrings(), other: unknownStrings() },
    evidenceRefs: ['ev-support', 'ev-conflict'],
    unstructuredEvidenceRefs: [],
  }
}

function storedVersion(
  profile: ReturnType<typeof createProductQualificationProfile>,
  assertions: ReturnType<typeof serializeProductQualificationProfileAssertions>,
) {
  return {
    id: 'version-a', tenantId: profile.tenantId, productId: profile.productId,
    versionNumber: 1, profileVersion: profile.profileVersion,
    profileFingerprint: profile.profileFingerprint,
    semanticFingerprint: 'b'.repeat(64), schemaVersion: 'product-qualification-profile/2.2.0',
    effectiveAt: new Date('2026-08-01T00:00:00.000Z'),
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    evidenceRefs: profile.evidenceRefs,
    unstructuredEvidenceRefs: profile.unstructuredEvidenceRefs,
    assertions,
  }
}
