import type {
  ContentAssetImageSource,
  ContentAssetRegionalCopy,
  ContentAssetRegionalCopyInput,
  ContentAssetRegionalCopyLocale,
  ContentAssetStageOneReview,
  ContentAssetTextGroundedReview,
  ContentAssetWorkflowInputMode,
  ContentAssetWorkflowArtifact,
  ContentAssetWorkflowCheckpointStep,
  ContentAssetWorkflowJobResult,
  ContentAssetWorkflowManifest,
  ContentAssetWorkflowPosterResult,
  UploadView,
} from '@aivoya/contracts'
import type {
  AppendContentAssetWorkflowArtifactInput,
  ContentAssetWorkflowExecution,
  ContentAssetWorkflowProviderIdentity,
  ContentAssetWorkflowStore,
  StartContentAssetWorkflowCheckpointInput,
  StartContentAssetWorkflowCheckpointResult,
} from '@aivoya/database'

import type {
  ContentAssetPaidProviderPort,
  ContentAssetPaidStagePersistencePort,
} from './paid-provider-stage.js'

type StoreInput<Method extends keyof ContentAssetWorkflowStore> =
  ContentAssetWorkflowStore[Method] extends (...args: infer Args) => unknown ? Args[1] : never

export type ContentAssetUploadCandidate = Readonly<{
  upload: UploadView
  width: number
  height: number
  privacyFlags: ContentAssetImageSource['privacyFlags']
  inputArtifact: ContentAssetWorkflowArtifact
}>

export type ContentAssetPipelineInput = Readonly<{
  schemaVersion: 'content-asset-workflow-runtime-input/2'
  inputMode: ContentAssetWorkflowInputMode
  tenantId: string
  jobId: string
  workflowRunId: string
  jobGeneration: number
  attemptNumber: number
  workflowVersion: string
  inputFingerprint: string
  uploads: readonly ContentAssetUploadCandidate[]
  textGrounding?: ContentAssetTextGroundedReview
  imageGeneration: Readonly<{
    prompt: string
    promptProfileVersion: string
    providerProfileVersion: string
  }>
  regionalCopy: Readonly<{
    promptProfileVersion: string
    modelProfileVersion: string
    companyVoiceVersion?: string
    regionProfileVersions: Readonly<Record<ContentAssetRegionalCopyLocale, string>>
  }>
}>

export type AdmittedContentAssetUpload = Readonly<{
  source: ContentAssetImageSource
  artifact: ContentAssetWorkflowArtifact
}>

export type ContentAssetAdmissionResult = Readonly<{
  accepted: readonly AdmittedContentAssetUpload[]
  rejected: readonly Readonly<{ sourceId: string; code: string }>[]
}>

export interface ContentAssetUploadAdmissionPort {
  admit(candidates: readonly ContentAssetUploadCandidate[]): Promise<ContentAssetAdmissionResult>
}

export type ContentAssetProviderIdentity = Omit<
  ContentAssetWorkflowProviderIdentity,
  'providerRequestKeyHash'
>

export type ContentAssetVisionRequest = Readonly<{
  sources: readonly ContentAssetImageSource[]
  imageBytes: readonly Readonly<{
    artifactId: string
    mimeType: ContentAssetImageSource['mimeType']
    sha256: string
    bytes: Uint8Array
  }>[]
}>

export interface ContentAssetVisionProviderPort
  extends ContentAssetPaidProviderPort<ContentAssetVisionRequest, ContentAssetStageOneReview> {
  readonly identity: ContentAssetProviderIdentity
}

export type ContentAssetImageGenerationRequest = Readonly<{
  inputMode: ContentAssetWorkflowInputMode
  sourceProfileFingerprint: string
  prompt: string
  promptProfileVersion: string
  references: readonly Readonly<{
    artifactId: string
    mimeType: ContentAssetImageSource['mimeType']
    sha256: string
    bytes: Uint8Array
  }>[]
  /**
   * Additional viewing angles to generate beyond the hero image, each anchored to the same
   * reference images. A failed angle is skipped (the hero image alone still succeeds the stage);
   * the angles are part of the request fingerprint, so changing them re-generates.
   */
  angles?: readonly Readonly<{ key: string, prompt: string }>[]
}>

export type PersistedGeneratedImage = Readonly<{
  bytes: Uint8Array
  mimeType: 'image/png'
  extraImages?: readonly Readonly<{ angleKey: string, bytes: Uint8Array, mimeType: 'image/png' }>[]
}>

