export type ContentAssetCanonicalJobStatus =
  | 'ACCEPTED'
  | 'QUEUED'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'DEAD'
  | 'CANCELLED'
  | 'BLOCKED'

export type ContentAssetJobPresentation = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'
export type ContentAssetLocale = 'zh-CN' | 'en-US'
export type ContentAssetArtifactKind = 'GENERATED_IMAGE' | 'HTML' | 'PDF'
export type ContentAssetCheckpointStep =
  | 'EVIDENCE'
  | 'IMAGE_GENERATION'
  | 'REGIONAL_COPY_ZH_CN'
  | 'REGIONAL_COPY_EN_US'
  | 'BROCHURE_SPEC_ZH_CN'
  | 'BROCHURE_SPEC_EN_US'
  | 'HTML_ZH_CN'
  | 'HTML_EN_US'
  | 'PDF_ZH_CN'
  | 'PDF_EN_US'
  | 'MANIFEST'
export type ContentAssetCheckpointStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'WAITING_PROVIDER'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'SUBMISSION_UNKNOWN'

export interface ContentAssetArtifact {
  readonly artifactId: string
  readonly kind: ContentAssetArtifactKind
  readonly locale: ContentAssetLocale | null
  readonly filename: string
  readonly mimeType: string
  readonly byteSize: string
  readonly contentPath: string
}

export interface ContentAssetPosterArtifact {
  readonly locale: ContentAssetLocale
  readonly filename: string
  readonly byteSize: string
}

export interface ContentAssetJob {
  readonly jobId: string
  readonly status: ContentAssetCanonicalJobStatus
  readonly progress: number
  readonly statusMessage: string
  readonly errorCode: string | null
  readonly contentAssetId: string | null
  readonly checkpoints: readonly Readonly<{
    step: ContentAssetCheckpointStep
    status: ContentAssetCheckpointStatus
  }>[]
  readonly artifacts: readonly ContentAssetArtifact[]
  readonly posterArtifacts: readonly ContentAssetPosterArtifact[]
  readonly createdAt: string
  readonly updatedAt: string
}

export type ContentAssetGenerationType = 'PRODUCT_MANUAL' | 'POSTER' | 'FACTORY_TOUR' | 'DIGITAL_HUMAN'

const customerFacingLocale: ContentAssetLocale = 'en-US'

/**
 * What POST /content-assets/generations wants: a generation is anchored on a product and its
 * already-PARSED files (see contentAssetGenerationRequestSchema in @aivoya/contracts), not on ad-hoc
 * uploads — uploading + parsing files belongs to the product-library flow, which the caller runs
 * first. sourceFileIds are optional ProductFile ids retained for compatible explicit callers;
 * omitted or empty means the server binds every current eligible file for the product.
 */
export interface ContentAssetGenerationSubmission {
  readonly productId: string
  readonly sourceFileIds?: readonly string[]
  readonly generationType: ContentAssetGenerationType
}

export interface ContentAssetWorkflowPort {
  start(
    submission: ContentAssetGenerationSubmission,
    idempotencyKey: string,
    options?: Readonly<{ signal?: AbortSignal }>,
  ): Promise<ContentAssetJob>
  resumePending(productId: string, signal?: AbortSignal): Promise<ContentAssetJob | null>
  hasPendingIntent(productId: string): boolean
  /** Generation type recorded with the pending submission, for restoring dialog state. */
  pendingGenerationType(productId: string): ContentAssetGenerationType | null
  clearPendingIntent(productId: string): void
  getJob(jobId: string, signal?: AbortSignal): Promise<ContentAssetJob>
  cancelJob(jobId: string, signal?: AbortSignal): Promise<ContentAssetJob>
  artifactContentUrl(artifactId: string): string
  /**
   * 生成海报的地址。传 previewWidth 拿到该宽度的 WebP 预览（弹窗里展示用，体积小一个数量级）；
   * 不传则是原图——「下载 PNG」必须用原图。
   */
  posterContentUrl(jobId: string, locale: ContentAssetLocale, previewWidth?: 960): string
}

export class ContentAssetClientError extends Error {
  readonly code: string
  readonly status: number | undefined

  constructor(
    code: string,
    message = code,
    status?: number,
  ) {
    super(message)
    this.name = 'ContentAssetClientError'
    this.code = code
    this.status = status
  }
}

