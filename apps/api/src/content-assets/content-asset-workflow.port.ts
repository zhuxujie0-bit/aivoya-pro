import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import {
  isContentAssetWorkflowTerminalStatus,
  type ContentAssetWorkflowArtifactKind,
  type ContentAssetWorkflowCheckpointStatus,
  type ContentAssetWorkflowCheckpointStep,
  type ContentAssetWorkflowJobStatus,
  type ContentAssetGenerationRequest,
} from '@aivoya/contracts'

export const CONTENT_ASSET_WORKFLOW_PORT = Symbol('CONTENT_ASSET_WORKFLOW_PORT')

export type ContentAssetLocale = 'zh-CN' | 'en-US'
export type ContentAssetArtifactKind = Extract<ContentAssetWorkflowArtifactKind, 'GENERATED_IMAGE' | 'HTML' | 'PDF'>

export interface ContentAssetWorkflowContext {
  readonly actorId: string
  readonly tenantId: string
  readonly requestId: string
}

export interface ContentAssetArtifactView {
  readonly artifactId: string
  readonly kind: ContentAssetArtifactKind
  readonly locale: ContentAssetLocale | null
  readonly filename: string
  readonly mimeType: string
  readonly byteSize: string
  readonly contentPath: string
}

export interface ContentAssetJobView {
  readonly jobId: string
  readonly status: ContentAssetWorkflowJobStatus
  readonly progress: number
  readonly statusMessage: string
  readonly errorCode: string | null
  readonly contentAssetId: string | null
  readonly checkpoints: readonly Readonly<{
    step: ContentAssetWorkflowCheckpointStep
    status: ContentAssetWorkflowCheckpointStatus
  }>[]
  readonly artifacts: readonly ContentAssetArtifactView[]
  readonly posterArtifacts: readonly ContentAssetPosterArtifactView[]
  readonly createdAt: string
  readonly updatedAt: string
}

export interface ContentAssetArtifactFile {
  readonly artifactId: string
  readonly kind: ContentAssetWorkflowArtifactKind
  readonly filename: string
  readonly mimeType: string
  readonly bytes: Uint8Array
}

export interface ContentAssetPosterArtifactView {
  readonly locale: ContentAssetLocale
  readonly filename: string
  readonly byteSize: string
}

export interface ContentAssetPosterFile extends ContentAssetPosterArtifactView {
  readonly mimeType: 'image/png'
  readonly stream: Readable
}

export interface ContentAssetWorkflowBackendJob {
  readonly jobId: string
  readonly status: ContentAssetWorkflowJobStatus
  readonly progress: number
  readonly errorCode: string | null
  readonly contentAssetId: string | null
  readonly checkpoints: readonly Readonly<{
    step: ContentAssetWorkflowCheckpointStep
    status: ContentAssetWorkflowCheckpointStatus
  }>[]
  readonly artifacts: readonly ContentAssetWorkflowBackendArtifact[]
  readonly posterArtifacts: readonly ContentAssetPosterArtifactView[]
  readonly createdAt: string
  readonly updatedAt: string
}

export interface ContentAssetWorkflowBackendArtifact {
  readonly artifactId: string
  readonly kind: ContentAssetWorkflowArtifactKind
  readonly locale: ContentAssetLocale | null
  readonly filename: string
  readonly mimeType: string
  readonly byteSize: string
}

export interface ContentAssetWorkflowPort {
  createJob(
    context: ContentAssetWorkflowContext,
    input: ContentAssetGenerationRequest,
    options: Readonly<{ idempotencyKey: string; signal: AbortSignal }>,
  ): Promise<Readonly<{ body: ContentAssetWorkflowBackendJob; replayed: boolean }>>
  getJob(
    context: ContentAssetWorkflowContext,
    jobId: string,
    signal: AbortSignal,
  ): Promise<ContentAssetWorkflowBackendJob>
  cancelJob(
    context: ContentAssetWorkflowContext,
    jobId: string,
    signal: AbortSignal,
  ): Promise<ContentAssetWorkflowBackendJob>
  getArtifact(
    context: ContentAssetWorkflowContext,
    artifactId: string,
    signal: AbortSignal,
  ): Promise<ContentAssetArtifactFile>
  getPoster(
    context: ContentAssetWorkflowContext,
    jobId: string,
    locale: ContentAssetLocale,
    signal: AbortSignal,
  ): Promise<ContentAssetPosterFile>
}

