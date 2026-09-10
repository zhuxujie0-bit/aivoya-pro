import { createHash } from "node:crypto"

import type { XiweiKnowledge } from "./product-analysis-api"

export const PRODUCT_DIMENSION_SCORE_ALGORITHM_VERSION = "coverage-evidence-v1"

export const PRODUCT_SCORE_DIMENSIONS = [
  "advantages",
  "benefits",
  "roles",
  "scenarios",
  "limits",
  "credibility",
] as const satisfies readonly (keyof XiweiKnowledge)[]

export type ProductScoreDimension = (typeof PRODUCT_SCORE_DIMENSIONS)[number]

const DIMENSION_LABELS: Record<ProductScoreDimension, string> = {
  advantages: "能力优势",
  benefits: "客户收益",
  roles: "适用角色",
  scenarios: "应用场景",
  limits: "限制条件",
  credibility: "可信度依据",
}

export function productDimensionLabel(dimension: ProductScoreDimension): string {
  return DIMENSION_LABELS[dimension]
}

export interface ProductKnowledgeMaterial {
  id: string
  fileName: string
  status: string
  sha256: string
  createdAt?: string
}

export interface ProductKnowledgeEvidence {
  id?: string
  productFileId: string
  locator: unknown
  excerpt: string
}

export interface ProductKnowledgeItem {
  id: string
  dimension: keyof XiweiKnowledge
  versionId: string
  versionNumber: number
  title: string
  body: string
  evidence: readonly ProductKnowledgeEvidence[]
  versionCreatedAt?: string
}

export interface ProductKnowledgeSource {
  productId: string
  materials: readonly ProductKnowledgeMaterial[]
  items: readonly ProductKnowledgeItem[]
}

export interface ProductOverviewItem {
  id: string
  title: string
  content: string
  sources: Array<{
    id: string
    evidenceId: string
    productFileId?: string
    fileName: string
    location: string
    createdAt: string | null
  }>
}

export interface ProductDimensionScoreResult {
  key: ProductScoreDimension
  label: string
  score: number
  hasData: boolean
  reason: string
  metrics: {
    itemCount: number
    substantiveItemCount: number
    evidenceBackedItemCount: number
    preciseEvidenceItemCount: number
    sourceFileCount: number
    averageContentLength: number
  }
}

export interface ProductScoreProjection {
  productId: string
  sourceFingerprint: string
  algorithmVersion: string
  calculatedAt: string
  overview: {
    label: "产品简介 / 产品定位"
    hasData: boolean
    items: ProductOverviewItem[]
  }
  materialSummary: {
    total: number
    parsed: number
  }
  dimensions: ProductDimensionScoreResult[]
}

/**
 * Deterministic score: 65% coverage + 35% evidence support.
 * Coverage is 60% saturating item count plus 40% mean content richness. Evidence
 * is the mean strongest traceability per item (precise locator=1, whole file=.5).
 * There is deliberately no floor: an empty dimension is exactly zero.
 */
export function calculateProductScoreProjection(
  source: ProductKnowledgeSource,
  calculatedAt = new Date().toISOString(),
): ProductScoreProjection {
  const orderedMaterials = [...source.materials].sort(compareById)
  const orderedItems = [...source.items]
    .map((item) => ({ ...item, evidence: [...item.evidence].sort(compareEvidence) }))
    .sort(compareById)
  const materialIds = new Set(orderedMaterials.map(({ id }) => id))
  const parsedMaterialCount = orderedMaterials.filter(({ status }) => status === "PARSED").length
  const sourceFingerprint = fingerprintSource(source.productId, orderedMaterials, orderedItems)

  const dimensions = PRODUCT_SCORE_DIMENSIONS.map((dimension) => scoreDimension({
    dimension,
    items: orderedItems.filter((item) => item.dimension === dimension),
    materialIds,
    materialCount: orderedMaterials.length,
    parsedMaterialCount,
  }))

  const facts = orderedItems
    .filter((item) => item.dimension === "facts")
    .map((item) => toOverviewItem(item, orderedMaterials))
    .sort(compareOverviewItems)

  return {
    productId: source.productId,
    sourceFingerprint,
    algorithmVersion: PRODUCT_DIMENSION_SCORE_ALGORITHM_VERSION,
    calculatedAt,
    overview: {
      label: "产品简介 / 产品定位",
      hasData: facts.length > 0,
      items: facts,
    },
    materialSummary: { total: orderedMaterials.length, parsed: parsedMaterialCount },
    dimensions,
  }
}

