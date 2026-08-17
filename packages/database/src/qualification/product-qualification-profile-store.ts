import {
  buildProductQualificationProfileVersion,
  createProductQualificationProfile,
  type ProductQualificationEvidenceDescriptor,
  type ProductQualificationProfile,
  type ProductQualificationProfileDraft,
  type QualificationFact,
} from '@aivoya/buyer-qualification'
import type { Prisma } from '../generated/prisma/client.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'

export const PRODUCT_QUALIFICATION_PROFILE_SCHEMA_VERSION = 'product-qualification-profile/2.2.0'

export type PersistedProfileEvidenceRole = 'SUPPORTING' | 'CONTRADICTING' | 'DERIVATION_INPUT'

export interface SerializedProductQualificationProfileEvidenceLink {
  evidenceRef: string
  referenceKind: ProductQualificationEvidenceDescriptor['referenceKind']
  role: PersistedProfileEvidenceRole
  knowledgeEvidenceId: string | null
}

export interface SerializedProductQualificationProfileAssertion {
  criterion: string
  state: QualificationFact<unknown>['state']
  value: unknown | null
  confidence: number | null
  reason: string
  suggestedEvidenceType: string | null
  derivationRuleId: string | null
  contradictionReason: string | null
  observedAt: Date | null
  expiresAt: Date | null
  evidenceLinks: SerializedProductQualificationProfileEvidenceLink[]
}

export interface PersistedProductQualificationProfileVersionRow {
  id: string
  tenantId: string
  productId: string
  versionNumber: number
  profileVersion: string
  profileFingerprint: string
  semanticFingerprint: string
  schemaVersion: string
  effectiveAt: Date
  createdAt: Date
  canonicalMetadata: unknown
  evidenceRefs: unknown
  unstructuredEvidenceRefs: unknown
  assertions: SerializedProductQualificationProfileAssertion[]
}

export interface HydratedProductQualificationProfileVersion {
  id: string
  tenantId: string
  productId: string
  versionNumber: number
  semanticFingerprint: string
  schemaVersion: string
  effectiveAt: string
  createdAt: string
  canonicalMetadata: unknown
  profile: ProductQualificationProfile
}

export type ProductQualificationProfileStoreErrorCode =
  | 'PRODUCT_NOT_FOUND'
  | 'PROFILE_SCOPE_MISMATCH'
  | 'PROFILE_VERSION_CONFLICT'
  | 'PROFILE_PREDECESSOR_CONFLICT'
  | 'PROFILE_EVIDENCE_NOT_FOUND'
  | 'PROFILE_EFFECTIVE_AT_INVALID'

export class ProductQualificationProfileStoreError extends Error {
  constructor(readonly code: ProductQualificationProfileStoreErrorCode) {
    super(code)
    this.name = 'ProductQualificationProfileStoreError'
  }
}

const VERSION_INCLUDE = {
  assertions: {
    orderBy: { criterion: 'asc' },
    include: { evidenceLinks: { orderBy: [{ evidenceRef: 'asc' }, { role: 'asc' }] } },
  },
} satisfies Prisma.ProductQualificationProfileVersionInclude