export class ContentAssetWorkflowError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code)
    this.name = 'ContentAssetWorkflowError'
  }
}

export class UnavailableContentAssetWorkflow implements ContentAssetWorkflowPort {
  async createJob(): Promise<never> {
    throw new ContentAssetWorkflowError('CONTENT_ASSET_WORKFLOW_UNAVAILABLE', 503)
  }

  async getJob(): Promise<never> {
    throw new ContentAssetWorkflowError('CONTENT_ASSET_WORKFLOW_UNAVAILABLE', 503)
  }

  async cancelJob(): Promise<never> {
    throw new ContentAssetWorkflowError('CONTENT_ASSET_WORKFLOW_UNAVAILABLE', 503)
  }

  async getArtifact(): Promise<never> {
    throw new ContentAssetWorkflowError('CONTENT_ASSET_WORKFLOW_UNAVAILABLE', 503)
  }

  async getPoster(): Promise<never> {
    throw new ContentAssetWorkflowError('CONTENT_ASSET_WORKFLOW_UNAVAILABLE', 503)
  }
}

interface InMemoryArtifact extends ContentAssetWorkflowBackendArtifact {
  readonly bytes: Uint8Array
}

interface InMemoryJob {
  readonly tenantId: string
  readonly request: ContentAssetGenerationRequest
  view: ContentAssetWorkflowBackendJob
  artifacts: readonly InMemoryArtifact[]
  posters: readonly InMemoryPosterArtifact[]
}

interface InMemoryPosterArtifact extends ContentAssetPosterArtifactView {
  readonly bytes: Uint8Array
}

/** Test/development adapter only. Production orchestration must replace this injected port. */
export class InMemoryContentAssetWorkflow implements ContentAssetWorkflowPort {
  private readonly jobs = new Map<string, InMemoryJob>()
  private readonly operationJobs = new Map<string, Readonly<{ fingerprint: string; jobId: string }>>()
  readonly onCreate: ((context: ContentAssetWorkflowContext) => void) | undefined

  constructor(options: Readonly<{
    onCreate?: (context: ContentAssetWorkflowContext) => void
  }> = {}) {
    this.onCreate = options.onCreate
  }

  get createdJobCount(): number {
    return this.jobs.size
  }

