import type {
  DigitalHumanExecutionBinding,
  DigitalHumanLiveProvenance,
  DigitalHumanRecoveryState,
} from '@aivoya/contracts'

/**
 * The four content types a tenant can request today. This is the single vocabulary every module
 * boundary in this directory is keyed on — callers (JobRunner materialization,
 * ProductionContentAssetWorkflow job creation) look modules up by this value instead of re-deriving
 * per-type facts (asset kind, title, truth-fixture status) with their own inline
 * `generationType === 'X' ? 'Y' : 'Z'` ternaries.
 */
export type ContentAssetModuleType = 'PRODUCT_MANUAL' | 'POSTER' | 'FACTORY_TOUR' | 'DIGITAL_HUMAN'

/**
 * The subset of Prisma's `AssetKind` enum (packages/database/prisma/schema.prisma) these four
 * modules ever write to ContentAsset.kind. Kept as a local literal union rather than importing the
 * generated Prisma enum: @aivoya/database's public index does not re-export it, and this file has no
 * other reason to depend on Prisma's generated output — the two string sets are required to match by
 * the `contentAsset.create({ data: { kind } })` call site in job-runner.ts, which is typechecked
 * against the real enum there.
 */
export type ContentAssetKind = 'DOCUMENT' | 'POSTER' | 'VIDEO' | 'DIGITAL_HUMAN'

/**
 * Facts every module declares about itself, independent of how/when it actually produces bytes.
 * JobRunner and ProductionContentAssetWorkflow consult this instead of branching on
 * `generationType` themselves — a module's own declaration is the one place that can drift out of
 * sync with the code that implements it, which is exactly why it lives next to that implementation.
 */
export interface ContentAssetModuleDescriptor {
  readonly contentType: ContentAssetModuleType
  readonly assetKind: ContentAssetKind
  /**
   * The BackgroundJob.type this content type is queued/executed under. Not the same axis as
   * `isFixedFixture`: FACTORY_TOUR and DIGITAL_HUMAN are pinned to
   * `content.asset.fixed-generation.v1` by the request-creation and job-runner materialization code
   * paths (see production-content-asset-workflow.ts / job-runner.ts) — that routing is a durable
   * architectural split, not a "fixture vs real" flag, and stays even once a module's `isFixedFixture`
   * below turns false.
   */
  readonly jobType: 'content.asset.workflow.v1' | 'content.asset.fixed-generation.v1'
  /**
   * True while this module's generation path is a static committed fixture or mock, never a live
   * paid-provider/model call. Must stay honest: nothing downstream may treat a `true` module as if
   * it produced real, per-request content. Flips to `false` only when the module's own
   * implementation is replaced with real generation — no other file needs to change for that.
   */
  readonly isFixedFixture: boolean
  /** Materialized ContentAssetVersion.changeNote for this content type (constant per module today). */
  readonly changeNote: string
  titleFor(locale: string | null): string
}

/** The single produced-file shape every module's materialization path collapses into. JobRunner
 *  writes ContentAsset/ContentAssetVersion straight from this — it never re-derives assetKind/title/
 *  changeNote from `generationType` itself. */
export type ContentAssetModuleOutput = Readonly<{
  assetKind: ContentAssetKind
  title: string
  changeNote: string
  objectKey: string
  mimeType: string
  byteSize: bigint
  sha256: string
  sourceArtifactId: string
}>

/** Thrown by a module's own generation/selection step; JobRunner maps this straight onto the
 *  existing JobExecutionError codes it already used for these failures (see job-runner.ts), so
 *  behavior is unchanged — only which file owns the classification. */
export class ContentAssetModuleOutputError extends Error {
  constructor(public readonly code: 'CONTENT_ASSET_OUTPUT_INCOMPLETE' | 'CONTENT_ASSET_OUTPUT_INVALID') {
    super(code)
    this.name = 'ContentAssetModuleOutputError'
  }
}

// ---------------------------------------------------------------------------------------------
// PRODUCT_MANUAL / POSTER (pipeline-backed modules)
// ---------------------------------------------------------------------------------------------

/**
 * PRODUCT_MANUAL and POSTER share one multi-provider pipeline run (vision -> image generation ->
 * regional copy -> PDF render -> poster compose): the pipeline itself is generation-type-blind and
 * always produces both a PDF and a poster PNG per locale in a single pass (see orchestration/
 * pipeline.ts). JobRunner therefore runs that pipeline exactly once per job — unchanged by this
 * module boundary — and afterwards asks the *one* module matching the frozen request's
 * generationType to pick its own artifact out of the shared result. This keeps "one generate call"
 * true without wastefully (or dishonestly) running the pipeline twice.
 */
export type PdfArtifactRow = Readonly<{
  id: string
  filename: string
  mimeType: string
  byteSize: bigint
  sha256: string
  objectKey: string
  contentFingerprint: string
}>

