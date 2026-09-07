import { createHash } from 'node:crypto'

import {
  PRODUCT_PREPARE_EVIDENCE_JOB_TYPE,
  productEvidenceBusinessOutcomeSchema,
  productPrepareEvidenceJobInputSchema,
  type ProductEvidenceBusinessOutcome,
  type ProductEvidenceProfile,
  type ProductPrepareEvidenceJobResult,
} from '@aivoya/contracts'
import {
  withTenantTransaction,
  KnowledgeStore,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'
import {
  ensureProductEvidenceAsset,
  type ObjectStorageProvider,
  type ProductEvidenceAssetInput,
  type ProductEvidenceAssetRef,
  type ProviderExecutionContext,
} from '@aivoya/provider-sdk'

import type {
  ExtractedDocument,
  ExtractedSegment,
  ExtractionLimits,
  SourceLocator,
} from '../extractors/extractor.types.js'
import { DEFAULT_EXTRACTION_LIMITS, DocumentExtractionError } from '../extractors/extractor.types.js'
import { DocumentExtractorRegistry } from '../extractors/extractor-registry.js'
import {
  extractMultimodalAssets,
  type MultimodalAssetCandidate,
  type MultimodalAssetLocator,
} from '../extractors/multimodal-assets.js'
import { JobExecutionError } from './job-errors.js'
import type { ProcessorContext } from './job-processor.js'
import type {
  ProductEvidenceVisionReaderPort,
  ProductEvidenceVisionReadResult,
} from './product-evidence-vision-provider.js'
import {
  extractKnowledgeFromEvidence,
  type EvidenceKnowledgeExtractionDependencies,
} from './evidence-knowledge-extraction.js'
import type { LlmProvider } from '@aivoya/provider-sdk'

/**
 * The ceiling must hold for whichever provider actually serves the batch, and the
 * fallback is the weaker of the two. Real-key probes:
 *
 *   dashscope qwen3.7-flash  10/10, 30/30, 50/50 clean (50 in 3562ms)
 *   openai gpt-5.6-luna      10/10, 20/20, 30/30 twice clean; 50 lost one request
 *                            on each of two runs (UND_ERR_CONNECT_TIMEOUT, ECONNRESET)
 *
 * Losing a single candidate is not cheap: the reader has no retry on the fallback
 * path, so one dropped connection marks the whole evidence snapshot NEEDS_REVIEW.
 * 30 is the highest ceiling both providers cleared, and the residual cost is small —
 * a 69-image catalogue is 3 batches instead of 2, against 644s when this stage was
 * serial. The probes used 891-byte images, so they bound concurrency tolerance,
 * not production image latency.
 */
export const PRODUCT_EVIDENCE_VISUAL_CONCURRENCY = 30

const HARD_EVIDENCE_SCHEMA_VERSION = 'product-hard-evidence/1' as const
const NATIVE_METHOD = 'native-extractor' as const
const SOURCE_BLOCK_PREFIX = 'source-block:'

export const PRODUCT_EVIDENCE_BLOCK_CATEGORIES = Object.freeze([
  'EXTRACTED_TEXT',
  'EXTRACTED_TABLE',
  'OCR_TRANSCRIPT',
  'MACHINE_VISUAL_OBSERVATION',
  'ASSET_REFERENCE',
] as const)
export type ProductEvidenceBlockCategory = (typeof PRODUCT_EVIDENCE_BLOCK_CATEGORIES)[number]

export type ProductEvidenceBlockQuality = 'EXACT' | 'PARTIAL'

export type ProductEvidenceBlock = Readonly<{
  sourceBlockId: string
  category: ProductEvidenceBlockCategory
  sourceFileSha256: string
  profile: ProductEvidenceProfile
  profileVersion: string
  locator: EvidenceLocator
  method: string
  quality: ProductEvidenceBlockQuality
  text: string
}>

export type HardProductEvidence = Readonly<{
  schemaVersion: typeof HARD_EVIDENCE_SCHEMA_VERSION
  tenantId: string
  productId: string
  productFileId: string
  parseJobId: string
  sourceFileSha256: string
  profiles: readonly ProductEvidenceProfile[]
  profileVersions: Readonly<Partial<Record<ProductEvidenceProfile, string>>>
  blocks: readonly ProductEvidenceBlock[]
  businessOutcome: ProductEvidenceBusinessOutcome
  fingerprint: string
}>

export type BuildHardProductEvidenceInput = Readonly<{
  tenantId: string
  productId: string
  productFileId: string
  parseJobId: string
  sourceFileSha256: string
  document: ExtractedDocument
  profiles: readonly ProductEvidenceProfile[]
  profileVersions?: Readonly<Partial<Record<ProductEvidenceProfile, string>>>
  failedProfiles?: readonly ProductEvidenceProfile[]
  needsReview?: boolean
  supplementalSegments?: readonly ProductEvidenceSupplementalSegment[]
  assetReferences?: readonly ProductEvidenceAssetReference[]
}>

type EvidenceLocator = SourceLocator | MultimodalAssetLocator

export type ProductEvidenceSupplementalSegment = Readonly<{
  profile: 'OCR' | 'VISION'
  text: string
  locator: EvidenceLocator
  method: string
  quality: ProductEvidenceBlockQuality
}>

export type ProductEvidenceAssetReference = Readonly<{
  assetSha256: string
  locator: EvidenceLocator
  method: string
}>

/**
 * Converts only deterministic extractor output to hard evidence. This function deliberately has no
 * provider or model dependency: OCR and visual observations can be appended by a separate,
 * explicitly allowlisted secondary profile later in the workflow.
 */
export function buildHardProductEvidence(input: BuildHardProductEvidenceInput): HardProductEvidence {
  const profiles = uniqueSortedProfiles(input.profiles)
  const profileVersions = Object.freeze({ ...input.profileVersions })
  const failedProfiles = new Set(input.failedProfiles ?? [])
  const blocks = input.document.segments.flatMap((segment) => {
    const mapped = mapNativeSegment(segment, input.sourceFileSha256, profiles, profileVersions)
    return mapped === undefined ? [] : [mapped]
  })
  const supplementalBlocks = (input.supplementalSegments ?? []).map((segment) =>
    mapSupplementalSegment(segment, input.sourceFileSha256, profileVersions))
  const assetReferenceBlocks = (input.assetReferences ?? []).map((reference) =>
    mapAssetReference(reference, input.sourceFileSha256, profileVersions))
  const allBlocks = [...blocks, ...assetReferenceBlocks, ...supplementalBlocks]
  const businessOutcome = baselineOutcome(
    input.document.mimeType,
    profiles,
    allBlocks,
    failedProfiles,
    input.needsReview ?? false,
  )
  const withoutFingerprint = {
    schemaVersion: HARD_EVIDENCE_SCHEMA_VERSION,
    tenantId: input.tenantId,
    productId: input.productId,
    productFileId: input.productFileId,
    parseJobId: input.parseJobId,
    sourceFileSha256: input.sourceFileSha256,
    profiles,
    profileVersions,
    blocks: allBlocks,
    businessOutcome,
  }
  return Object.freeze({
    ...withoutFingerprint,
    fingerprint: sha256(canonicalJson(withoutFingerprint)),
  })
}

type EvidenceResultSnapshot = HardProductEvidence & Readonly<{ blockCount: number }>

export type ProductEvidenceResultStore = Readonly<{
  recordEvidenceResult(
    tx: Prisma.TransactionClient,
    input: Readonly<{
      parseJobId: string
      resultSnapshot: ProductPrepareEvidenceJobResult
      businessOutcome: ProductEvidenceBusinessOutcome
    }>,
  ): Promise<unknown>
}>

type EvidenceTransactionRunner = <T>(
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>

type EvidenceExtractor = Pick<DocumentExtractorRegistry, 'extract'>

type EvidenceSource = Readonly<{
  id: string
  tenantId: string
  productId: string
  productFileId: string
  backgroundJobId: string
  requestedById: string
  resultSnapshot: unknown | null
  product?: Readonly<{ name: string; description: string | null }>
  productFile: Readonly<{
    id: string
    productId: string
    objectKey: string
    mimeType: string
    sha256: string
    status?: string
    deletedAt?: Date | null
  }>
}>

export type ProductEvidenceProcessorDependencies = Readonly<{
  storage: ObjectStorageProvider
  extractors: EvidenceExtractor
  evidenceStore: ProductEvidenceResultStore
  assetExtractor?: EvidenceAssetExtractor
  assetStore?: ProductEvidenceAssetWriter
  assetLimits?: ExtractionLimits
  visionReader?: Pick<ProductEvidenceVisionReaderPort, 'read'>
  runTransaction?: EvidenceTransactionRunner
  llm?: LlmProvider
  knowledgeStore?: Pick<KnowledgeStore, 'commitExtraction'>
}>

export type ProductEvidenceProcessorResult = Readonly<{
  type: typeof PRODUCT_PREPARE_EVIDENCE_JOB_TYPE
  payload: ProductPrepareEvidenceJobResult
  evidence: HardProductEvidence
}>

type EvidenceAssetExtractor = (
  mimeType: string,
  bytes: Uint8Array,
  limits: ExtractionLimits,
  signal: AbortSignal,
) => Promise<readonly MultimodalAssetCandidate[]>

type ProductEvidenceAssetWriter = (
  input: ProductEvidenceAssetInput,
  context: ProviderExecutionContext,
) => Promise<ProductEvidenceAssetRef>

type VisualCandidateResult = Readonly<{
  assetReferences: readonly ProductEvidenceAssetReference[]
  supplementalSegments: readonly ProductEvidenceSupplementalSegment[]
  needsReview: boolean
}>

/** Worker processor for deterministic hard evidence plus the explicitly allowlisted visual stage. */
export class ProductEvidenceProcessor {
  private readonly storage: ObjectStorageProvider
  private readonly extractors: EvidenceExtractor
  private readonly evidenceStore: ProductEvidenceResultStore
  private readonly assetExtractor: EvidenceAssetExtractor
  private readonly assetStore: ProductEvidenceAssetWriter | undefined
  private readonly assetLimits: ExtractionLimits
  private readonly visionReader: Pick<ProductEvidenceVisionReaderPort, 'read'> | undefined
  private readonly runTransaction: EvidenceTransactionRunner
  private readonly llm: LlmProvider | undefined
  private readonly knowledgeStore: Pick<KnowledgeStore, 'commitExtraction'>

  constructor(dependencies: ProductEvidenceProcessorDependencies) {
    this.storage = dependencies.storage
    this.extractors = dependencies.extractors
    this.evidenceStore = dependencies.evidenceStore
    this.assetExtractor = dependencies.assetExtractor ?? extractMultimodalAssets
    this.assetStore = dependencies.assetStore ?? defaultAssetStore(dependencies.storage)
    this.assetLimits = dependencies.assetLimits ?? DEFAULT_EXTRACTION_LIMITS
    this.visionReader = dependencies.visionReader
    this.runTransaction = dependencies.runTransaction ?? withTenantTransaction
    this.llm = dependencies.llm
    this.knowledgeStore = dependencies.knowledgeStore ?? new KnowledgeStore()
  }

  async execute(rawInput: unknown, context: ProcessorContext): Promise<ProductEvidenceProcessorResult> {
    const parsed = productPrepareEvidenceJobInputSchema.safeParse(rawInput)
    if (!parsed.success) throw new JobExecutionError('JOB_INPUT_INVALID', 'JOB_INPUT_INVALID', false)
    const input = parsed.data
    const source = await this.runTransaction(
      transactionContext(context, SYSTEM_ACTOR_ID),
      async (tx) => {
        const found = await tx.parseJob.findUnique({
          where: { id: input.parseJobId },
          include: {
            productFile: true,
            product: { select: { name: true, description: true } },
          },
        }) as EvidenceSource | null
        validateSource(found, context)
        return found
      },
    )

    const replay = readPersistedEvidence(source.resultSnapshot, source, input)
    if (replay !== undefined) {
      await this.extractKnowledge(source, replay.evidence, context)
      return replay
    }

    context.signal.throwIfAborted()
    await context.reportProgress(5)
    let document: ExtractedDocument
    let objectBytes: Uint8Array | undefined
    let failedProfiles: readonly ProductEvidenceProfile[] = []
    try {
      const stream = await this.storage.getObject({ key: source.productFile.objectKey }, {
        tenantId: context.tenantId,
        requestId: context.jobId,
        signal: context.signal,
      })
      objectBytes = await readBoundedObject(stream, this.assetLimits.maxInputBytes, context.signal)
      await context.reportProgress(25)
      document = await this.extractors.extract({
        verifiedMimeType: source.productFile.mimeType,
        stream: streamFromBytes(objectBytes),
      }, context.signal)
    } catch (caught) {
      if (!(caught instanceof DocumentExtractionError)) throw caught
      document = { mimeType: source.productFile.mimeType, segments: [] }
      failedProfiles = input.profiles.filter((profile) => isBaselineProfile(profile))
    }

    context.signal.throwIfAborted()
    const supplementalSegments: ProductEvidenceSupplementalSegment[] = []
    const assetReferences: ProductEvidenceAssetReference[] = []
    let multimodalNeedsReview = false
    let imageProgress: { completed: number; total: number } | undefined
    let imageProgressReportChain = Promise.resolve()
    const reportImageProgress = (progress: number): Promise<void> => {
      if (imageProgress === undefined) return Promise.resolve()
      const checkpoint = { imageProgress }
      imageProgressReportChain = imageProgressReportChain.then(() => context.reportProgress(progress, checkpoint))
      return imageProgressReportChain
    }
    if (objectBytes !== undefined && supportsMultimodalAssets(source.productFile.mimeType)
      && (input.profiles.includes('OCR') || input.profiles.includes('VISION'))) {
      let candidates: readonly MultimodalAssetCandidate[] = []
      try {
        candidates = await this.assetExtractor(
          source.productFile.mimeType,
          objectBytes,
          this.assetLimits,
          context.signal,
        )
      } catch (caught) {
        context.signal.throwIfAborted()
        if (!(caught instanceof DocumentExtractionError)) throw caught
        multimodalNeedsReview = true
      }
      if (candidates.length > 0) {
        // This is the first truthful checkpoint: extraction has supplied the exact candidate count,
        // while no visual candidate has completed yet.
        imageProgress = { completed: 0, total: candidates.length }
        await reportImageProgress(25)
      }
      const candidateResults = await mapWithConcurrency(
        candidates,
        PRODUCT_EVIDENCE_VISUAL_CONCURRENCY,
        async (candidate): Promise<VisualCandidateResult> => {
          context.signal.throwIfAborted()
          const candidateAssetReferences: ProductEvidenceAssetReference[] = []
          let needsReview = false
          if (this.assetStore) {
            try {
              await this.assetStore({
                tenantId: source.tenantId,
                parseJobId: source.id,
                assetSha256: candidate.sha256,
                bytes: candidate.bytes,
                contentType: candidate.mimeType,
              }, {
                tenantId: context.tenantId,
                requestId: context.jobId,
                signal: context.signal,
              })
              candidateAssetReferences.push({
                assetSha256: candidate.sha256,
                locator: candidate.locator,
                method: `derived-asset;assetSha256=${candidate.sha256}`,
              })
            } catch {
              context.signal.throwIfAborted()
              needsReview = true
            }
          }
          let candidateResult: VisualCandidateResult
          if (!this.visionReader) {
            candidateResult = { assetReferences: candidateAssetReferences, supplementalSegments: [], needsReview: true }
          } else {
            try {
              const read = await this.visionReader.read({
                images: [{ mimeType: candidate.mimeType, bytes: candidate.bytes }],
                // WHOLE_FILE is a valid extractor locator but the provider port predates that
                // locator. It is still passed through unchanged at runtime and retained below.
                sourceLocator: candidate.locator as SourceLocator,
                signal: context.signal,
              })
              candidateResult = {
                assetReferences: candidateAssetReferences,
                supplementalSegments: visionSegments(candidate, read, input.profiles),
                needsReview,
              }
            } catch {
              context.signal.throwIfAborted()
              candidateResult = { assetReferences: candidateAssetReferences, supplementalSegments: [], needsReview: true }
            }
          }
          // Count completion, not start: candidates finish out of order under the 30-way limit.
          imageProgress = { completed: imageProgress!.completed + 1, total: imageProgress!.total }
          await reportImageProgress(25)
          return candidateResult
        },
      )
      // mapWithConcurrency retains input indexing; merge only after all workers finish so
      // evidence block order remains the candidate order, not provider completion order.
      for (const candidateResult of candidateResults) {
        assetReferences.push(...candidateResult.assetReferences)
        supplementalSegments.push(...candidateResult.supplementalSegments)
        multimodalNeedsReview ||= candidateResult.needsReview
      }
    }

    context.signal.throwIfAborted()
    if (imageProgress === undefined) await context.reportProgress(75)
    else await reportImageProgress(75)
    const evidence = buildHardProductEvidence({
      tenantId: source.tenantId,
      productId: source.productId,
      productFileId: source.productFileId,
      parseJobId: source.id,
      sourceFileSha256: source.productFile.sha256,
      document,
      profiles: input.profiles,
      profileVersions: {
        TEXT: input.parserVersion,
        TABLE: input.parserVersion,
        METADATA: input.preprocessVersion,
        OCR: input.modelVersion,
        VISION: input.modelVersion,
      },
      failedProfiles,
      needsReview: multimodalNeedsReview,
      supplementalSegments,
      assetReferences,
    })
    const payload = publicResult(evidence)
    const snapshot: EvidenceResultSnapshot = { ...evidence, blockCount: evidence.blocks.length }

    if (imageProgress === undefined) await context.reportProgress(95)
    else await reportImageProgress(95)
    await this.runTransaction(
      transactionContext(context, source.requestedById),
      async (tx) => {
        context.signal.throwIfAborted()
        await this.evidenceStore.recordEvidenceResult(tx, {
          parseJobId: source.id,
          // ProductJobStore intentionally accepts the public result contract and stores the
          // immutable JSON snapshot. The concrete snapshot retains hard blocks for readback.
          resultSnapshot: snapshot as unknown as ProductPrepareEvidenceJobResult,
          businessOutcome: evidence.businessOutcome,
        })
      },
    )
    await this.extractKnowledge(source, evidence, context)
    context.signal.throwIfAborted()
    return { type: PRODUCT_PREPARE_EVIDENCE_JOB_TYPE, payload, evidence }
  }

  private async extractKnowledge(
    source: EvidenceSource,
    evidence: HardProductEvidence,
    context: ProcessorContext,
  ): Promise<void> {
    // 双保险：提炼模块内部自带失败隔离，这里再兜一层，确保任何路径（含依赖组装、
    // 参数读取）的异常都不会波及已成功落盘的 evidence job。
    try {
      const dependencies: EvidenceKnowledgeExtractionDependencies = {
        committer: this.knowledgeStore,
        runTransaction: this.runTransaction,
        ...(this.llm === undefined ? {} : { llm: this.llm }),
      }
      await extractKnowledgeFromEvidence(dependencies, {
        tenantId: source.tenantId,
        productId: source.productId,
        productFileId: source.productFileId,
        parseJobId: source.id,
        actorId: source.requestedById,
        requestId: context.jobId,
        signal: context.signal,
        productName: source.product?.name ?? '',
        productDescription: source.product?.description ?? null,
        blocks: evidence.blocks,
      })
    } catch (error) {
      process.stdout.write(`${JSON.stringify({
        event: 'evidence_knowledge_extraction_failed',
        parseJobId: source.id,
        stage: 'outer-guard',
        error: error instanceof Error ? error.message.slice(0, 300) : 'UNKNOWN',
      })}\n`)
    }
  }
}

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

function mapNativeSegment(
  segment: ExtractedSegment,
  sourceFileSha256: string,
  profiles: readonly ProductEvidenceProfile[],
  profileVersions: Readonly<Partial<Record<ProductEvidenceProfile, string>>>,
): ProductEvidenceBlock | undefined {
  const profile = profileForLocator(segment.locator)
  if (profile === undefined || !profiles.includes(profile)) return undefined
  const category = categoryForProfile(profile)
  const profileVersion = profileVersions[profile] ?? `${profile.toLowerCase()}/1`
  const identity = {
    sourceFileSha256,
    profile,
    profileVersion,
    locator: segment.locator,
    method: NATIVE_METHOD,
    quality: 'EXACT' as const,
    text: segment.text,
  }
  return {
    sourceBlockId: `${SOURCE_BLOCK_PREFIX}${sha256(canonicalJson(identity))}`,
    category,
    sourceFileSha256,
    profile,
    profileVersion,
    locator: segment.locator,
    method: NATIVE_METHOD,
    quality: 'EXACT',
    text: segment.text,
  }
}

function profileForLocator(locator: SourceLocator): ProductEvidenceProfile | undefined {
  const direct = locator.type === 'ARCHIVE_ENTRY' ? locator.locator : locator
  if (direct.type === 'METADATA') return 'METADATA'
  if (direct.type === 'TABLE' || direct.type === 'ROW' || direct.type === 'CELL') return 'TABLE'
  if (direct.type === 'TEXT' || direct.type === 'PAGE' || direct.type === 'PARAGRAPH' || direct.type === 'SLIDE') return 'TEXT'
  return undefined
}

function mapSupplementalSegment(
  segment: ProductEvidenceSupplementalSegment,
  sourceFileSha256: string,
  profileVersions: Readonly<Partial<Record<ProductEvidenceProfile, string>>>,
): ProductEvidenceBlock {
  const profileVersion = profileVersions[segment.profile] ?? `${segment.profile.toLowerCase()}/1`
  const identity = {
    sourceFileSha256,
    profile: segment.profile,
    profileVersion,
    locator: segment.locator,
    method: segment.method,
    quality: segment.quality,
    text: segment.text,
  }
  return {
    sourceBlockId: `${SOURCE_BLOCK_PREFIX}${sha256(canonicalJson(identity))}`,
    category: segment.profile === 'OCR' ? 'OCR_TRANSCRIPT' : 'MACHINE_VISUAL_OBSERVATION',
    sourceFileSha256,
    profile: segment.profile,
    profileVersion,
    locator: segment.locator,
    method: segment.method,
    quality: segment.quality,
    text: segment.text,
  }
}

function mapAssetReference(
  reference: ProductEvidenceAssetReference,
  sourceFileSha256: string,
  profileVersions: Readonly<Partial<Record<ProductEvidenceProfile, string>>>,
): ProductEvidenceBlock {
  const profile: ProductEvidenceProfile = 'METADATA'
  const profileVersion = profileVersions[profile] ?? `${profile.toLowerCase()}/1`
  const identity = {
    sourceFileSha256,
    profile,
    profileVersion,
    locator: reference.locator,
    method: reference.method,
    quality: 'EXACT' as const,
    text: '图片资产',
  }
  return {
    sourceBlockId: `${SOURCE_BLOCK_PREFIX}${sha256(canonicalJson(identity))}`,
    category: 'ASSET_REFERENCE',
    sourceFileSha256,
    profile,
    profileVersion,
    locator: reference.locator,
    method: reference.method,
    quality: 'EXACT',
    text: '图片资产',
  }
}

function visionSegments(
  candidate: MultimodalAssetCandidate,
  read: ProductEvidenceVisionReadResult,
  profiles: readonly ProductEvidenceProfile[],
): readonly ProductEvidenceSupplementalSegment[] {
  const segments: ProductEvidenceSupplementalSegment[] = []
  if (profiles.includes('OCR') && read.ocrText.trim()) {
    segments.push({
      profile: 'OCR', text: read.ocrText, locator: candidate.locator,
      method: visionMethod(candidate, read, 'ocrText'), quality: 'EXACT',
    })
  }
  if (!profiles.includes('VISION')) return segments
  const visualFields: readonly [
    keyof Pick<ProductEvidenceVisionReadResult, 'visualObservations' | 'layoutRelations' | 'visualAnchors' | 'unknowns'>,
    ProductEvidenceBlockQuality,
  ][] = [
    ['visualObservations', 'EXACT'],
    ['layoutRelations', 'EXACT'],
    ['visualAnchors', 'EXACT'],
    ['unknowns', 'PARTIAL'],
  ]
  for (const [field, quality] of visualFields) {
    for (const text of read[field]) {
      if (!text.trim()) continue
      segments.push({
        profile: 'VISION', text, locator: candidate.locator,
        method: visionMethod(candidate, read, field), quality,
      })
    }
  }
  return segments
}

function visionMethod(
  candidate: MultimodalAssetCandidate,
  read: ProductEvidenceVisionReadResult,
  field: string,
): string {
  return `vision:${read.provider}/${read.model};durationMs=${read.durationMs};assetSha256=${candidate.sha256};field=${field}`
}

function defaultAssetStore(storage: ObjectStorageProvider): ProductEvidenceAssetWriter | undefined {
  if (typeof storage.headObject !== 'function' || typeof storage.putObject !== 'function') return undefined
  return (input, context) => ensureProductEvidenceAsset(storage, input, context)
}

function categoryForProfile(profile: ProductEvidenceProfile): ProductEvidenceBlockCategory {
  if (profile === 'METADATA') return 'ASSET_REFERENCE'
  if (profile === 'TABLE') return 'EXTRACTED_TABLE'
  return 'EXTRACTED_TEXT'
}

function baselineOutcome(
  mimeType: string,
  profiles: readonly ProductEvidenceProfile[],
  blocks: readonly ProductEvidenceBlock[],
  failedProfiles: ReadonlySet<ProductEvidenceProfile>,
  needsReview = false,
): ProductEvidenceBusinessOutcome {
  if (needsReview) return 'NEEDS_REVIEW'
  if (failedProfiles.size > 0) return blocks.length > 0 ? 'PARTIAL' : 'UNUSABLE'
  if (blocks.length === 0) {
    if (mimeType.startsWith('image/') && needsTextOrTable(profiles)) return 'NEEDS_VISION'
    if (mimeType.startsWith('video/')) return 'NEEDS_VISION'
    if (mimeType === 'application/pdf' && needsTextOrTable(profiles)) return 'NEEDS_OCR'
    return 'UNUSABLE'
  }
  if (
    mimeType.startsWith('image/')
    && needsTextOrTable(profiles)
    && !blocks.some((block) => block.profile === 'OCR' || block.profile === 'VISION')
  ) return 'NEEDS_VISION'
  if (mimeType.startsWith('video/') && needsTextOrTable(profiles)) return 'NEEDS_VISION'
  return 'COMPLETE'
}

function needsTextOrTable(profiles: readonly ProductEvidenceProfile[]): boolean {
  return profiles.includes('TEXT') || profiles.includes('TABLE')
}

function isBaselineProfile(profile: ProductEvidenceProfile): boolean {
  return profile === 'TEXT' || profile === 'TABLE' || profile === 'METADATA'
}

function uniqueSortedProfiles(profiles: readonly ProductEvidenceProfile[]): readonly ProductEvidenceProfile[] {
  return Object.freeze([...new Set(profiles)].sort())
}

function publicResult(evidence: HardProductEvidence): ProductPrepareEvidenceJobResult {
  return {
    productId: evidence.productId,
    productFileId: evidence.productFileId,
    sourceFileSha256: evidence.sourceFileSha256,
    businessOutcome: evidence.businessOutcome,
    profiles: [...evidence.profiles],
    blockCount: evidence.blocks.length,
  }
}

function readPersistedEvidence(
  value: unknown,
  source: EvidenceSource,
  input: { profiles: readonly ProductEvidenceProfile[] },
): ProductEvidenceProcessorResult | undefined {
  if (!isRecord(value)) return undefined
  const outcome = value.businessOutcome
  const sourceSha = value.sourceFileSha256
  if (typeof outcome !== 'string' || typeof sourceSha !== 'string') return undefined
  const parsedOutcome = productEvidenceBusinessOutcomeSchema.safeParse(outcome)
  if (!parsedOutcome.success || sourceSha !== source.productFile.sha256) return undefined
  const blocks = value.blocks
  if (!Array.isArray(blocks)) return undefined
  const payload: ProductPrepareEvidenceJobResult = {
    productId: source.productId,
    productFileId: source.productFileId,
    sourceFileSha256: sourceSha,
    businessOutcome: parsedOutcome.data,
    profiles: [...uniqueSortedProfiles(input.profiles)],
    blockCount: typeof value.blockCount === 'number' ? value.blockCount : blocks.length,
  }
  return {
    type: PRODUCT_PREPARE_EVIDENCE_JOB_TYPE,
    payload,
    evidence: value as unknown as HardProductEvidence,
  }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return []
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error('CONCURRENCY_INVALID')
  }
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const worker = async (): Promise<void> => {
    while (true) {
      const index = nextIndex
      nextIndex += 1
      if (index >= items.length) return
      results[index] = await mapper(items[index]!, index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()))
  return results
}

async function readBoundedObject(
  stream: ReadableStream<Uint8Array>,
  maximum: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  const abort = () => { void reader.cancel(signal.reason) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    while (true) {
      signal.throwIfAborted()
      const result = await reader.read()
      signal.throwIfAborted()
      if (result.done) break
      length += result.value.byteLength
      if (length > maximum) {
        await reader.cancel('INPUT_TOO_LARGE')
        throw new DocumentExtractionError('INPUT_TOO_LARGE')
      }
      chunks.push(result.value)
    }
  } finally {
    signal.removeEventListener('abort', abort)
    reader.releaseLock()
  }
  const output = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}

function streamFromBytes(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

function supportsMultimodalAssets(mimeType: string): boolean {
  const normalized = mimeType.toLowerCase().split(';', 1)[0]!.trim()
  return normalized.startsWith('image/')
    || normalized === 'application/pdf'
    || normalized === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    || normalized === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    || normalized === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
}

function validateSource(source: EvidenceSource | null, context: ProcessorContext): asserts source is EvidenceSource {
  if (!source
    || source.tenantId !== context.tenantId
    || source.backgroundJobId !== context.jobId
    || source.productFile.id !== source.productFileId
    || source.productFile.productId !== source.productId
    || source.productFile.status === 'DELETED'
    || source.productFile.deletedAt !== undefined && source.productFile.deletedAt !== null) {
    throw new JobExecutionError('PRODUCT_EVIDENCE_SOURCE_INVALID', 'PRODUCT_EVIDENCE_SOURCE_INVALID', false)
  }
  if (!/^[a-f0-9]{64}$/u.test(source.productFile.sha256)) {
    throw new JobExecutionError('PRODUCT_EVIDENCE_SOURCE_INVALID', 'PRODUCT_EVIDENCE_SOURCE_INVALID', false)
  }
}

function transactionContext(context: ProcessorContext, actorId: string): TenantTransactionContext {
  return { tenantId: context.tenantId, actorId, requestId: context.jobId }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
