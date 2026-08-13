import { createHash } from "node:crypto"

import type {
  CanonicalProductProfileSource,
  CanonicalSourceEvidence,
  HistoricalProductProfileReadRecord,
} from "@aivoya/buyer-qualification"
import {
  createProductQualificationProfile,
  normalizeCanonicalSourceEvidence,
  observedProfileFact,
  unknownProfileFact,
} from "@aivoya/buyer-qualification"
import {
  hydrateProductQualificationProfileVersion,
  type PersistedProductQualificationProfileVersionRow,
  type SerializedProductQualificationProfileAssertion,
  type SerializedProductQualificationProfileEvidenceLink,
} from "@aivoya/database"

interface ProductRow {
  id: string
  tenantId: string
  name: string
  description: string | null
  version: number
  updatedAt: Date
}

interface KnowledgeEvidenceRow {
  id: string
  tenantId: string
  excerpt: string
  confidence: number
  createdAt: Date
  productFileId: string
}

interface KnowledgeVersionRow {
  id: string
  title: string
  body: string
  confidence: number
  createdAt: Date
  evidence: KnowledgeEvidenceRow[]
}

interface KnowledgeEntryRow {
  id: string
  dimension: string
  currentVersionNumber: number
  versions: KnowledgeVersionRow[]
}

interface LinkedKnowledgeEvidenceRow {
  id: string
  tenantId: string
  productFileId: string
  excerpt: string
  confidence: number
  createdAt: Date
}

type PersistedProfileReadRow = Omit<PersistedProductQualificationProfileVersionRow, "assertions"> & {
  assertions: Array<Omit<SerializedProductQualificationProfileAssertion, "evidenceLinks"> & {
    evidenceLinks: Array<SerializedProductQualificationProfileEvidenceLink & {
      knowledgeEvidence?: LinkedKnowledgeEvidenceRow | null
    }>
  }>
}

interface PersistedProfileFindInput {
  where: {
    tenantId: string
    productId: string
    profileVersion?: string
    effectiveAt?: { lte: Date }
    createdAt?: { lte: Date }
  }
  orderBy?: unknown
  include?: unknown
  select?: { id: true }
}

export interface QualificationV2ProductReadTransaction {
  $executeRawUnsafe(query: string): Promise<unknown>
  product: { findFirst(input: unknown): Promise<ProductRow | null> }
  knowledgeEntry: { findMany(input: unknown): Promise<KnowledgeEntryRow[]> }
  productQualificationProfileVersion?: {
    findFirst(input: PersistedProfileFindInput): Promise<PersistedProfileReadRow | { id: string } | null>
  }
}

export interface QualificationV2ProductDatabase {
  $transaction<T>(callback: (transaction: QualificationV2ProductReadTransaction) => Promise<T>): Promise<T>
}

export interface QualificationV2ProductReadRepository {
  getProductProfile(input: {
    tenantId: string
    productId: string
    profileVersion?: string
    effectiveAt?: string
  }): Promise<HistoricalProductProfileReadRecord | null>
}

export class QualificationProductProfileResolutionError extends Error {
  readonly code: "PROFILE_VERSION_INVALID" | "PROFILE_VERSION_NOT_FOUND" | "PROFILE_NOT_EFFECTIVE_AT_EVALUATION"

  constructor(code: "PROFILE_VERSION_INVALID" | "PROFILE_VERSION_NOT_FOUND" | "PROFILE_NOT_EFFECTIVE_AT_EVALUATION") {
    super(code)
    this.name = "QualificationProductProfileResolutionError"
    this.code = code
  }
}

