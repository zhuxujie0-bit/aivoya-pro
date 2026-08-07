import { createHash } from "node:crypto"

import type {
  CanonicalProductProfileSource,
  CanonicalSourceEvidence,
  HistoricalProductProfileReadRecord,
} from "@aivoya/buyer-qualification"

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

export interface QualificationV2ProductReadTransaction {
  $executeRawUnsafe(query: string): Promise<unknown>
  product: { findFirst(input: unknown): Promise<ProductRow | null> }
  knowledgeEntry: { findMany(input: unknown): Promise<KnowledgeEntryRow[]> }
}

export interface QualificationV2ProductDatabase {
  $transaction<T>(callback: (transaction: QualificationV2ProductReadTransaction) => Promise<T>): Promise<T>
}

export interface QualificationV2ProductReadRepository {
  getProductProfile(input: { tenantId: string; productId: string }): Promise<HistoricalProductProfileReadRecord | null>
}

/** PostgreSQL product reader. The transaction is explicitly marked READ ONLY. */
export function createQualificationV2ProductReadRepository(
  database: QualificationV2ProductDatabase,
): QualificationV2ProductReadRepository {
  return {
    getProductProfile({ tenantId, productId }) {
      return database.$transaction(async (transaction) => {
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
        return mapProductProfile(product, entries)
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
  return { profile, evidence: evidence.sort((left, right) => left.key.localeCompare(right.key)) }
}

function ratio(value: number): number {
  return Math.max(0, Math.min(1, value > 1 ? value / 100 : value))
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}