export function userFacingError(error: unknown): string {
  if (error instanceof ContentAssetClientError) {
    const messages: Record<string, string> = {
      CONTENT_ASSET_API_NOT_CONFIGURED: '内容资产 API 未配置',
      CONTENT_ASSET_PRODUCT_REQUIRED: '请先选择产品',
      CONTENT_ASSET_SOURCE_FILES_INVALID: '请选择 1–2 个资料文件',
      CONTENT_ASSET_GENERATION_TYPE_INVALID: '请选择生成类型',
      CONTENT_ASSET_PRODUCT_NOT_AVAILABLE: '产品不可用，请刷新后重试',
      CONTENT_ASSET_SOURCE_FILE_NOT_AVAILABLE: '所选资料文件不可用或尚未解析完成',
      CONTENT_ASSET_REFERENCE_IMAGE_REQUIRED: '该产品还没有可用的产品图片，请先上传含图片的资料',
      CONTENT_ASSET_GROUNDED_KNOWLEDGE_REQUIRED: '该产品还没有可用的产品知识，请先完成资料解析',
      CONTENT_ASSET_GENERATION_TYPE_NOT_CONNECTED: '该生成类型暂未开通',
      CONTENT_ASSET_WORKFLOW_UNAVAILABLE: '内容资产生成服务暂不可用',
      CONTENT_ASSET_PENDING_SUBMISSION_EXISTS: '上次提交结果尚未确认，请先恢复原请求，避免重复生成',
      CONTENT_ASSET_RENDER_FAILED: '生成过程中发生错误，请重试',
      CONTENT_ASSET_POSTER_NOT_FOUND: '海报文件不存在，请重新生成',
      VALIDATION_FAILED: '提交信息有误，请刷新后重试',
      IDEMPOTENCY_KEY_REQUIRED: '任务标识已失效，请重新发起生成',
      API_RESPONSE_INVALID: '生成服务返回了无效结果，请重试',
      DIGITAL_HUMAN_CONFIG_MISSING: '数字人功能需要额外服务配置，暂未开通',
      DIGITAL_HUMAN_CONFIG_INVALID: '数字人功能需要额外服务配置，暂未开通',
      DIGITAL_HUMAN_AVATAR_NOT_ALLOWED: '数字人功能需要额外形象素材配置，暂未开通',
      DIGITAL_HUMAN_LUNA_NOT_ALLOWED: '数字人功能需要额外模型配置，暂未开通',
      HEYGEN_AUTHENTICATION_FAILED: '数字人功能需要额外视频服务配置，暂未开通',
      AIVO_FACTORY_TOUR_NOT_CONFIGURED: '工厂巡礼功能需要额外视频服务配置，暂未开通',
      AIVO_FACTORY_TOUR_AUTH_INVALID: '工厂巡礼功能需要额外视频服务配置，暂未开通',
      AIVO_FACTORY_TOUR_PUBLIC_STORAGE_NOT_CONFIGURED: '工厂巡礼功能需要额外素材存储配置，暂未开通',
      AIVO_FACTORY_TOUR_INPUT_HOST_NOT_ALLOWED: '工厂巡礼功能需要额外素材地址配置，暂未开通',
      AIVO_FACTORY_TOUR_OUTPUT_HOST_NOT_ALLOWED: '工厂巡礼功能需要额外输出地址配置，暂未开通',
      AIVO_FACTORY_TOUR_SOURCE_IMAGES_REQUIRED: '工厂巡礼需要额外产品图片素材，请先补充后重试',
    }
    return messages[error.code] ?? `生成失败（错误码 ${error.code}）`
  }
  return error instanceof Error ? error.message : '操作失败，请重试'
}

interface BrowserPortOptions {
  readonly apiBaseUrl?: string
  readonly fetchImpl?: typeof fetch
  readonly storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
}

const generationTypes: readonly ContentAssetGenerationType[] = [
  'PRODUCT_MANUAL', 'POSTER', 'FACTORY_TOUR', 'DIGITAL_HUMAN',
]
const legacyPendingSubmissionStorageKey = 'aivoya.content-asset.pending-submission'
const pendingSubmissionStorageKeyPrefix = `${legacyPendingSubmissionStorageKey}:`
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

