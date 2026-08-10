import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  notApplicableProfileFact,
  observedProfileFact,
  unknownProfileFact,
  type ProductQualificationProfileDraft,
} from '@aivoya/buyer-qualification'

import { createDatabaseClient, type DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js'
import { ProductQualificationProfileStore } from './product-qualification-profile-store.js'

describe('ProductQualificationProfileStore PostgreSQL persistence', () => {
  let admin: DatabaseClient
  let actorId: string
  let tenantId: string
  let otherTenantId: string
  let productId: string
  const store = new ProductQualificationProfileStore()

  beforeAll(async () => {
    admin = getPostgres16Fixture().createAdminClient()
    const actor = await admin.user.create({
      data: { emailNormalized: `profile-${randomUUID()}@aivoya.local`, displayName: 'Profile author' },
    })
    actorId = actor.id
    const [tenant, otherTenant] = await Promise.all([
      admin.tenant.create({ data: { slug: `profile-${randomUUID()}`, name: 'Profiles', createdById: actorId } }),
      admin.tenant.create({ data: { slug: `profile-other-${randomUUID()}`, name: 'Other profiles', createdById: actorId } }),
    ])
    tenantId = tenant.id
    otherTenantId = otherTenant.id
    productId = (await admin.product.create({ data: {
      tenantId, name: 'Industrial Robot', createdById: actorId, updatedById: actorId,
    } })).id
  })

  afterAll(async () => admin.$disconnect())

  it('keeps immutable v1, deduplicates identical facts, appends v2, and resolves effective historical versions', async () => {
    const base = Date.now()
    const v1EffectiveAt = new Date(base - 86_400_000).toISOString()
    const duplicateEffectiveAt = new Date(base).toISOString()
    const v2EffectiveAt = new Date(base + 86_400_000).toISOString()
    const betweenVersions = new Date(base + 3_600_000).toISOString()
    const beforeCreation = new Date(base - 172_800_000).toISOString()
    const v1Draft = draft('profile/1')
    const v1 = await append(v1Draft, v1EffectiveAt)
    const replay = await append({ ...draft('profile/duplicate'), identity: v1Draft.identity }, duplicateEffectiveAt)
    const v2Draft = draft('profile/2')
    v2Draft.commercial.minimumOrderQuantity = observedProfileFact(1_000, ['ev-product'])
    const v2 = await append(v2Draft, v2EffectiveAt)

    expect(v1).toMatchObject({ replayed: false, version: { versionNumber: 1 } })
    expect(replay).toMatchObject({ replayed: true, version: { id: v1.version.id } })
    expect(v2).toMatchObject({ replayed: false, version: { versionNumber: 2 } })
    await expect(admin.productQualificationProfileVersion.count({ where: { tenantId, productId } })).resolves.toBe(2)
    await expect(withProfileTransaction(context(), (tx) => store.getExact(tx, {
      productId, profileVersion: 'profile/1',
    }))).resolves.toMatchObject({ id: v1.version.id, profile: { profileFingerprint: v1.version.profile.profileFingerprint } })
    await expect(withProfileTransaction(context(), (tx) => store.getEffectiveAt(tx, {
      productId, effectiveAt: betweenVersions,
    }))).resolves.toMatchObject({ id: v1.version.id })
    await expect(withProfileTransaction(context(), (tx) => store.getEffectiveAt(tx, {
      productId, effectiveAt: beforeCreation,
    }))).resolves.toBeNull()
    await expect(admin.productQualificationProfileVersion.update({
      where: { id: v1.version.id }, data: { profileVersion: 'mutated' },
    })).rejects.toThrow('product_qualification_profile_versions is append-only')
  })

  it('isolates profile reads and rejects cross-tenant evidence descriptors', async () => {
    await expect(withProfileTransaction(context(otherTenantId), (tx) => store.getLatest(tx, productId)))
      .resolves.toBeNull()
    const crossTenant = draft('profile/cross-tenant')
    crossTenant.tenantId = tenantId
    crossTenant.productId = productId
    await expect(withProfileTransaction(context(), (tx) => store.append(tx, context(), {
      draft: crossTenant,
      effectiveAt: '2026-08-04T00:00:00.000Z',
      evidence: [{ id: 'ev-product', tenantId: otherTenantId, referenceKind: 'CANONICAL_EXTERNAL' }],
    }))).rejects.toThrow('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_TENANT_MISMATCH')
  })

  it('round-trips explicit false, NOT_APPLICABLE, contradiction, stale, and inferred evidence semantics', async () => {
    const semanticProductId = (await admin.product.create({ data: {
      tenantId, name: 'Semantic Robot', createdById: actorId, updatedById: actorId,
    } })).id
    const profileDraft = draft('profile/semantic')
    profileDraft.tenantId = tenantId
    profileDraft.productId = semanticProductId
    profileDraft.capabilities.oem = observedProfileFact(false, ['ev-support'], { confidence: 0.99 })
    profileDraft.capabilities.odm = notApplicableProfileFact('ODM is outside this product offer.')
    profileDraft.capabilities.certifications = {
      state: 'CONTRADICTED', value: ['UL'], evidenceRefs: ['ev-support'], confidence: 0.5,
      reason: 'Structured sources disagree about UL certification.',
      contradiction: { evidenceRefs: ['ev-conflict'], reason: 'The current certificate registry has no UL record.' },
    }
    profileDraft.capabilities.materials = {
      state: 'STALE', value: ['steel'], evidenceRefs: ['ev-stale'], confidence: 0.8,
      reason: 'The material declaration expired.', observedAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2026-01-01T00:00:00.000Z',
    }
    profileDraft.capabilities.customization = {
      state: 'INFERRED', value: true, evidenceRefs: [], confidence: 0.75,
      reason: 'A deterministic capability rule matched.',
      derivation: { ruleId: 'capability-rule/1', inputEvidenceRefs: ['ev-derivation'] },
    }

    const created = await withProfileTransaction(context(), (tx) => store.append(tx, context(), {
      draft: profileDraft,
      effectiveAt: new Date().toISOString(),
      evidence: semanticEvidenceCatalog(tenantId),
    }))
    const loaded = await withProfileTransaction(context(), (tx) => store.getExact(tx, {
      productId: semanticProductId, profileVersion: 'profile/semantic',
    }))

    expect(loaded?.profile.capabilities.oem).toMatchObject({ state: 'OBSERVED', value: false, evidenceRefs: ['ev-support'] })
    expect(loaded?.profile.capabilities.odm).toMatchObject({ state: 'NOT_APPLICABLE', evidenceRefs: [] })
    expect(loaded?.profile.capabilities.certifications).toMatchObject({
      state: 'CONTRADICTED', evidenceRefs: ['ev-support'],
      contradiction: { evidenceRefs: ['ev-conflict'] },
    })
    expect(loaded?.profile.capabilities.materials).toMatchObject({
      state: 'STALE', value: ['steel'], observedAt: '2025-01-01T00:00:00.000Z', expiresAt: '2026-01-01T00:00:00.000Z',
    })
    expect(loaded?.profile.capabilities.customization).toMatchObject({
      state: 'INFERRED', derivation: { ruleId: 'capability-rule/1', inputEvidenceRefs: ['ev-derivation'] },
    })
    expect(loaded?.profile.profileFingerprint).toBe(created.version.profile.profileFingerprint)
  })

  it('converges concurrent identical authoring onto one version and one assertion/evidence graph', async () => {
    const concurrentProductId = (await admin.product.create({ data: {
      tenantId, name: 'Concurrent Robot', createdById: actorId, updatedById: actorId,
    } })).id
    const effectiveAt = new Date().toISOString()
    const appendIdentical = () => {
      const profileDraft = draft('profile/concurrent')
      profileDraft.tenantId = tenantId
      profileDraft.productId = concurrentProductId
      const transactionContext = context()
      return withProfileTransaction(transactionContext, (tx) => store.append(tx, transactionContext, {
        draft: profileDraft,
        effectiveAt,
        evidence: [{ id: 'ev-product', tenantId, referenceKind: 'CANONICAL_EXTERNAL' }],
      }))
    }

    const results = await Promise.all([appendIdentical(), appendIdentical()])
    const versionId = results[0]!.version.id

    expect(results.map(({ replayed }) => replayed).sort()).toEqual([false, true])
    expect(new Set(results.map(({ version }) => version.id))).toEqual(new Set([versionId]))
    await expect(admin.productQualificationProfileVersion.count({
      where: { tenantId, productId: concurrentProductId },
    })).resolves.toBe(1)
    await expect(admin.productQualificationProfileAssertion.count({
      where: { tenantId, profileVersionId: versionId },
    })).resolves.toBe(27)
    await expect(admin.productQualificationProfileAssertionEvidence.count({
      where: { tenantId, assertion: { profileVersionId: versionId } },
    })).resolves.toBe(1)
  })

  it('rejects UPDATE and DELETE across the immutable graph while allowing logical-head advancement', async () => {
    const immutableProductId = (await admin.product.create({ data: {
      tenantId, name: 'Immutable Robot', createdById: actorId, updatedById: actorId,
    } })).id
    const profileDraft = draft('profile/immutable')
    profileDraft.tenantId = tenantId
    profileDraft.productId = immutableProductId
    const created = await withProfileTransaction(context(), (tx) => store.append(tx, context(), {
      draft: profileDraft,
      effectiveAt: new Date().toISOString(),
      evidence: [{ id: 'ev-product', tenantId, referenceKind: 'CANONICAL_EXTERNAL' }],
    }))
    const persisted = await admin.productQualificationProfileVersion.findUniqueOrThrow({
      where: { id: created.version.id },
      include: { assertions: { include: { evidenceLinks: true } } },
    })
    const assertion = persisted.assertions.find(({ evidenceLinks }) => evidenceLinks.length > 0)!
    const evidenceLink = assertion.evidenceLinks[0]!

    await expect(admin.productQualificationProfileVersion.update({
      where: { id: persisted.id }, data: { profileVersion: 'mutated' },
    })).rejects.toThrow('product_qualification_profile_versions is append-only')
    await expect(admin.productQualificationProfileVersion.delete({ where: { id: persisted.id } }))
      .rejects.toThrow('product_qualification_profile_versions is append-only')
    await expect(admin.productQualificationProfileAssertion.update({
      where: { id: assertion.id }, data: { reason: 'mutated' },
    })).rejects.toThrow('product_qualification_profile_assertions is append-only')
    await expect(admin.productQualificationProfileAssertion.delete({ where: { id: assertion.id } }))
      .rejects.toThrow('product_qualification_profile_assertions is append-only')
    await expect(admin.productQualificationProfileAssertionEvidence.update({
      where: { id: evidenceLink.id }, data: { evidenceRef: 'mutated' },
    })).rejects.toThrow('product_qualification_profile_assertion_evidence is append-only')
    await expect(admin.productQualificationProfileAssertionEvidence.delete({ where: { id: evidenceLink.id } }))
      .rejects.toThrow('product_qualification_profile_assertion_evidence is append-only')
    await expect(admin.productQualificationProfile.update({
      where: { tenantId_productId: { tenantId, productId: immutableProductId } },
      data: { updatedById: actorId },
    })).resolves.toMatchObject({ currentVersionNumber: 1 })
  })

  it('enforces forced RLS, tenant ownership, composite tenant keys, and runtime-role permissions', async () => {
    const fixture = getPostgres16Fixture()
    const app = createDatabaseClient(fixture.urls.app)
    const worker = createDatabaseClient(fixture.urls.worker)
    const otherProductId = (await admin.product.create({ data: {
      tenantId: otherTenantId, name: 'Other Tenant Robot', createdById: actorId, updatedById: actorId,
    } })).id
    try {
      const tableSecurity = await admin.$queryRaw<Array<{
        relname: string
        relrowsecurity: boolean
        relforcerowsecurity: boolean
      }>>`
        SELECT relname, relrowsecurity, relforcerowsecurity
        FROM pg_class
        WHERE relname IN (
          'product_qualification_profiles',
          'product_qualification_profile_versions',
          'product_qualification_profile_assertions',
          'product_qualification_profile_assertion_evidence'
        )
        ORDER BY relname
      `
      expect(tableSecurity).toHaveLength(4)
      expect(tableSecurity.every((table) => table.relrowsecurity && table.relforcerowsecurity)).toBe(true)

      const privileges = await Promise.all([app, worker].map((client) => client.$queryRaw<Array<{
        role: string
        canSelect: boolean
        canInsert: boolean
        canUpdate: boolean
        canDelete: boolean
      }>>`
        SELECT current_user AS role,
          has_table_privilege(current_user, 'product_qualification_profile_versions', 'SELECT') AS "canSelect",
          has_table_privilege(current_user, 'product_qualification_profile_versions', 'INSERT') AS "canInsert",
          has_table_privilege(current_user, 'product_qualification_profile_versions', 'UPDATE') AS "canUpdate",
          has_table_privilege(current_user, 'product_qualification_profile_versions', 'DELETE') AS "canDelete"
      `))
      expect(privileges[0]?.[0]).toEqual({ role: 'aivoya_app', canSelect: true, canInsert: true, canUpdate: false, canDelete: false })
      expect(privileges[1]?.[0]).toEqual({ role: 'aivoya_worker', canSelect: true, canInsert: false, canUpdate: false, canDelete: false })

      const foreignKeys = await admin.$queryRaw<Array<{ conname: string; definition: string }>>`
        SELECT conname, pg_get_constraintdef(oid) AS definition
        FROM pg_constraint
        WHERE conname IN ('pqp_versions_product_fkey', 'pqp_assertions_version_fkey', 'pqp_assertion_evidence_assertion_fkey')
        ORDER BY conname
      `
      expect(foreignKeys).toHaveLength(3)
      expect(foreignKeys.every(({ definition }) => definition.includes('(tenant_id,'))).toBe(true)

      const crossTenantDraft = draft('profile/cross-tenant-product')
      crossTenantDraft.tenantId = tenantId
      crossTenantDraft.productId = otherProductId
      await expect(withProfileTransaction(context(), (tx) => store.append(tx, context(), {
        draft: crossTenantDraft,
        effectiveAt: new Date().toISOString(),
        evidence: [{ id: 'ev-product', tenantId, referenceKind: 'CANONICAL_EXTERNAL' }],
      }))).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND' })
    } finally {
      await Promise.all([app.$disconnect(), worker.$disconnect()])
    }
  })

  it('uses the effective-profile index for historical lookup predicates', async () => {
    const plan = await admin.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off')
      return tx.$queryRaw<Array<{ 'QUERY PLAN': string }>>`
        EXPLAIN SELECT id
        FROM product_qualification_profile_versions
        WHERE tenant_id = ${tenantId}::uuid
          AND product_id = ${productId}::uuid
          AND effective_at <= CURRENT_TIMESTAMP
          AND created_at <= CURRENT_TIMESTAMP
        ORDER BY effective_at DESC, version_number DESC
        LIMIT 1
      `
    })

    expect(plan.map((line) => line['QUERY PLAN']).join('\n'))
      .toContain('product_qualification_profile_versions_effective_idx')
  })

  function append(profileDraft: ProductQualificationProfileDraft, effectiveAt: string) {
    const transactionContext = context()
    profileDraft.tenantId = tenantId
    profileDraft.productId = productId
    return withProfileTransaction(transactionContext, (tx) => store.append(tx, transactionContext, {
      draft: profileDraft,
      effectiveAt,
      evidence: [{ id: 'ev-product', tenantId, referenceKind: 'CANONICAL_EXTERNAL' }],
    }))
  }

  function context(selectedTenantId = tenantId): TenantTransactionContext {
    return { tenantId: selectedTenantId, actorId, requestId: randomUUID() }
  }
})