export interface ContentAssetImageGenerationPort
  extends ContentAssetPaidProviderPort<ContentAssetImageGenerationRequest, PersistedGeneratedImage> {
  readonly identity: ContentAssetProviderIdentity
}

export interface ContentAssetRegionalCopyPort
  extends ContentAssetPaidProviderPort<ContentAssetRegionalCopyInput, ContentAssetRegionalCopy> {
  readonly identity: ContentAssetProviderIdentity
}

export interface ContentAssetWorkflowPersistencePort extends ContentAssetPaidStagePersistencePort {
  getArtifacts(input: ContentAssetWorkflowExecution): Promise<readonly ContentAssetWorkflowArtifact[]>
  appendArtifact(input: AppendContentAssetWorkflowArtifactInput): Promise<ContentAssetWorkflowArtifact>
  buildSuccessResult(input: StoreInput<'buildSuccessResult'>): Promise<ContentAssetWorkflowJobResult>
}

export interface ContentAssetObjectStorePort {
  put(input: Readonly<{
    execution: ContentAssetWorkflowExecution
    artifactKey: string
    content: Uint8Array
    mimeType: string
  }>): Promise<Readonly<{
    storageProvider: string
    objectKey: string
    sha256: string
    byteSize: bigint
  }>>
  get(input: Readonly<{
    artifact: ContentAssetWorkflowArtifact
    signal: AbortSignal
  }>): Promise<Uint8Array>
}

export interface ContentAssetPdfRendererPort {
  render(input: Readonly<{
    locale: ContentAssetRegionalCopyLocale
    html: string
    signal: AbortSignal
  }>): Promise<Uint8Array>
}

/**
 * Composes the single-page poster: the already-generated product photo plus a text panel (product
 * name / one-line pitch / a few key specs) drawn from the same regional copy the brochure pages
 * already use — no extra model call. Returns raw PNG bytes; the pipeline is responsible for writing
 * them to object storage. A separate port (like ContentAssetPdfRendererPort) rather than inline
 * pipeline code so unit tests can fake it instead of depending on the real Python/Pillow subprocess
 * (see runtime/poster-compositor.ts) — the production implementation shells out because this
 * machine's ffmpeg has no working drawtext and Node has no built-in CJK-safe text rasterizer.
 */
export interface ContentAssetPosterComposerPort {
  compose(input: Readonly<{
    locale: ContentAssetRegionalCopyLocale
    productImage: Readonly<{ bytes: Uint8Array; mimeType: 'image/png' }>
    copy: ContentAssetRegionalCopy
    signal: AbortSignal
  }>): Promise<Uint8Array>
}

export type ContentAssetPipelineDependencies = Readonly<{
  admission: ContentAssetUploadAdmissionPort
  vision: ContentAssetVisionProviderPort
  imageGeneration: ContentAssetImageGenerationPort
  regionalCopy: ContentAssetRegionalCopyPort
  persistence: ContentAssetWorkflowPersistencePort
  objects: ContentAssetObjectStorePort
  pdfRenderer: ContentAssetPdfRendererPort
  posterComposer: ContentAssetPosterComposerPort
}>

export type ContentAssetPipelineSucceeded = Readonly<{
  status: 'SUCCEEDED'
  manifest: ContentAssetWorkflowManifest
  // Always produced (one per locale), regardless of whether this run's job type was POSTER or
  // PRODUCT_MANUAL — the pipeline stays generation-type-blind (see pipeline.ts's header comment on
  // why); only materialization (JobRunner) decides which output a given request actually surfaces.
  posterArtifacts: readonly ContentAssetWorkflowPosterResult[]
}>

export type ContentAssetPipelineFailed = Readonly<{
  status: 'FAILED' | 'REVIEW_REQUIRED'
  failedStage: ContentAssetWorkflowCheckpointStep
  errorCode: string
  retryable: boolean
}>

export type ContentAssetPipelineResult = ContentAssetPipelineSucceeded | ContentAssetPipelineFailed

export type {
  AppendContentAssetWorkflowArtifactInput,
  ContentAssetWorkflowExecution,
  ContentAssetWorkflowProviderIdentity,
  StartContentAssetWorkflowCheckpointInput,
  StartContentAssetWorkflowCheckpointResult,
}