export class ProductQualificationProfileStore {
  async append(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: {
      draft: ProductQualificationProfileDraft
      effectiveAt: string
      evidence: ProductQualificationEvidenceDescriptor[]
      schemaVersion?: string
      /**
       * Optional caller-owned row identity. Xiwei's prepared receipt derives
       * this UUID before the transaction; when supplied we persist that exact
       * identity instead of allocating a second PostgreSQL id. Other callers
       * retain Prisma's default UUID allocation.
       */
      profileVersionId?: string
      /** Immutable, caller-owned lineage metadata carried with the row. */
      canonicalMetadata?: Prisma.InputJsonValue
    },
  ): Promise<{ replayed: boolean; version: HydratedProductQualificationProfileVersion }> {
    if (input.draft.tenantId !== context.tenantId) {
      throw new ProductQualificationProfileStoreError('PROFILE_SCOPE_MISMATCH')
    }
    const effectiveAt = new Date(input.effectiveAt)
    if (!Number.isFinite(effectiveAt.getTime())) {
      throw new ProductQualificationProfileStoreError('PROFILE_EFFECTIVE_AT_INVALID')
    }
    const product = await tx.product.findFirst({
      where: { tenantId: context.tenantId, id: input.draft.productId }, select: { id: true },
    })
    if (!product) throw new ProductQualificationProfileStoreError('PRODUCT_NOT_FOUND')
    await tx.$executeRaw`
      INSERT INTO product_qualification_profiles (
        tenant_id, product_id, created_by_id, updated_by_id
      ) VALUES (
        ${context.tenantId}::uuid, ${product.id}::uuid,
        ${context.actorId}::uuid, ${context.actorId}::uuid
      )
      ON CONFLICT (tenant_id, product_id) DO NOTHING
    `
    const [head] = await tx.$queryRaw<Array<{
      id: string
      tenantId: string
      productId: string
      currentVersionNumber: number
      version: number
    }>>`
      SELECT id, tenant_id AS "tenantId", product_id AS "productId",
             current_version_number AS "currentVersionNumber", version
      FROM product_qualification_profiles
      WHERE tenant_id = ${context.tenantId}::uuid
        AND product_id = ${product.id}::uuid
      FOR UPDATE
    `
    if (!head || head.tenantId !== context.tenantId) {
      throw new ProductQualificationProfileStoreError('PROFILE_SCOPE_MISMATCH')
    }
    const previous = await this.getLatest(tx, product.id)
    const built = buildProductQualificationProfileVersion({
      draft: input.draft,
      ...(previous ? { previous: {
        profile: previous.profile,
        semanticFingerprint: previous.semanticFingerprint,
      } } : {}),
      effectiveAt: effectiveAt.toISOString(),
      evidence: input.evidence,
    })
    if (built.status === 'UNCHANGED' && previous) return { replayed: true, version: previous }
    await validateKnowledgeEvidence(tx, context.tenantId, input.evidence)
    const assertions = serializeProductQualificationProfileAssertions(built.profile, built.evidence)
    const versionNumber = head.currentVersionNumber + 1
    let created: Awaited<ReturnType<typeof tx.productQualificationProfileVersion.create>>
    try {
      created = await tx.productQualificationProfileVersion.create({
        data: {
        ...(input.profileVersionId ? { id: input.profileVersionId } : {}),
        tenantId: context.tenantId,
        profileId: head.id,
        productId: product.id,
        versionNumber,
        profileVersion: built.profile.profileVersion,
        profileFingerprint: built.profile.profileFingerprint,
        semanticFingerprint: built.semanticFingerprint,
        schemaVersion: input.schemaVersion ?? PRODUCT_QUALIFICATION_PROFILE_SCHEMA_VERSION,
        effectiveAt,
        ...(previous ? { supersedesProfileVersionId: previous.id } : {}),
        canonicalMetadata: input.canonicalMetadata ?? {},
        evidenceRefs: built.profile.evidenceRefs as Prisma.InputJsonValue,
        unstructuredEvidenceRefs: built.profile.unstructuredEvidenceRefs as Prisma.InputJsonValue,
        createdById: context.actorId,
        assertions: { create: assertions.map((assertion) => ({
          criterion: assertion.criterion,
          state: assertion.state,
          ...(assertion.value === null ? {} : { value: assertion.value as Prisma.InputJsonValue }),
          ...(assertion.confidence === null ? {} : { confidence: assertion.confidence }),
          reason: assertion.reason,
          ...(assertion.suggestedEvidenceType === null ? {} : { suggestedEvidenceType: assertion.suggestedEvidenceType }),
          ...(assertion.derivationRuleId === null ? {} : { derivationRuleId: assertion.derivationRuleId }),
          ...(assertion.contradictionReason === null ? {} : { contradictionReason: assertion.contradictionReason }),
          ...(assertion.observedAt === null ? {} : { observedAt: assertion.observedAt }),
          ...(assertion.expiresAt === null ? {} : { expiresAt: assertion.expiresAt }),
          evidenceLinks: { create: assertion.evidenceLinks.map((link) => ({
            evidenceRef: link.evidenceRef,
            referenceKind: link.referenceKind,
            role: link.role,
            ...(link.knowledgeEvidenceId === null ? {} : { knowledgeEvidenceId: link.knowledgeEvidenceId }),
          })) },
        })) },
        },
        include: VERSION_INCLUDE,
      })
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ProductQualificationProfileStoreError('PROFILE_VERSION_CONFLICT')
      }
      throw error
    }
    const advanced = await tx.productQualificationProfile.updateMany({
      where: { id: head.id, tenantId: context.tenantId, currentVersionNumber: head.currentVersionNumber },
      data: {
        currentVersionNumber: versionNumber,
        updatedById: context.actorId,
        version: { increment: 1 },
      },
    })
    if (advanced.count !== 1) throw new ProductQualificationProfileStoreError('PROFILE_VERSION_CONFLICT')
    return { replayed: false, version: hydrateProductQualificationProfileVersion(asPersistedRow(created)) }
  }

  async getExact(tx: Prisma.TransactionClient, input: { productId: string; profileVersion: string }) {
    const row = await tx.productQualificationProfileVersion.findFirst({
      where: { productId: input.productId, profileVersion: input.profileVersion },
      include: VERSION_INCLUDE,
    })
    return row ? hydrateProductQualificationProfileVersion(asPersistedRow(row)) : null
  }

  async getEffectiveAt(tx: Prisma.TransactionClient, input: { productId: string; effectiveAt: string }) {
    const effectiveAt = new Date(input.effectiveAt)
    if (!Number.isFinite(effectiveAt.getTime())) {
      throw new ProductQualificationProfileStoreError('PROFILE_EFFECTIVE_AT_INVALID')
    }
    const row = await tx.productQualificationProfileVersion.findFirst({
      where: {
        productId: input.productId,
        effectiveAt: { lte: effectiveAt },
        createdAt: { lte: effectiveAt },
      },
      orderBy: [{ effectiveAt: 'desc' }, { versionNumber: 'desc' }],
      include: VERSION_INCLUDE,
    })
    return row ? hydrateProductQualificationProfileVersion(asPersistedRow(row)) : null
  }

  async getLatest(tx: Prisma.TransactionClient, productId: string) {
    const row = await tx.productQualificationProfileVersion.findFirst({
      where: { productId }, orderBy: { versionNumber: 'desc' }, include: VERSION_INCLUDE,
    })
    return row ? hydrateProductQualificationProfileVersion(asPersistedRow(row)) : null
  }

  /**
   * Expected-head fence for refresh lineage: locks the product profile head
   * (same `FOR UPDATE` serialization point as `append`) and fails unless the
   * current latest version is exactly the declared predecessor — row id,
   * profileVersion, native profile fingerprint, and semantic fingerprint.
   * A caller that prepared its diff against an older predecessor can never
   * silently rebuild lineage against a newer head; it aborts instead.
   */
  async assertExpectedPredecessor(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: {
      productId: string
      predecessor: {
        profileVersionId: string
        profileVersion: string
        profileFingerprint: string
        semanticFingerprint: string
      }
    },
  ): Promise<void> {
    const product = await tx.product.findFirst({
      where: { tenantId: context.tenantId, id: input.productId }, select: { id: true },
    })
    if (!product) throw new ProductQualificationProfileStoreError('PRODUCT_NOT_FOUND')
    const [head] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM product_qualification_profiles
      WHERE tenant_id = ${context.tenantId}::uuid
        AND product_id = ${product.id}::uuid
      FOR UPDATE
    `
    const latest = head ? await this.getLatest(tx, product.id) : null
    if (!latest
      || latest.id !== input.predecessor.profileVersionId
      || latest.profile.profileVersion !== input.predecessor.profileVersion
      || latest.profile.profileFingerprint !== input.predecessor.profileFingerprint
      || latest.semanticFingerprint !== input.predecessor.semanticFingerprint) {
      throw new ProductQualificationProfileStoreError('PROFILE_PREDECESSOR_CONFLICT')
    }
  }
}

export function serializeProductQualificationProfileAssertions(
  profile: ProductQualificationProfile,
  evidence: ProductQualificationEvidenceDescriptor[],
): SerializedProductQualificationProfileAssertion[] {
  const descriptors = new Map(evidence.map((item) => [item.id, item]))
  if (evidence.some(({ tenantId }) => tenantId !== profile.tenantId)) {
    throw new Error('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_TENANT_MISMATCH')
  }
  return profileFacts(profile).map(([criterion, fact]) => ({
    criterion,
    state: fact.state,
    value: fact.value === undefined ? null : structuredClone(fact.value),
    confidence: fact.confidence ?? null,
    reason: fact.reason,
    suggestedEvidenceType: fact.suggestedEvidenceType ?? null,
    derivationRuleId: fact.derivation?.ruleId ?? null,
    contradictionReason: fact.contradiction?.reason ?? null,
    observedAt: fact.observedAt ? new Date(fact.observedAt) : null,
    expiresAt: fact.expiresAt ? new Date(fact.expiresAt) : null,
    evidenceLinks: evidenceLinks(profile.tenantId, fact, descriptors),
  }))
}

export function hydrateProductQualificationProfileVersion(
  row: PersistedProductQualificationProfileVersionRow,
): HydratedProductQualificationProfileVersion {
  const facts = new Map(row.assertions.map((assertion) => [assertion.criterion, hydrateFact(assertion)]))
  const fact = <T>(criterion: string): QualificationFact<T> => {
    const value = facts.get(criterion)
    if (!value) throw new Error(`PRODUCT_QUALIFICATION_PROFILE_ASSERTION_MISSING:${criterion}`)
    return value as QualificationFact<T>
  }
  const draft: ProductQualificationProfileDraft = {
    tenantId: row.tenantId,
    productId: row.productId,
    profileVersion: row.profileVersion,
    identity: {
      canonicalName: fact('identity.canonicalName'), aliases: fact('identity.aliases'),
      productFamilies: fact('identity.productFamilies'), hsCodes: fact('identity.hsCodes'),
      applications: fact('identity.applications'), industries: fact('identity.industries'),
    },
    capabilities: {
      certifications: fact('capabilities.certifications'), materials: fact('capabilities.materials'),
      specifications: fact('capabilities.specifications'), oem: fact('capabilities.oem'),
      odm: fact('capabilities.odm'), privateLabel: fact('capabilities.privateLabel'),
      customization: fact('capabilities.customization'),
    },
    commercial: {
      minimumOrderQuantity: fact('commercial.minimumOrderQuantity'),
      viableOrderSize: fact('commercial.viableOrderSize'), annualCapacity: fact('commercial.annualCapacity'),
      leadTimeDays: fact('commercial.leadTimeDays'),
    },
    markets: {
      targetCountries: fact('markets.targetCountries'), excludedCountries: fact('markets.excludedCountries'),
      targetRegions: fact('markets.targetRegions'),
    },
    buyerTargeting: {
      preferredArchetypes: fact('buyerTargeting.preferredArchetypes'),
      acceptableArchetypes: fact('buyerTargeting.acceptableArchetypes'),
      excludedArchetypes: fact('buyerTargeting.excludedArchetypes'),
    },
    disqualifiers: {
      mandatoryCertifications: fact('disqualifiers.mandatoryCertifications'),
      unsupportedMarkets: fact('disqualifiers.unsupportedMarkets'),
      incompatibleBuyerTypes: fact('disqualifiers.incompatibleBuyerTypes'), other: fact('disqualifiers.other'),
    },
    evidenceRefs: stringArray(row.evidenceRefs),
    unstructuredEvidenceRefs: stringArray(row.unstructuredEvidenceRefs),
  }
  const profile = createProductQualificationProfile(draft)
  if (profile.profileFingerprint !== row.profileFingerprint) {
    throw new Error('PRODUCT_QUALIFICATION_PROFILE_FINGERPRINT_MISMATCH')
  }
  return {
    id: row.id,
    tenantId: row.tenantId,
    productId: row.productId,
    versionNumber: row.versionNumber,
    semanticFingerprint: row.semanticFingerprint,
    schemaVersion: row.schemaVersion,
    effectiveAt: row.effectiveAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    canonicalMetadata: structuredClone(row.canonicalMetadata),
    profile,
  }
}

function evidenceLinks(
  tenantId: string,
  fact: QualificationFact<unknown>,
  descriptors: ReadonlyMap<string, ProductQualificationEvidenceDescriptor>,
): SerializedProductQualificationProfileEvidenceLink[] {
  const contradiction = new Set(fact.contradiction?.evidenceRefs ?? [])
  const derivation = new Set(fact.derivation?.inputEvidenceRefs ?? [])
  const refs = [...new Set([...fact.evidenceRefs, ...contradiction, ...derivation])]
  return refs.flatMap((evidenceRef) => {
    const descriptor = descriptors.get(evidenceRef)
    if (!descriptor) throw new Error(`PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_DESCRIPTOR_MISSING:${evidenceRef}`)
    if (descriptor.tenantId !== tenantId) throw new Error('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_TENANT_MISMATCH')
    const roles: PersistedProfileEvidenceRole[] = [
      ...(contradiction.has(evidenceRef) ? ['CONTRADICTING' as const]
        : fact.evidenceRefs.includes(evidenceRef) ? ['SUPPORTING' as const] : []),
      ...(derivation.has(evidenceRef) ? ['DERIVATION_INPUT' as const] : []),
    ]
    return roles.map((role) => ({
      evidenceRef,
      referenceKind: descriptor.referenceKind,
      role,
      knowledgeEvidenceId: descriptor.referenceKind === 'KNOWLEDGE_EVIDENCE' ? evidenceRef : null,
    }))
  }).sort((left, right) => left.evidenceRef.localeCompare(right.evidenceRef) || left.role.localeCompare(right.role))
}

function hydrateFact(assertion: SerializedProductQualificationProfileAssertion): QualificationFact<unknown> {
  const supporting = assertion.evidenceLinks
    .filter(({ role }) => role === 'SUPPORTING').map(({ evidenceRef }) => evidenceRef)
  const derivation = assertion.evidenceLinks
    .filter(({ role }) => role === 'DERIVATION_INPUT').map(({ evidenceRef }) => evidenceRef)
  const contradicting = assertion.evidenceLinks
    .filter(({ role }) => role === 'CONTRADICTING').map(({ evidenceRef }) => evidenceRef)
  return {
    state: assertion.state,
    ...(assertion.value === null ? {} : { value: structuredClone(assertion.value) }),
    evidenceRefs: uniqueSorted(supporting),
    reason: assertion.reason,
    ...(assertion.confidence === null ? {} : { confidence: assertion.confidence }),
    ...(assertion.derivationRuleId === null ? {} : {
      derivation: { ruleId: assertion.derivationRuleId, inputEvidenceRefs: uniqueSorted(derivation) },
    }),
    ...(assertion.contradictionReason === null ? {} : {
      contradiction: { evidenceRefs: uniqueSorted(contradicting), reason: assertion.contradictionReason },
    }),
    ...(assertion.suggestedEvidenceType === null ? {} : { suggestedEvidenceType: assertion.suggestedEvidenceType }),
    ...(assertion.observedAt === null ? {} : { observedAt: assertion.observedAt.toISOString() }),
    ...(assertion.expiresAt === null ? {} : { expiresAt: assertion.expiresAt.toISOString() }),
  }
}

function profileFacts(profile: ProductQualificationProfile): Array<[string, QualificationFact<unknown>]> {
  return [
    ...factEntries('identity', profile.identity),
    ...factEntries('capabilities', profile.capabilities),
    ...factEntries('commercial', profile.commercial),
    ...factEntries('markets', profile.markets),
    ...factEntries('buyerTargeting', profile.buyerTargeting),
    ...factEntries('disqualifiers', profile.disqualifiers),
  ].sort(([left], [right]) => left.localeCompare(right))
}

function factEntries(prefix: string, values: Record<string, QualificationFact<unknown>>): Array<[string, QualificationFact<unknown>]> {
  return Object.entries(values).map(([key, value]) => [`${prefix}.${key}`, value])
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_REFS_INVALID')
  }
  return uniqueSorted(value)
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}

async function validateKnowledgeEvidence(
  tx: Prisma.TransactionClient,
  tenantId: string,
  evidence: ProductQualificationEvidenceDescriptor[],
): Promise<void> {
  const ids = evidence.filter(({ referenceKind }) => referenceKind === 'KNOWLEDGE_EVIDENCE').map(({ id }) => id)
  if (!ids.length) return
  const rows = await tx.knowledgeEvidence.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true } })
  if (rows.length !== new Set(ids).size) {
    throw new ProductQualificationProfileStoreError('PROFILE_EVIDENCE_NOT_FOUND')
  }
}

function asPersistedRow(row: unknown): PersistedProductQualificationProfileVersionRow {
  return row as PersistedProductQualificationProfileVersionRow
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}