/** PostgreSQL product reader. The transaction is explicitly marked READ ONLY. */
export function createQualificationV2ProductReadRepository(
  database: QualificationV2ProductDatabase,
): QualificationV2ProductReadRepository {
  return {
    getProductProfile({ tenantId, productId, profileVersion, effectiveAt }) {
      return database.$transaction(async (transaction) => {
        const explicitProfileVersion = profileVersion?.trim()
        if (profileVersion !== undefined && !explicitProfileVersion) {
          throw new QualificationProductProfileResolutionError("PROFILE_VERSION_INVALID")
        }
        await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY")
        const product = await transaction.product.findFirst({
          where: { tenantId, id: productId, status: "ACTIVE" },
          select: { id: true, tenantId: true, name: true, description: true, version: true, updatedAt: true },
        })
        if (!product) return null
        const entries = await transaction.knowledgeEntry.findMany({
          where: { tenantId, productId, status: "ACTIVE", deletedAt: null },
          orderBy: [{ id: "asc" }],
          select: {
            id: true,
            dimension: true,
            currentVersionNumber: true,
            versions: {
              where: { tenantId },
              orderBy: { versionNumber: "desc" },
              take: 1,
              select: {
                id: true,
                title: true,
                body: true,
                confidence: true,
                createdAt: true,
                evidence: { where: { tenantId }, orderBy: { id: "asc" } },
              },
            },
          },
        })
        const reconstructed = mapProductProfile(product, entries)
        const versions = transaction.productQualificationProfileVersion
        if (!versions) return reconstructed
        const requested = await versions.findFirst({
          where: {
            tenantId,
            productId,
            ...(explicitProfileVersion ? { profileVersion: explicitProfileVersion } : {}),
            ...(!explicitProfileVersion && effectiveAt ? {
              effectiveAt: { lte: new Date(effectiveAt) },
              createdAt: { lte: new Date(effectiveAt) },
            } : {}),
          },
          orderBy: explicitProfileVersion ? undefined : effectiveAt
            ? [{ effectiveAt: "desc" }, { versionNumber: "desc" }]
            : [{ versionNumber: "desc" }],
          include: persistedProfileInclude(),
        })
        if (requested && "assertions" in requested) return mapPersistedProfile(requested, reconstructed)
        const anyPersisted = await versions.findFirst({
          where: { tenantId, productId }, select: { id: true },
        })
        if (explicitProfileVersion) throw new QualificationProductProfileResolutionError("PROFILE_VERSION_NOT_FOUND")
        if (effectiveAt && anyPersisted) throw new QualificationProductProfileResolutionError("PROFILE_NOT_EFFECTIVE_AT_EVALUATION")
        return reconstructed
      })
    },
  }
}

export function mapProductProfile(
  product: ProductRow,
  entries: KnowledgeEntryRow[],
): HistoricalProductProfileReadRecord {
  const productEvidenceKey = `product:${product.id}:name`
  const evidence: CanonicalSourceEvidence[] = [{
    key: productEvidenceKey,
    tenantId: product.tenantId,
    legacyId: `product-row:${product.id}:v${product.version}`,
    providerId: "product",
    sourceId: product.id,
    claim: `name=${product.name}`,
    capturedAt: product.updatedAt.toISOString(),
    confidence: 1,
    critical: true,
  }]
  const currentVersions = entries.flatMap((entry) => entry.versions.slice(0, 1).map((version) => ({ entry, version })))
  for (const { entry, version } of currentVersions) {
    for (const item of version.evidence) {
      evidence.push({
        key: `knowledge-evidence:${item.id}`,
        tenantId: item.tenantId,
        canonicalId: item.id,
        providerId: "knowledge",
        sourceId: item.productFileId,
        claim: `${entry.dimension}:${item.excerpt}`,
        capturedAt: item.createdAt.toISOString(),
        confidence: ratio(item.confidence),
      })
    }
  }
  const versionIdentity = currentVersions
    .map(({ entry, version }) => `${entry.id}:${entry.currentVersionNumber}:${version.id}`)
    .sort()
    .join("|")
  const profile: CanonicalProductProfileSource = {
    tenantId: product.tenantId,
    productId: product.id,
    profileVersion: `product-v${product.version}:knowledge-${sha256(versionIdentity).slice(0, 16)}`,
    canonicalNames: { value: [product.name], evidenceKeys: [productEvidenceKey] },
  }
  const normalizedProductEvidenceId = normalizeCanonicalSourceEvidence(evidence[0]!).id
  const unstructuredEvidenceRefs = evidence
    .flatMap((item) => item.canonicalId ? [item.canonicalId] : [])
    .sort((left, right) => left.localeCompare(right))
  const unknown = <T>(criterion: string, suggestedEvidenceType: string) => unknownProfileFact<T>(
    `No structured ${criterion} fact exists in the current product read model.`,
    { suggestedEvidenceType },
  )
  const qualificationProfile = createProductQualificationProfile({
    tenantId: product.tenantId,
    productId: product.id,
    profileVersion: profile.profileVersion,
    identity: {
      canonicalName: observedProfileFact(product.name, [normalizedProductEvidenceId], { confidence: 1 }),
      aliases: unknown("product aliases", "structured_product_aliases"),
      productFamilies: unknown("product families", "structured_product_family"),
      hsCodes: unknown("HS codes", "structured_hs_code"),
      applications: unknown("applications", "structured_product_application"),
      industries: unknown("industries", "structured_target_industry"),
    },
    capabilities: {
      certifications: unknown("certifications", "structured_certification_record"),
      materials: unknown("materials", "structured_material_record"),
      specifications: unknown("specifications", "structured_product_specification"),
      oem: unknown("OEM capability", "structured_oem_capability"),
      odm: unknown("ODM capability", "structured_odm_capability"),
      privateLabel: unknown("private-label capability", "structured_private_label_capability"),
      customization: unknown("customization capability", "structured_customization_capability"),
    },
    commercial: {
      minimumOrderQuantity: unknown("minimum order quantity", "structured_moq"),
      viableOrderSize: unknown("viable order size", "structured_viable_order_size"),
      annualCapacity: unknown("annual capacity", "structured_production_capacity"),
      leadTimeDays: unknown("lead-time bounds", "structured_lead_time"),
    },
    markets: {
      targetCountries: unknown("target countries", "structured_target_market"),
      excludedCountries: unknown("excluded countries", "structured_excluded_market"),
      targetRegions: unknown("target regions", "structured_target_region"),
    },
    buyerTargeting: {
      preferredArchetypes: unknown("preferred buyer archetypes", "structured_buyer_archetype"),
      acceptableArchetypes: unknown("acceptable buyer archetypes", "structured_buyer_archetype"),
      excludedArchetypes: unknown("excluded buyer archetypes", "structured_excluded_buyer_archetype"),
    },
    disqualifiers: {
      mandatoryCertifications: unknown("mandatory certifications", "structured_mandatory_certification"),
      unsupportedMarkets: unknown("unsupported markets", "structured_unsupported_market"),
      incompatibleBuyerTypes: unknown("incompatible buyer types", "structured_incompatible_buyer_type"),
      other: unknown("other deterministic disqualifiers", "structured_product_disqualifier"),
    },
    evidenceRefs: [normalizedProductEvidenceId, ...unstructuredEvidenceRefs],
    unstructuredEvidenceRefs,
  })
  return {
    profile,
    qualificationProfile,
    evidence: evidence.sort((left, right) => left.key.localeCompare(right.key)),
    qualificationProfileEvidence: [...evidence].sort((left, right) => left.key.localeCompare(right.key)),
    profileId: null,
    profileSource: "RECONSTRUCTED_READ_MODEL",
    persistenceStatus: "NON_DURABLE",
    effectiveAt: null,
    schemaVersion: null,
    warnings: ["product_qualification_profile_reconstructed_non_durable"],
  }
}

