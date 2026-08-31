import type {
  ContentAssetImageSource,
  ContentAssetRegionalCopy,
  ContentAssetRegionalCopyInput,
  ContentAssetRegionalCopyLocale,
  ContentAssetStageOneReview,
  ContentAssetWorkflowArtifact,
  ContentAssetWorkflowCheckpointStep,
  ContentAssetWorkflowJobResult,
  ContentAssetWorkflowManifest,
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
  schemaVersion: 'content-asset-workflow-runtime-input/1'
  tenantId: string
  jobId: string
  workflowRunId: string
  jobGeneration: number
  attemptNumber: number
  workflowVersion: string
  inputFingerprint: string
  uploads: readonly ContentAssetUploadCandidate[]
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
  sourceProfileFingerprint: string
  prompt: string
  promptProfileVersion: string
  references: readonly Readonly<{
    artifactId: string
    mimeType: ContentAssetImageSource['mimeType']
    sha256: string
    bytes: Uint8Array
  }>[]
}>

export type PersistedGeneratedImage = Readonly<{
  bytes: Uint8Array
  mimeType: 'image/png'
}>

export interface ContentAssetImageGenerationPort
  extends ContentAssetPaidProviderPort<ContentAssetImageGenerationRequest, PersistedGeneratedImage> {
  readonly identity: ContentAssetProviderIdentity
}

/**
 * Verdict of checking that a generated product image actually depicts the identified product.
 * CONSISTENT: image matches the profile identity. INCONSISTENT: it clearly shows a different
 * product (must block the stage). INCONCLUSIVE: the verifier was unavailable or unsure (fail-open,
 * do not block the whole production line on a transient vision outage).
 */
export type ContentAssetImageConsistencyVerdict = Readonly<{
  decision: 'CONSISTENT' | 'INCONSISTENT' | 'INCONCLUSIVE'
  observed: string
}>

export interface ContentAssetImageConsistencyPort {
  verify(input: Readonly<{
    imageBytes: Uint8Array
    mimeType: string
    productName: string
    category: string
    signal: AbortSignal
  }>): Promise<ContentAssetImageConsistencyVerdict>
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

export type ContentAssetPipelineDependencies = Readonly<{
  admission: ContentAssetUploadAdmissionPort
  vision: ContentAssetVisionProviderPort
  imageGeneration: ContentAssetImageGenerationPort
  imageConsistency: ContentAssetImageConsistencyPort
  regionalCopy: ContentAssetRegionalCopyPort
  persistence: ContentAssetWorkflowPersistencePort
  objects: ContentAssetObjectStorePort
  pdfRenderer: ContentAssetPdfRendererPort
}>

export type ContentAssetPipelineSucceeded = Readonly<{
  status: 'SUCCEEDED'
  manifest: ContentAssetWorkflowManifest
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