function scoreDimension(input: {
  dimension: ProductScoreDimension
  items: readonly ProductKnowledgeItem[]
  materialIds: ReadonlySet<string>
  materialCount: number
  parsedMaterialCount: number
}): ProductDimensionScoreResult {
  const itemCount = input.items.length
  if (itemCount === 0) {
    // 只要有已解析的资料，六个维度就都要给分——某一维没有支撑是「分低」，不是
    // 「没有这一维」。把它画成缺口会让客户以为系统没读这块，而事实是读了、没找到。
    // 一份资料都没解析时才是真的无从评分。
    const scored = input.parsedMaterialCount > 0
    return {
      key: input.dimension,
      label: DIMENSION_LABELS[input.dimension],
      score: 0,
      hasData: scored,
      reason: scored
        ? `已解析的 ${input.parsedMaterialCount} 份资料里没有支撑这一维度的内容，因此得分为 0。`
        : `还没有已解析的资料，无法评分；当前关联 ${input.materialCount} 份资料。`,
      metrics: emptyMetrics(),
    }
  }

  const contentLengths = input.items.map((item) => normalizedLength(`${item.title} ${item.body}`))
  const richness = contentLengths.reduce((sum, length) => sum + Math.min(1, Math.sqrt(length / 160)), 0) / itemCount
  const quantityCoverage = 1 - Math.exp(-itemCount / 5)
  const coverage = 0.6 * quantityCoverage + 0.4 * richness

  const supports = input.items.map((item) => strongestEvidenceSupport(item.evidence, input.materialIds))
  const evidenceSupport = supports.reduce((sum, support) => sum + support, 0) / itemCount
  const score = Math.round(100 * (0.65 * coverage + 0.35 * evidenceSupport))
  const evidenceBackedItemCount = supports.filter((support) => support > 0).length
  const preciseEvidenceItemCount = supports.filter((support) => support === 1).length
  const sourceFileCount = new Set(input.items.flatMap((item) => item.evidence
    .filter(({ productFileId }) => input.materialIds.has(productFileId))
    .map(({ productFileId }) => productFileId))).size
  const substantiveItemCount = contentLengths.filter((length) => length >= 80).length
  const averageContentLength = Math.round(contentLengths.reduce((sum, length) => sum + length, 0) / itemCount)

  return {
    key: input.dimension,
    label: DIMENSION_LABELS[input.dimension],
    score,
    hasData: true,
    reason: buildReason({
      itemCount,
      substantiveItemCount,
      evidenceBackedItemCount,
      preciseEvidenceItemCount,
      sourceFileCount,
      materialCount: input.materialCount,
      parsedMaterialCount: input.parsedMaterialCount,
    }),
    metrics: {
      itemCount,
      substantiveItemCount,
      evidenceBackedItemCount,
      preciseEvidenceItemCount,
      sourceFileCount,
      averageContentLength,
    },
  }
}

function buildReason(input: {
  itemCount: number
  substantiveItemCount: number
  evidenceBackedItemCount: number
  preciseEvidenceItemCount: number
  sourceFileCount: number
  materialCount: number
  parsedMaterialCount: number
}): string {
  const evidenceText = input.evidenceBackedItemCount === 0
    ? "尚无条目可追溯到具体资料"
    : `${input.evidenceBackedItemCount} 条有资料来源，其中 ${input.preciseEvidenceItemCount} 条定位到具体位置，覆盖 ${input.sourceFileCount} 份来源资料`
  return `共 ${input.itemCount} 条，${input.substantiveItemCount} 条内容充实；${evidenceText}。当前关联 ${input.materialCount} 份资料，${input.parsedMaterialCount} 份已完成解析。`
}

function strongestEvidenceSupport(
  evidence: readonly ProductKnowledgeEvidence[],
  materialIds: ReadonlySet<string>,
): number {
  let strongest = 0
  for (const item of evidence) {
    if (!materialIds.has(item.productFileId)) continue
    strongest = Math.max(strongest, isPreciseLocator(item.locator) ? 1 : 0.5)
  }
  return strongest
}

function isPreciseLocator(value: unknown): boolean {
  const locator = record(value)
  if (!locator) return false
  if (locator.type === "ARCHIVE_ENTRY") return isPreciseLocator(locator.locator)
  return typeof locator.type === "string" && locator.type !== "WHOLE_FILE"
}