export function createBrowserContentAssetWorkflowPort(
  options: BrowserPortOptions = {},
): ContentAssetWorkflowPort {
  const fetchImpl = options.fetchImpl ?? fetch
  // An explicit options.apiBaseUrl (including "" / whitespace) is the caller stating the base
  // outright — normalize it but never paper over a blank value, so a caller that means "not
  // configured" gets requireApiBaseUrl's CONTENT_ASSET_API_NOT_CONFIGURED instead of silently
  // falling back. Only when the caller omits the option do we read VITE_API_BASE_URL and, if
  // that's also blank, default to a relative /api/v1 so the SPA reaches the canonical
  // content-assets API via the Vite dev proxy (see createAuthProxyConfig), while leads/campaigns
  // keep an empty base pointing at the web embedded server.
  const apiBaseUrl = options.apiBaseUrl !== undefined
    ? normalizeApiBaseUrl(options.apiBaseUrl)
    : normalizeApiBaseUrl(import.meta.env.VITE_API_BASE_URL) || '/api/v1'
  const storage = options.storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage)

  const requireApiBaseUrl = (): string => {
    if (!apiBaseUrl) throw new ContentAssetClientError('CONTENT_ASSET_API_NOT_CONFIGURED')
    return apiBaseUrl
  }

  return {
    async start(submission, idempotencyKey, requestOptions = {}) {
      validateSubmission(submission)
      const baseUrl = requireApiBaseUrl()
      const operationKey = idempotencyKey.trim()
      if (!operationKey) throw new ContentAssetClientError('IDEMPOTENCY_KEY_REQUIRED')
      const pending = readPendingSubmission(storage, submission.productId)
      if (pending) {
        if (pending.operationKey !== operationKey) {
          throw new ContentAssetClientError('CONTENT_ASSET_PENDING_SUBMISSION_EXISTS')
        }
        return submitPendingJob(baseUrl, fetchImpl, storage, pending, requestOptions.signal)
      }
      const sourceFileIds = submission.sourceFileIds?.length
        ? [...submission.sourceFileIds]
        : undefined
      const next: PendingSubmission = {
        operationKey,
        productId: submission.productId,
        ...(sourceFileIds ? { sourceFileIds } : {}),
        generationType: submission.generationType,
        locale: customerFacingLocale,
      }
      writePendingSubmission(storage, next)
      return submitPendingJob(baseUrl, fetchImpl, storage, next, requestOptions.signal)
    },

    async resumePending(productId, signal) {
      validateProductId(productId)
      const pending = readPendingSubmission(storage, productId)
      if (!pending) return null
      return submitPendingJob(requireApiBaseUrl(), fetchImpl, storage, pending, signal)
    },

    hasPendingIntent(productId) {
      return uuidPattern.test(productId) && readPendingSubmission(storage, productId) !== null
    },

    pendingGenerationType(productId) {
      if (!uuidPattern.test(productId)) return null
      return readPendingSubmission(storage, productId)?.generationType ?? null
    },

    clearPendingIntent(productId) {
      if (!uuidPattern.test(productId)) return
      migrateLegacyPendingSubmission(storage)
      storage?.removeItem(pendingSubmissionStorageKey(productId))
    },

    async getJob(jobId, signal) {
      const baseUrl = requireApiBaseUrl()
      const value = await apiJson(fetchImpl, `${baseUrl}/content-assets/jobs/${encodeURIComponent(jobId)}`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
        signal,
      })
      return parseContentAssetJob(value)
    },

    async cancelJob(jobId, signal) {
      const baseUrl = requireApiBaseUrl()
      const value = await apiJson(fetchImpl, `${baseUrl}/content-assets/jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
        credentials: 'include',
        headers: { Accept: 'application/json' },
        signal,
      })
      return parseContentAssetJob(value)
    },

    artifactContentUrl(artifactId) {
      const baseUrl = requireApiBaseUrl()
      return `${baseUrl}/content-assets/artifacts/${encodeURIComponent(artifactId)}/content`
    },

    posterContentUrl(jobId, locale, previewWidth) {
      const baseUrl = requireApiBaseUrl()
      const url = `${baseUrl}/content-assets/jobs/${encodeURIComponent(jobId)}/poster/${encodeURIComponent(locale)}`
      return previewWidth === undefined ? url : `${url}?w=${previewWidth}`
    },
  }
}

interface PendingSubmission {
  readonly operationKey: string
  readonly productId: string
  readonly sourceFileIds?: readonly string[]
  readonly generationType: ContentAssetGenerationType
  readonly locale: ContentAssetLocale
  /** A restored request may already have committed before its response was lost. */
  readonly restored?: true
}

// Only known input checks prove a fresh submission was rejected before commit. A generic HTTP
// status can instead be a proxy/readback failure. Restored requests always retain their original
// key because an earlier attempt may already have committed, even if this replay is rejected.
const definitiveSubmissionRejectionCodes = new Set([
  'VALIDATION_FAILED',
  'CONTENT_ASSET_INPUT_INVALID',
  'CONTENT_ASSET_PRODUCT_NOT_AVAILABLE',
  'CONTENT_ASSET_SOURCE_FILE_NOT_AVAILABLE',
  'CONTENT_ASSET_GROUNDED_KNOWLEDGE_REQUIRED',
  'FACTORY_TOUR_IMAGES_REQUIRED',
  'DIGITAL_HUMAN_CONFIG_MISSING',
  'CONTENT_ASSET_GENERATION_TYPE_NOT_CONNECTED',
  'FACTORY_TOUR_PROVIDER_NOT_CONFIGURED',
  'DIGITAL_HUMAN_LLM_NOT_CONFIGURED',
  'DIGITAL_HUMAN_LLM_PROFILE_NOT_CONFIGURED',
  'DIGITAL_HUMAN_HEYGEN_NOT_CONFIGURED',
  'DIGITAL_HUMAN_VOICE_NOT_CONFIGURED',
  'DIGITAL_HUMAN_AVATAR_NOT_CONFIGURED',
  'DIGITAL_HUMAN_CDN_HOST_ALLOWLIST_NOT_CONFIGURED',
  'DIGITAL_HUMAN_CONFIG_INVALID',
  'DIGITAL_HUMAN_AVATAR_NOT_ALLOWED',
  'DIGITAL_HUMAN_LUNA_NOT_ALLOWED',
])

async function submitPendingJob(
  baseUrl: string,
  fetchImpl: typeof fetch,
  storage: BrowserPortOptions['storage'],
  submission: PendingSubmission,
  signal: AbortSignal | undefined,
): Promise<ContentAssetJob> {
  try {
    return await submitJob(baseUrl, fetchImpl, submission, signal)
  } catch (error) {
    if (error instanceof ContentAssetClientError
      && !submission.restored
      && (error.status === 400 || error.status === 422 || error.status === 503)
      && definitiveSubmissionRejectionCodes.has(error.code)) {
      storage?.removeItem(pendingSubmissionStorageKey(submission.productId))
    }
    throw error
  }
}

async function submitJob(
  baseUrl: string,
  fetchImpl: typeof fetch,
  submission: PendingSubmission,
  signal: AbortSignal | undefined,
): Promise<ContentAssetJob> {
  const value = await apiJson(fetchImpl, `${baseUrl}/content-assets/generations`, {
    method: 'POST',
    credentials: 'include',
    headers: jsonHeaders(submission.operationKey),
    body: JSON.stringify({
      productId: submission.productId,
      ...(submission.sourceFileIds ? { sourceFileIds: submission.sourceFileIds } : {}),
      generationType: submission.generationType,
      parameters: { locale: submission.locale },
    }),
    signal,
  })
  return parseContentAssetJob(value)
}

function writePendingSubmission(
  storage: BrowserPortOptions['storage'],
  submission: PendingSubmission,
): void {
  storage?.setItem(pendingSubmissionStorageKey(submission.productId), JSON.stringify({
    version: 4,
    operationKey: submission.operationKey,
    productId: submission.productId,
    ...(submission.sourceFileIds ? { sourceFileIds: submission.sourceFileIds } : {}),
    generationType: submission.generationType,
    locale: submission.locale,
  }))
}

function readPendingSubmission(
  storage: BrowserPortOptions['storage'],
  productId: string,
): PendingSubmission | null {
  migrateLegacyPendingSubmission(storage)
  const key = pendingSubmissionStorageKey(productId)
  const raw = storage?.getItem(key)
  if (!raw) return null
  try {
    const pending = parsePendingSubmission(raw)
    if (pending.productId !== productId) throw new Error('pending product mismatch')
    return pending
  } catch {
    storage?.removeItem(key)
    return null
  }
}

function migrateLegacyPendingSubmission(storage: BrowserPortOptions['storage']): void {
  const raw = storage?.getItem(legacyPendingSubmissionStorageKey)
  if (!raw) return
  storage?.removeItem(legacyPendingSubmissionStorageKey)
  // Versions 1–3 predate the fixed English customer-facing locale. Replaying one would either
  // create another zh-CN canonical asset or change the body behind an existing idempotency key.
  // Both are less safe than discarding the stale local intent and letting the user start cleanly.
}

function parsePendingSubmission(raw: string): PendingSubmission {
  const value = JSON.parse(raw) as Record<string, unknown>
  if (value.version !== 4 || typeof value.operationKey !== 'string'
    || value.operationKey.trim().length < 1 || value.operationKey.length > 255
    || typeof value.productId !== 'string' || !uuidPattern.test(value.productId)
    || !isGenerationType(value.generationType)
    || value.locale !== customerFacingLocale
    || (value.sourceFileIds !== undefined && !Array.isArray(value.sourceFileIds))
    || (Array.isArray(value.sourceFileIds) && (value.sourceFileIds.length > 2
      || value.sourceFileIds.some((id) => typeof id !== 'string' || !uuidPattern.test(id))
      || new Set(value.sourceFileIds).size !== value.sourceFileIds.length))) {
    throw new Error('invalid pending submission')
  }
  return {
    operationKey: value.operationKey,
    productId: value.productId,
    ...(Array.isArray(value.sourceFileIds) && value.sourceFileIds.length > 0
      ? { sourceFileIds: value.sourceFileIds as string[] }
      : {}),
    generationType: value.generationType,
    locale: customerFacingLocale,
    restored: true,
  }
}

function pendingSubmissionStorageKey(productId: string): string {
  return `${pendingSubmissionStorageKeyPrefix}${productId}`
}

export function mapContentAssetJobPresentation(
  status: ContentAssetCanonicalJobStatus,
): ContentAssetJobPresentation {
  if (status === 'SUCCEEDED') return 'COMPLETED'
  if (status === 'CANCELLED') return 'CANCELLED'
  if (status === 'DEAD' || status === 'BLOCKED') return 'FAILED'
  if (status === 'RUNNING') return 'RUNNING'
  return 'QUEUED'
}

async function apiJson(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<unknown> {
  const response = await fetchImpl(url, init)
  if (!response.ok) throw await responseError(response)
  try {
    return await response.json() as unknown
  } catch {
    throw new ContentAssetClientError('API_RESPONSE_INVALID', 'API response is not valid JSON')
  }
}

async function responseError(response: Response): Promise<ContentAssetClientError> {
  let value: unknown
  try {
    value = await response.json() as unknown
  } catch {
    value = undefined
  }
  const record = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
  return new ContentAssetClientError(
    typeof record.code === 'string' ? record.code : `HTTP_${response.status}`,
    typeof record.message === 'string' ? record.message : `HTTP ${response.status}`,
    response.status,
  )
}

function validateSubmission(submission: ContentAssetGenerationSubmission): void {
  validateProductId(submission.productId)
  if (!isGenerationType(submission.generationType)) {
    throw new ContentAssetClientError('CONTENT_ASSET_GENERATION_TYPE_INVALID')
  }
  const ids = submission.sourceFileIds ?? []
  if (ids.length > 2
    || ids.some((id) => !uuidPattern.test(id))
    || new Set(ids).size !== ids.length) {
    throw new ContentAssetClientError('CONTENT_ASSET_SOURCE_FILES_INVALID')
  }
}

function validateProductId(productId: string): void {
  if (!uuidPattern.test(productId)) {
    throw new ContentAssetClientError('CONTENT_ASSET_PRODUCT_REQUIRED')
  }
}

function isGenerationType(value: unknown): value is ContentAssetGenerationType {
  return typeof value === 'string' && (generationTypes as readonly string[]).includes(value)
}

function parseContentAssetJob(value: unknown): ContentAssetJob {
  const record = asRecord(value)
  const status = requiredString(record.status)
  if (!isCanonicalStatus(status) || !Array.isArray(record.artifacts)
    || (record.posterArtifacts !== undefined && !Array.isArray(record.posterArtifacts))) {
    throw new ContentAssetClientError('API_RESPONSE_INVALID')
  }
  return {
    jobId: requiredString(record.jobId),
    status,
    progress: boundedProgress(record.progress),
    statusMessage: requiredString(record.statusMessage),
    errorCode: record.errorCode === null ? null : requiredString(record.errorCode),
    contentAssetId: record.contentAssetId === null || record.contentAssetId === undefined
      ? null
      : requiredString(record.contentAssetId),
    checkpoints: parseCheckpoints(record.checkpoints),
    artifacts: record.artifacts.map(parseArtifact),
    posterArtifacts: Array.isArray(record.posterArtifacts)
      ? record.posterArtifacts.map(parsePosterArtifact)
      : [],
    createdAt: requiredString(record.createdAt),
    updatedAt: requiredString(record.updatedAt),
  }
}

function parsePosterArtifact(value: unknown): ContentAssetPosterArtifact {
  const record = asRecord(value)
  const locale = requiredString(record.locale)
  const byteSize = requiredString(record.byteSize)
  if ((locale !== 'zh-CN' && locale !== 'en-US') || !/^[1-9]\d*$/u.test(byteSize)) {
    throw new ContentAssetClientError('API_RESPONSE_INVALID')
  }
  return {
    locale,
    filename: requiredString(record.filename),
    byteSize,
  }
}

function parseArtifact(value: unknown): ContentAssetArtifact {
  const record = asRecord(value)
  const kind = requiredString(record.kind)
  const locale = record.locale === null ? null : requiredString(record.locale)
  const mimeType = requiredString(record.mimeType)
  if ((kind !== 'GENERATED_IMAGE' && kind !== 'HTML' && kind !== 'PDF')
    || (locale !== null && locale !== 'zh-CN' && locale !== 'en-US')) {
    throw new ContentAssetClientError('API_RESPONSE_INVALID')
  }
  return {
    artifactId: requiredString(record.artifactId),
    kind,
    locale,
    filename: requiredString(record.filename),
    mimeType,
    byteSize: requiredIntegerString(record.byteSize),
    contentPath: requiredString(record.contentPath),
  }
}

function parseCheckpoints(value: unknown): ContentAssetJob['checkpoints'] {
  if (!Array.isArray(value)) throw new ContentAssetClientError('API_RESPONSE_INVALID')
  return value.map((entry) => {
    const record = asRecord(entry)
    const step = requiredString(record.step)
    const status = requiredString(record.status)
    if (!isCheckpointStep(step) || !isCheckpointStatus(status)) {
      throw new ContentAssetClientError('API_RESPONSE_INVALID')
    }
    return { step, status }
  })
}

function jsonHeaders(idempotencyKey?: string): Record<string, string> {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
  }
}

function normalizeApiBaseUrl(value: string | undefined): string {
  return value?.trim().replace(/\/+$/u, '') ?? ''
}

function requiredString(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) throw new ContentAssetClientError('API_RESPONSE_INVALID')
  return value
}

function requiredIntegerString(value: unknown): string {
  const string = requiredString(value)
  if (!/^[1-9]\d*$/u.test(string)) throw new ContentAssetClientError('API_RESPONSE_INVALID')
  return string
}

function boundedProgress(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 100) {
    throw new ContentAssetClientError('API_RESPONSE_INVALID')
  }
  return value as number
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ContentAssetClientError('API_RESPONSE_INVALID')
  }
  return value as Record<string, unknown>
}

function isCanonicalStatus(value: string): value is ContentAssetCanonicalJobStatus {
  return value === 'ACCEPTED' || value === 'QUEUED' || value === 'RUNNING' || value === 'SUCCEEDED'
    || value === 'DEAD' || value === 'CANCELLED' || value === 'BLOCKED'
}

function isCheckpointStep(value: string): value is ContentAssetCheckpointStep {
  return value === 'EVIDENCE' || value === 'IMAGE_GENERATION' || value === 'REGIONAL_COPY_ZH_CN'
    || value === 'REGIONAL_COPY_EN_US' || value === 'BROCHURE_SPEC_ZH_CN'
    || value === 'BROCHURE_SPEC_EN_US' || value === 'HTML_ZH_CN' || value === 'HTML_EN_US'
    || value === 'PDF_ZH_CN' || value === 'PDF_EN_US' || value === 'MANIFEST'
}

function isCheckpointStatus(value: string): value is ContentAssetCheckpointStatus {
  return value === 'PENDING' || value === 'RUNNING' || value === 'WAITING_PROVIDER'
    || value === 'SUCCEEDED' || value === 'FAILED' || value === 'SUBMISSION_UNKNOWN'
}
