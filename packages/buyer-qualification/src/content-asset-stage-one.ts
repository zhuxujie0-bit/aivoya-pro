import { createHash } from 'node:crypto'

import {
  contentAssetImageSourceSchema,
  contentAssetStageOneReviewSchema,
  contentAssetVisionResponseSchema,
  type ContentAssetImageSource,
  type ContentAssetStageOneReview,
  type ContentAssetVisionResponse,
} from '@aivoya/contracts'

export interface EvaluateContentAssetStageOneInput {
  readonly sources: readonly ContentAssetImageSource[]
  readonly vision: ContentAssetVisionResponse
}

const imageOnlyMissingEvidence = [
  'PRODUCT_MANUAL',
  'SPECIFICATION_SHEET',
  'CERTIFICATION_DOCUMENT',
  'COMPANY_BROCHURE',
  'COMPANY_CONTACT',
] as const

export function evaluateContentAssetStageOne(
  input: EvaluateContentAssetStageOneInput,
): ContentAssetStageOneReview {
  const sources = contentAssetImageSourceSchema.array().min(1).max(8).parse(input.sources)
    .map((source) => ({ ...source, privacyFlags: [...source.privacyFlags].sort(compare) }))
    .sort((left, right) => compare(left.sourceId, right.sourceId))
  const vision = contentAssetVisionResponseSchema.parse(input.vision)
  validateVisionReferences(sources, vision)

  const evidenceBlocks = [...vision.evidenceBlocks].sort((left, right) =>
    compare(left.evidenceBlockId, right.evidenceBlockId))
  const productGroup = {
    ...vision.productGroup,
    sourceIds: [...vision.productGroup.sourceIds].sort(compare),
    evidenceBlockIds: [...vision.productGroup.evidenceBlockIds].sort(compare),
  }
  const productProfile = {
    schemaVersion: 'content-asset-product-profile/1' as const,
    productName: canonicalFact(vision.productName),
    category: canonicalFact(vision.category),
    visibleFeatures: [...vision.visibleFeatures].map(canonicalFact).sort(compareFacts),
    sensitiveFindings: [...vision.sensitiveFindings].map((finding) => ({
      ...finding,
      evidenceBlockIds: [...finding.evidenceBlockIds].sort(compare),
    })).sort((left, right) => compare(
      `${left.category}:${left.evidenceBlockIds.join(',')}`,
      `${right.category}:${right.evidenceBlockIds.join(',')}`,
    )),
  }
  const readiness = {
    schemaVersion: 'content-asset-readiness/1' as const,
    level: 'LIGHT' as const,
    status: 'REVIEW_REQUIRED' as const,
    missingEvidence: [...imageOnlyMissingEvidence],
    supplementSuggestions: [...new Set(vision.supplementSuggestions)].sort(compare).slice(0, 3),
  }
  const evidenceBundle = {
    schemaVersion: 'content-asset-evidence/1' as const,
    sources,
    evidenceBlocks,
    productGroup,
    warnings: [...new Set(vision.warnings)].sort(compare),
  }
  const inputFingerprint = hashCanonical({
    sources: sources.map(({ sourceId, mimeType, sha256, sizeBytes, width, height }) => ({
      sourceId, mimeType, sha256, sizeBytes, width, height,
    })),
    analyzerVersion: vision.analyzerVersion,
    promptVersion: vision.promptVersion,
  })
  const semanticOutputFingerprint = hashCanonical({ evidenceBundle, productProfile, readiness })

  return contentAssetStageOneReviewSchema.parse({
    schemaVersion: 'content-asset-stage-one/1',
    inputFingerprint,
    semanticOutputFingerprint,
    evidenceBundle,
    productProfile,
    readiness,
  })
}

function validateVisionReferences(
  sources: readonly ContentAssetImageSource[],
  vision: ContentAssetVisionResponse,
): void {
  const knownSources = new Set(sources.map(({ sourceId }) => sourceId))
  const knownEvidence = new Map(vision.evidenceBlocks.map((block) => [block.evidenceBlockId, block]))
  if (knownEvidence.size !== vision.evidenceBlocks.length
    || vision.evidenceBlocks.some(({ sourceId }) => !knownSources.has(sourceId))) {
    referenceInvalid()
  }
  if (vision.productGroup.sourceIds.length !== knownSources.size
    || vision.productGroup.sourceIds.some((sourceId) => !knownSources.has(sourceId))) {
    referenceInvalid()
  }
  if (vision.productGroup.evidenceBlockIds.length !== knownEvidence.size
    || vision.productGroup.evidenceBlockIds.some((evidenceId) => !knownEvidence.has(evidenceId))) {
    referenceInvalid()
  }
  const publicFacts = [vision.productName, vision.category, ...vision.visibleFeatures]
  for (const fact of publicFacts) {
    if (fact.state === 'OBSERVED' && fact.evidenceBlockIds.some((evidenceId) => {
      const evidence = knownEvidence.get(evidenceId)
      return !evidence || evidence.publicUse !== 'ALLOW'
    })) {
      referenceInvalid()
    }
  }
  for (const finding of vision.sensitiveFindings) {
    if (finding.evidenceBlockIds.some((evidenceId) => !knownEvidence.has(evidenceId))) {
      referenceInvalid()
    }
  }
}

function canonicalFact<T extends { state: string }>(fact: T): T {
  if (fact.state !== 'OBSERVED') return fact
  const observed = fact as T & { evidenceBlockIds: string[] }
  return { ...observed, evidenceBlockIds: [...observed.evidenceBlockIds].sort(compare) }
}

function compareFacts(
  left: { value: string; evidenceBlockIds: readonly string[] },
  right: { value: string; evidenceBlockIds: readonly string[] },
): number {
  return compare(
    `${left.value}:${left.evidenceBlockIds.join(',')}`,
    `${right.value}:${right.evidenceBlockIds.join(',')}`,
  )
}

function referenceInvalid(): never {
  throw new Error('CONTENT_ASSET_VISION_REFERENCE_INVALID')
}

function hashCanonical(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalValue(value))).digest('hex')
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