export type ContentAssetPipelineSelectionInput = Readonly<{
  locale: string
  pdfArtifacts: readonly Readonly<{ locale: string; artifactId: string; contentFingerprint: string }>[]
  posterArtifacts: readonly Readonly<{
    locale: string
    objectKey: string
    mimeType: string
    byteSize: string | number
    sha256: string
  }>[]
  generatedImageArtifactId: string
  findPdfArtifact(artifactId: string): Promise<PdfArtifactRow | null>
}>

export interface ContentAssetPipelineModule extends ContentAssetModuleDescriptor {
  readonly contentType: 'PRODUCT_MANUAL' | 'POSTER'
  readonly jobType: 'content.asset.workflow.v1'
  readonly isFixedFixture: false
  select(input: ContentAssetPipelineSelectionInput): Promise<ContentAssetModuleOutput>
}

// ---------------------------------------------------------------------------------------------
// FACTORY_TOUR / DIGITAL_HUMAN (live modular video generation)
// ---------------------------------------------------------------------------------------------

export type FixedGenerationFixtureMaterial = Readonly<{
  bytes: Uint8Array
  mimeType: string
  filename: string
  truthLabel: 'OFFLINE_FIXTURE' | 'MOCK'
}>

export type FactoryTourLiveGenerationMaterial = Readonly<{
  bytes: Uint8Array
  mimeType: string
  filename: string
  truthLabel: 'PROVIDER_GENERATED'
  provenance: Readonly<{
    providerId: 'aivo-public-api'
    operation: 'storyboard'
    operationId: string
    modelId: string
    profileVersion: 'factory-tour-aivo-storyboard/1'
    requestFingerprint: string
    requestKeyHash: string
    generationParameters: Readonly<{ aspectRatio: '16:9' | '9:16'; duration: 4 | 6 | 8 }>
  }>
  media: Readonly<{
    durationMs: number
    width: number
    height: number
    codec: string
  }>
}>

export type DigitalHumanLiveGenerationMaterial = Readonly<{
  bytes: Uint8Array
  mimeType: 'video/mp4'
  filename: string
  truthLabel: 'PROVIDER_GENERATED'
  videoId: string
  provenance: DigitalHumanLiveProvenance
}>

export type ContentAssetFixedGenerationMaterial =
  | FixedGenerationFixtureMaterial
  | FactoryTourLiveGenerationMaterial
  | DigitalHumanLiveGenerationMaterial

export type FixedGenerationSourceFile = Readonly<{
  id: string
  objectKey: string
  mimeType: string
  sha256: string
}>

export type FixedGenerationProviderOperationCheckpoint = Readonly<{
  operationId: string
  requestFingerprint: string
  requestKeyHash: string
  profileVersion: string
}>

export type FactoryTourFixedGenerationInput = Readonly<{
  tenantId: string
  productId: string
  jobId: string
  generationRecordId: string
  sourceSigningDate: Date
  sourceFiles: readonly FixedGenerationSourceFile[]
  operationCheckpoint: FixedGenerationProviderOperationCheckpoint | null
  persistProviderOperation(
    checkpoint: FixedGenerationProviderOperationCheckpoint,
  ): Promise<FixedGenerationProviderOperationCheckpoint>
  signal: AbortSignal
}>

export type DigitalHumanFixedGenerationInput = Readonly<{
  tenantId: string
  productId: string
  requestId: string
  signal: AbortSignal
  executionBinding: DigitalHumanExecutionBinding
  attemptNumber: number
  knowledgeVersionIds: readonly string[]
  evidenceIds: readonly string[]
  resume?: DigitalHumanRecoveryState
}>

export type ContentAssetFixedGenerationInput =
  | FactoryTourFixedGenerationInput
  | DigitalHumanFixedGenerationInput

export interface ContentAssetFixedModule<
  Input extends ContentAssetFixedGenerationInput = ContentAssetFixedGenerationInput,
  Output extends ContentAssetFixedGenerationMaterial = ContentAssetFixedGenerationMaterial,
> extends ContentAssetModuleDescriptor {
  readonly contentType: 'FACTORY_TOUR' | 'DIGITAL_HUMAN'
  readonly jobType: 'content.asset.fixed-generation.v1'
  /** Object-storage artifact-key namespace this module's bytes are written under. */
  readonly artifactKey: string
  /**
   * Produces provider-grounded video material. Each module receives only its own frozen input shape.
   *
   * The awaitable shape is what the boundary has to be: a real implementation of either module is a
   * long remote render (submit a job, poll for minutes, download the result). `signal` is how the
   * caller cancels that poll — it is aborted when the job times out (see JobRunner.timeoutMsFor,
   * which gives this job type the content-asset budget rather than the 30s default) or the worker
   * shuts down; an implementation that polls must honor it rather than leaking a request past its
   * own job's death.
   */
  generate(
    input: Input,
  ): Output | Promise<Output>
}

export type ContentAssetModule = ContentAssetPipelineModule | ContentAssetFixedModule