  async createJob(
    context: ContentAssetWorkflowContext,
    input: ContentAssetGenerationRequest,
    options: Readonly<{ idempotencyKey: string; signal: AbortSignal }>,
  ): Promise<Readonly<{ body: ContentAssetWorkflowBackendJob; replayed: boolean }>> {
    abortIfNeeded(options.signal)
    const operationKey = `${context.tenantId}:${options.idempotencyKey}`
    const fingerprint = JSON.stringify(input)
    const prior = this.operationJobs.get(operationKey)
    if (prior) {
      if (prior.fingerprint !== fingerprint) {
        throw new ContentAssetWorkflowError('IDEMPOTENCY_KEY_REUSED', 409)
      }
      return { body: this.jobs.get(prior.jobId)!.view, replayed: true }
    }

    const timestamp = new Date().toISOString()
    const jobId = randomUUID()
    const view: ContentAssetWorkflowBackendJob = {
      jobId,
      status: 'ACCEPTED',
      progress: 0,
      errorCode: null,
      contentAssetId: null,
      checkpoints: [],
      artifacts: [],
      posterArtifacts: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    this.jobs.set(jobId, {
      tenantId: context.tenantId,
      request: {
        ...input,
        ...(input.sourceFileIds ? { sourceFileIds: [...input.sourceFileIds] } : {}),
        ...(input.parameters ? { parameters: { ...input.parameters } } : {}),
      },
      view,
      artifacts: [],
      posters: [],
    })
    this.operationJobs.set(operationKey, { fingerprint, jobId })
    this.onCreate?.(context)
    return { body: view, replayed: false }
  }

  async getJob(
    context: ContentAssetWorkflowContext,
    jobId: string,
    signal: AbortSignal,
  ): Promise<ContentAssetWorkflowBackendJob> {
    abortIfNeeded(signal)
    return this.ownedJob(context.tenantId, jobId).view
  }

  async cancelJob(
    context: ContentAssetWorkflowContext,
    jobId: string,
    signal: AbortSignal,
  ): Promise<ContentAssetWorkflowBackendJob> {
    abortIfNeeded(signal)
    const job = this.ownedJob(context.tenantId, jobId)
    // Idempotent: a job already in a terminal status (SUCCEEDED/DEAD/CANCELLED/BLOCKED) is left
    // untouched and its current view is returned unchanged, mirroring the production adapter.
    if (!isContentAssetWorkflowTerminalStatus(job.view.status)) {
      job.view = {
        ...job.view,
        status: 'CANCELLED',
        errorCode: 'CANCELLED_BY_USER',
        updatedAt: new Date().toISOString(),
      }
    }
    return job.view
  }

  async getArtifact(
    context: ContentAssetWorkflowContext,
    artifactId: string,
    signal: AbortSignal,
  ): Promise<ContentAssetArtifactFile> {
    abortIfNeeded(signal)
    for (const job of this.jobs.values()) {
      if (job.tenantId !== context.tenantId) continue
      const artifact = job.artifacts.find((candidate) => candidate.artifactId === artifactId)
      if (artifact) {
        return {
          artifactId: artifact.artifactId,
          kind: artifact.kind,
          filename: artifact.filename,
          mimeType: artifact.mimeType,
          bytes: artifact.bytes,
        }
      }
    }
    throw new ContentAssetWorkflowError('CONTENT_ASSET_ARTIFACT_NOT_FOUND', 404)
  }

  async getPoster(
    context: ContentAssetWorkflowContext,
    jobId: string,
    locale: ContentAssetLocale,
    signal: AbortSignal,
  ): Promise<ContentAssetPosterFile> {
    abortIfNeeded(signal)
    const poster = this.ownedJob(context.tenantId, jobId).posters
      .find((candidate) => candidate.locale === locale)
    if (!poster) throw new ContentAssetWorkflowError('CONTENT_ASSET_POSTER_NOT_FOUND', 404)
    return {
      locale: poster.locale,
      filename: poster.filename,
      byteSize: poster.byteSize,
      mimeType: 'image/png',
      stream: Readable.from([Buffer.from(poster.bytes)]),
    }
  }

  complete(jobId: string, input: Readonly<{
    artifacts: readonly InMemoryArtifact[]
    posterArtifacts?: readonly InMemoryPosterArtifact[]
  }>): void {
    const job = this.jobs.get(jobId)
    if (!job) throw new ContentAssetWorkflowError('CONTENT_ASSET_JOB_NOT_FOUND', 404)
    const pdfLocales = new Set(input.artifacts.filter(({ kind }) => kind === 'PDF').map(({ locale }) => locale))
    if (!pdfLocales.has('zh-CN') || !pdfLocales.has('en-US')) {
      throw new ContentAssetWorkflowError('CONTENT_ASSET_OUTPUT_INCOMPLETE', 409)
    }
    const updatedAt = new Date().toISOString()
    job.artifacts = [...input.artifacts]
    job.posters = [...(input.posterArtifacts ?? [])]
    job.view = {
      ...job.view,
      status: 'SUCCEEDED',
      progress: 100,
      errorCode: null,
      artifacts: input.artifacts.map((artifact) => ({
        artifactId: artifact.artifactId,
        kind: artifact.kind,
        locale: artifact.locale,
        filename: artifact.filename,
        mimeType: artifact.mimeType,
        byteSize: artifact.byteSize,
      })),
      posterArtifacts: (input.posterArtifacts ?? []).map(({ locale, filename, byteSize }) => ({
        locale,
        filename,
        byteSize,
      })),
      updatedAt,
    }
  }

  fail(jobId: string, failure: Readonly<{ code: string; message: string }>): void {
    const job = this.jobs.get(jobId)
    if (!job) throw new ContentAssetWorkflowError('CONTENT_ASSET_JOB_NOT_FOUND', 404)
    job.artifacts = []
    job.view = {
      ...job.view,
      status: 'DEAD',
      progress: job.view.progress,
      errorCode: failure.code,
      artifacts: [],
      posterArtifacts: [],
      updatedAt: new Date().toISOString(),
    }
  }

  private ownedJob(tenantId: string, jobId: string): InMemoryJob {
    const job = this.jobs.get(jobId)
    if (!job || job.tenantId !== tenantId) {
      throw new ContentAssetWorkflowError('CONTENT_ASSET_JOB_NOT_FOUND', 404)
    }
    return job
  }
}

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Request aborted')
}