function toOverviewItem(
  item: ProductKnowledgeItem,
  materials: readonly ProductKnowledgeMaterial[],
): ProductOverviewItem {
  const files = new Map(materials.map((material) => [material.id, material.fileName]))
  const seen = new Set<string>()
  const sources: ProductOverviewItem["sources"] = []
  for (const evidence of item.evidence) {
    const fileName = files.get(evidence.productFileId)
    if (!fileName) continue
    const location = locatorLabel(evidence.locator)
    const evidenceId = evidence.id ?? stableOverviewSourceId(item.id, evidence)
    const key = evidenceId
    if (seen.has(key)) continue
    seen.add(key)
    const material = materials.find(({ id }) => id === evidence.productFileId)
    sources.push({
      id: evidenceId,
      evidenceId,
      productFileId: evidence.productFileId,
      fileName,
      location,
      createdAt: material?.createdAt ?? item.versionCreatedAt ?? null,
    })
  }
  sources.sort((left, right) => compareOptionalDateDesc(left.createdAt, right.createdAt) || left.id.localeCompare(right.id))
  return { id: item.id, title: item.title, content: item.body, sources }
}

function compareOverviewItems(left: ProductOverviewItem, right: ProductOverviewItem): number {
  const leftDate = latestSourceDate(left)
  const rightDate = latestSourceDate(right)
  return compareOptionalDateDesc(leftDate, rightDate) || left.id.localeCompare(right.id)
}

function latestSourceDate(item: ProductOverviewItem): string | null {
  return item.sources.reduce<string | null>((latest, source) => {
    if (!source.createdAt) return latest
    return !latest || source.createdAt > latest ? source.createdAt : latest
  }, null)
}

function compareOptionalDateDesc(left: string | null, right: string | null): number {
  if (left && right) return right.localeCompare(left)
  if (left) return -1
  if (right) return 1
  return 0
}

function stableOverviewSourceId(itemId: string, evidence: ProductKnowledgeEvidence): string {
  return createHash("sha256").update(JSON.stringify({ itemId, evidence })).digest("hex")
}

function locatorLabel(value: unknown): string {
  const locator = record(value)
  if (!locator || typeof locator.type !== "string") return "具体位置"
  switch (locator.type) {
    case "PAGE": return `第 ${positiveInteger(locator.pageNumber)} 页`
    case "PARAGRAPH": return `第 ${positiveInteger(locator.paragraphNumber)} 段`
    case "TABLE": return `第 ${positiveInteger(locator.tableNumber)} 个表格`
    case "SLIDE": return `第 ${positiveInteger(locator.slideNumber)} 页幻灯片`
    case "SHEET_CELL": return `${textValue(locator.sheetName, "工作表")} ${textValue(locator.cellRange, "单元格")}`
    case "TIME_RANGE": return `${nonNegativeInteger(locator.startMs)}–${positiveInteger(locator.endMs)} 毫秒`
    case "TEXT_RANGE": return `文本位置 ${nonNegativeInteger(locator.startOffset)}–${positiveInteger(locator.endOffset)}`
    case "ARCHIVE_ENTRY": return `${textValue(locator.path, "压缩包文件")} · ${locatorLabel(locator.locator)}`
    case "WHOLE_FILE": return "整份文件"
    default: return "具体位置"
  }
}

function fingerprintSource(
  productId: string,
  materials: readonly ProductKnowledgeMaterial[],
  items: readonly ProductKnowledgeItem[],
): string {
  return createHash("sha256").update(JSON.stringify({ productId, materials, items })).digest("hex")
}

function emptyMetrics(): ProductDimensionScoreResult["metrics"] {
  return {
    itemCount: 0,
    substantiveItemCount: 0,
    evidenceBackedItemCount: 0,
    preciseEvidenceItemCount: 0,
    sourceFileCount: 0,
    averageContentLength: 0,
  }
}

function normalizedLength(value: string): number {
  return [...value.normalize("NFKC").replace(/\s+/gu, " ").trim()].length
}

function compareById(left: { id: string }, right: { id: string }): number {
  return left.id.localeCompare(right.id)
}

function compareEvidence(left: ProductKnowledgeEvidence, right: ProductKnowledgeEvidence): number {
  return JSON.stringify(left).localeCompare(JSON.stringify(right))
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function positiveInteger(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 1
}

function nonNegativeInteger(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0
}

function textValue(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback
}