function mapPersistedProfile(
  row: PersistedProfileReadRow,
  reconstructed: HistoricalProductProfileReadRecord,
): HistoricalProductProfileReadRecord {
  const hydrated = hydrateProductQualificationProfileVersion(row)
  const evidence = [...reconstructed.evidence]
  const requiredRefs = new Set(hydrated.profile.evidenceRefs)
  const qualificationProfileEvidence = reconstructed.evidence.filter((item) =>
    requiredRefs.has(normalizeCanonicalSourceEvidence(item).id))
  const normalizedIds = new Set(qualificationProfileEvidence.map((item) => normalizeCanonicalSourceEvidence(item).id))
  for (const assertion of row.assertions) {
    for (const link of assertion.evidenceLinks) {
      const canonical = link.knowledgeEvidence
      if (!canonical || normalizedIds.has(link.evidenceRef)) continue
      qualificationProfileEvidence.push({
        key: `persisted-knowledge-evidence:${canonical.id}`,
        tenantId: canonical.tenantId,
        canonicalId: canonical.id,
        providerId: "knowledge",
        sourceId: canonical.productFileId,
        claim: `${assertion.criterion}:${canonical.excerpt}`,
        capturedAt: canonical.createdAt.toISOString(),
        confidence: ratio(canonical.confidence),
      })
      normalizedIds.add(canonical.id)
    }
  }
  const warnings = hydrated.profile.evidenceRefs
    .filter((id) => !normalizedIds.has(id))
    .map((id) => `profile_evidence_payload_unavailable:${id}`)
    .sort((left, right) => left.localeCompare(right))
  return {
    profile: reconstructed.profile,
    qualificationProfile: hydrated.profile,
    evidence: evidence.sort((left, right) => left.key.localeCompare(right.key)),
    qualificationProfileEvidence: qualificationProfileEvidence.sort((left, right) => left.key.localeCompare(right.key)),
    profileId: hydrated.id,
    profileSource: "PERSISTED_VERSION",
    persistenceStatus: "DURABLE",
    effectiveAt: hydrated.effectiveAt,
    schemaVersion: hydrated.schemaVersion,
    warnings,
  }
}

function persistedProfileInclude() {
  return {
    assertions: {
      orderBy: { criterion: "asc" },
      include: {
        evidenceLinks: {
          orderBy: [{ evidenceRef: "asc" }, { role: "asc" }],
          include: { knowledgeEvidence: true },
        },
      },
    },
  }
}

function ratio(value: number): number {
  return Math.max(0, Math.min(1, value > 1 ? value / 100 : value))
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}
