import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'

import { contentAssetGenerationRequestSchema } from '@aivoya/contracts'

import type { AuthContext } from '../auth/auth-context.js'
import {
  CONTENT_ASSET_WORKFLOW_PORT,
  ContentAssetWorkflowError,
  type ContentAssetArtifactKind,
  type ContentAssetLocale,
  type ContentAssetJobView,
  type ContentAssetWorkflowBackendArtifact,
  type ContentAssetWorkflowBackendJob,
  type ContentAssetWorkflowPort,
} from './content-asset-workflow.port.js'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

@Injectable()
export class ContentAssetsService {
  constructor(
    @Inject(CONTENT_ASSET_WORKFLOW_PORT) private readonly workflow: ContentAssetWorkflowPort,
  ) {}

  async createJob(
    auth: AuthContext,
    requestId: string,
    idempotencyKey: string | undefined,
    body: unknown,
    signal: AbortSignal,
  ) {
    const normalizedKey = idempotencyKey?.trim()
    if (!normalizedKey || normalizedKey.length > 255) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED' })
    }
    const parsed = contentAssetGenerationRequestSchema.safeParse(body)
    if (!parsed.success) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    try {
      const result = await this.workflow.createJob(this.context(auth, requestId), parsed.data, {
        idempotencyKey: normalizedKey,
        signal,
      })
      return { ...result, body: publicJobView(result.body) }
    } catch (error) {
      rethrowWorkflowError(error)
    }
  }

  async getJob(auth: AuthContext, requestId: string, jobId: string, signal: AbortSignal) {
    if (!uuidPattern.test(jobId)) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    try {
      return publicJobView(await this.workflow.getJob(this.context(auth, requestId), jobId, signal))
    } catch (error) {
      rethrowWorkflowError(error)
    }
  }

  async cancelJob(auth: AuthContext, requestId: string, jobId: string, signal: AbortSignal) {
    if (!uuidPattern.test(jobId)) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    try {
      return publicJobView(await this.workflow.cancelJob(this.context(auth, requestId), jobId, signal))
    } catch (error) {
      rethrowWorkflowError(error)
    }
  }

  async getArtifact(auth: AuthContext, requestId: string, artifactId: string, signal: AbortSignal) {
    if (!uuidPattern.test(artifactId)) throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    try {
      const file = await this.workflow.getArtifact(this.context(auth, requestId), artifactId, signal)
      if (!visibleArtifactKinds.has(file.kind as ContentAssetArtifactKind)) {
        throw new NotFoundException({ code: 'CONTENT_ASSET_ARTIFACT_NOT_FOUND' })
      }
      return file
    } catch (error) {
      rethrowWorkflowError(error)
    }
  }

  async getPoster(
    auth: AuthContext,
    requestId: string,
    jobId: string,
    locale: string,
    signal: AbortSignal,
  ) {
    if (!uuidPattern.test(jobId) || !posterLocales.has(locale as ContentAssetLocale)) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED' })
    }
    try {
      return await this.workflow.getPoster(
        this.context(auth, requestId),
        jobId,
        locale as ContentAssetLocale,
        signal,
      )
    } catch (error) {
      rethrowWorkflowError(error)
    }
  }

  private context(auth: AuthContext, requestId: string) {
    return { actorId: auth.actorId, tenantId: auth.tenantId, requestId }
  }
}

const visibleArtifactKinds = new Set<ContentAssetArtifactKind>(['GENERATED_IMAGE', 'HTML', 'PDF'])
const posterLocales = new Set<ContentAssetLocale>(['zh-CN', 'en-US'])

function publicJobView(job: ContentAssetWorkflowBackendJob): ContentAssetJobView {
  return {
    jobId: job.jobId,
    status: job.status,
    progress: job.progress,
    statusMessage: statusMessage(job),
    errorCode: job.errorCode,
    contentAssetId: job.contentAssetId,
    checkpoints: job.checkpoints.map(({ step, status }) => ({ step, status })),
    artifacts: job.artifacts
      .filter(isVisibleArtifact)
      .map((artifact) => ({
        artifactId: artifact.artifactId,
        kind: artifact.kind,
        locale: artifact.locale,
        filename: artifact.filename,
        mimeType: artifact.mimeType,
        byteSize: artifact.byteSize,
        contentPath: `/api/v1/content-assets/artifacts/${artifact.artifactId}/content`,
      })),
    posterArtifacts: job.posterArtifacts.map(({ locale, filename, byteSize }) => ({
      locale,
      filename,
      byteSize,
    })),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  }
}

function isVisibleArtifact(
  artifact: ContentAssetWorkflowBackendArtifact,
): artifact is ContentAssetWorkflowBackendArtifact & { kind: ContentAssetArtifactKind } {
  return visibleArtifactKinds.has(artifact.kind as ContentAssetArtifactKind)
}

function statusMessage(job: ContentAssetWorkflowBackendJob): string {
  if (job.status === 'SUCCEEDED') return '内容资产已生成'
  if (job.status === 'DEAD' || job.status === 'CANCELLED' || job.status === 'BLOCKED') {
    return '内容资产生成失败'
  }
  if (job.status === 'RUNNING') {
    const running = [...job.checkpoints].reverse().find(({ status }) =>
      status === 'RUNNING' || status === 'WAITING_PROVIDER' || status === 'SUBMISSION_UNKNOWN')
    return running ? checkpointMessage(running.step) : '正在生成内容资产'
  }
  return job.status === 'QUEUED' ? '任务排队中' : '任务已接收'
}

function checkpointMessage(step: ContentAssetWorkflowBackendJob['checkpoints'][number]['step']): string {
  if (step === 'EVIDENCE') return '正在分析产品图片'
  if (step === 'IMAGE_GENERATION') return '正在生成产品图'
  if (step.startsWith('REGIONAL_COPY_')) return '正在生成中英文内容'
  if (step.startsWith('BROCHURE_SPEC_') || step.startsWith('HTML_')) return '正在生成中英文网页'
  if (step.startsWith('PDF_')) return '正在输出中英文 PDF'
  return '正在校验内容资产'
}

function rethrowWorkflowError(error: unknown): never {
  if (!(error instanceof ContentAssetWorkflowError)) throw error
  const body = { code: error.code }
  if (error.status === 404) throw new NotFoundException(body)
  if (error.status === 409) throw new ConflictException(body)
  if (error.status === 503) throw new ServiceUnavailableException(body)
  throw new BadRequestException(body)
}