function withProfileTransaction<T>(
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return withTenantTransaction(context, callback)
}

function semanticEvidenceCatalog(tenantId: string) {
  return ['ev-product', 'ev-support', 'ev-conflict', 'ev-stale', 'ev-derivation']
    .map((id) => ({ id, tenantId, referenceKind: 'CANONICAL_EXTERNAL' as const }))
}

function draft(profileVersion: string): ProductQualificationProfileDraft {
  const strings = () => unknownProfileFact<string[]>('No structured value is available.')
  const bool = () => unknownProfileFact<boolean>('No structured value is available.')
  return {
    tenantId: '', productId: '', profileVersion,
    identity: {
      canonicalName: observedProfileFact('Industrial Robot', ['ev-product']),
      aliases: strings(), productFamilies: strings(), hsCodes: strings(), applications: strings(), industries: strings(),
    },
    capabilities: {
      certifications: strings(), materials: strings(), specifications: unknownProfileFact('Specifications are unknown.'),
      oem: bool(), odm: bool(), privateLabel: bool(), customization: bool(),
    },
    commercial: {
      minimumOrderQuantity: unknownProfileFact('MOQ is unknown.'), viableOrderSize: unknownProfileFact('Order size is unknown.'),
      annualCapacity: unknownProfileFact('Capacity is unknown.'), leadTimeDays: unknownProfileFact('Lead time is unknown.'),
    },
    markets: { targetCountries: strings(), excludedCountries: strings(), targetRegions: strings() },
    buyerTargeting: { preferredArchetypes: strings(), acceptableArchetypes: strings(), excludedArchetypes: strings() },
    disqualifiers: { mandatoryCertifications: strings(), unsupportedMarkets: strings(), incompatibleBuyerTypes: strings(), other: strings() },
    evidenceRefs: ['ev-product'], unstructuredEvidenceRefs: [],
  }
}
