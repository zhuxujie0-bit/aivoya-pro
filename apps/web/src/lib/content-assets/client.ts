export type ContentAssetCanonicalJobStatus =
  | 'ACCEPTED'
  | 'QUEUED'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'DEAD'
  | 'CANCELLED'
  | 'BLOCKED'

export type ContentAssetJobPresentation = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED'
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

export interface ContentAssetJob {
  readonly jobId: string
  readonly status: ContentAssetCanonicalJobStatus
  readonly progress: number
  readonly statusMessage: string
  readonly errorCode: string | null
  readonly checkpoints: readonly Readonly<{
    step: ContentAssetCheckpointStep
    status: ContentAssetCheckpointStatus
  }>[]
  readonly artifacts: readonly ContentAssetArtifact[]
  readonly createdAt: string
  readonly updatedAt: string
}

export interface ContentAssetWorkflowProgress {
  readonly stage: 'UPLOADING' | 'CREATING_JOB'
  readonly completedFiles: number
  readonly totalFiles: number
}

export interface ContentAssetWorkflowPort {
  start(
    files: readonly File[],
    idempotencyKey: string,
    options?: Readonly<{
      signal?: AbortSignal
      onProgress?: (progress: ContentAssetWorkflowProgress) => void
    }>,
  ): Promise<ContentAssetJob>
  resumePending(signal?: AbortSignal): Promise<ContentAssetJob | null>
  hasPendingIntent(): boolean
  clearPendingIntent(): void
  getJob(jobId: string, signal?: AbortSignal): Promise<ContentAssetJob>
  artifactContentUrl(artifactId: string): string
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

interface BrowserPortOptions {
  readonly apiBaseUrl?: string
  readonly fetchImpl?: typeof fetch
  readonly storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
}

const allowedImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const maxImageBytes = 15 * 1024 * 1024
const pendingSubmissionStorageKey = 'aivoya.content-asset.pending-submission'
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

export function createBrowserContentAssetWorkflowPort(
  options: BrowserPortOptions = {},
): ContentAssetWorkflowPort {
  const fetchImpl = options.fetchImpl ?? fetch
  // Default to a relative /api/v1 base so the SPA reaches the canonical content-assets API
  // via the Vite dev proxy (see createAuthProxyConfig), while leads/campaigns keep an empty
  // base pointing at the web embedded server. An explicit VITE_API_BASE_URL still wins.
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL) || '/api/v1'
  const storage = options.storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage)

  const requireApiBaseUrl = (): string => {
    if (!apiBaseUrl) throw new ContentAssetClientError('CONTENT_ASSET_API_NOT_CONFIGURED')
    return apiBaseUrl
  }

  return {
    async start(files, idempotencyKey, requestOptions = {}) {
      validateFiles(files)
      const baseUrl = requireApiBaseUrl()
      const operationKey = idempotencyKey.trim()
      if (!operationKey) throw new ContentAssetClientError('IDEMPOTENCY_KEY_REQUIRED')
      const pending = readPendingSubmission(storage)
      if (pending) {
        if (pending.operationKey !== operationKey) {
          throw new ContentAssetClientError('CONTENT_ASSET_PENDING_SUBMISSION_EXISTS')
        }
        return submitJob(baseUrl, fetchImpl, pending, requestOptions.signal)
      }
      const sourceUploadIds: string[] = []
      requestOptions.onProgress?.({ stage: 'UPLOADING', completedFiles: 0, totalFiles: files.length })

      for (const [index, file] of files.entries()) {
        const uploadId = await uploadFile(baseUrl, fetchImpl, file, `${operationKey}:upload:${index}`, requestOptions.signal)
        sourceUploadIds.push(uploadId)
        requestOptions.onProgress?.({
          stage: 'UPLOADING',
          completedFiles: sourceUploadIds.length,
          totalFiles: files.length,
        })
      }

      requestOptions.onProgress?.({
        stage: 'CREATING_JOB',
        completedFiles: files.length,
        totalFiles: files.length,
      })
      const submission = { operationKey, sourceUploadIds }
      writePendingSubmission(storage, submission)
      return submitJob(baseUrl, fetchImpl, submission, requestOptions.signal)
    },

    async resumePending(signal) {
      const pending = readPendingSubmission(storage)
      if (!pending) return null
      return submitJob(requireApiBaseUrl(), fetchImpl, pending, signal)
    },

    hasPendingIntent() {
      return readPendingSubmission(storage) !== null
    },

    clearPendingIntent() {
      storage?.removeItem(pendingSubmissionStorageKey)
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

    artifactContentUrl(artifactId) {
      const baseUrl = requireApiBaseUrl()
      return `${baseUrl}/content-assets/artifacts/${encodeURIComponent(artifactId)}/content`
    },
  }
}

interface PendingSubmission {
  readonly operationKey: string
  readonly sourceUploadIds: readonly string[]
}

async function submitJob(
  baseUrl: string,
  fetchImpl: typeof fetch,
  submission: PendingSubmission,
  signal: AbortSignal | undefined,
): Promise<ContentAssetJob> {
  const value = await apiJson(fetchImpl, `${baseUrl}/content-assets/jobs`, {
    method: 'POST',
    credentials: 'include',
    headers: jsonHeaders(submission.operationKey),
    body: JSON.stringify({ sourceUploadIds: submission.sourceUploadIds }),
    signal,
  })
  return parseContentAssetJob(value)
}

function writePendingSubmission(
  storage: BrowserPortOptions['storage'],
  submission: PendingSubmission,
): void {
  storage?.setItem(pendingSubmissionStorageKey, JSON.stringify({
    version: 1,
    operationKey: submission.operationKey,
    sourceUploadIds: submission.sourceUploadIds,
  }))
}

function readPendingSubmission(storage: BrowserPortOptions['storage']): PendingSubmission | null {
  const raw = storage?.getItem(pendingSubmissionStorageKey)
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    if (value.version !== 1 || typeof value.operationKey !== 'string'
      || value.operationKey.trim().length < 1 || value.operationKey.length > 255
      || !Array.isArray(value.sourceUploadIds)
      || value.sourceUploadIds.length < 1 || value.sourceUploadIds.length > 8
      || value.sourceUploadIds.some((id) => typeof id !== 'string' || !uuidPattern.test(id))
      || new Set(value.sourceUploadIds).size !== value.sourceUploadIds.length) {
      throw new Error('invalid pending submission')
    }
    return {
      operationKey: value.operationKey,
      sourceUploadIds: value.sourceUploadIds as string[],
    }
  } catch {
    storage?.removeItem(pendingSubmissionStorageKey)
    return null
  }
}

export function mapContentAssetJobPresentation(
  status: ContentAssetCanonicalJobStatus,
): ContentAssetJobPresentation {
  if (status === 'SUCCEEDED') return 'COMPLETED'
  if (status === 'DEAD' || status === 'CANCELLED' || status === 'BLOCKED') return 'FAILED'
  if (status === 'RUNNING') return 'RUNNING'
  return 'QUEUED'
}

async function uploadFile(
  baseUrl: string,
  fetchImpl: typeof fetch,
  file: File,
  idempotencyKey: string,
  signal: AbortSignal | undefined,
): Promise<string> {
  const created = asRecord(await apiJson(fetchImpl, `${baseUrl}/content-assets/uploads`, {
    method: 'POST',
    credentials: 'include',
    headers: jsonHeaders(idempotencyKey),
    body: JSON.stringify({
      originalName: file.name,
      declaredMimeType: file.type,
      size: String(file.size),
    }),
    signal,
  }))
  const uploadId = requiredString(created.uploadId)
  const partSize = positiveSafeInteger(created.partSize)
  const partCount = positiveSafeInteger(created.partCount)
  const partNumbers = Array.from({ length: partCount }, (_, index) => index + 1)
  const signed = asRecord(await apiJson(fetchImpl, `${baseUrl}/content-assets/uploads/${encodeURIComponent(uploadId)}/parts`, {
    method: 'POST',
    credentials: 'include',
    headers: jsonHeaders(),
    body: JSON.stringify({ partNumbers }),
    signal,
  }))
  if (!Array.isArray(signed.parts) || signed.parts.length !== partCount) {
    throw new ContentAssetClientError('UPLOAD_RESPONSE_INVALID')
  }

  const completedParts: Array<{ partNumber: number; etag: string }> = []
  for (const rawPart of signed.parts) {
    const part = asRecord(rawPart)
    const partNumber = positiveSafeInteger(part.partNumber)
    const url = requiredString(part.url)
    const start = (partNumber - 1) * partSize
    const uploadResponse = await fetchImpl(url, {
      method: 'PUT',
      credentials: 'omit',
      headers: { 'Content-Type': file.type },
      body: file.slice(start, Math.min(start + partSize, file.size)),
      signal,
    })
    if (!uploadResponse.ok) throw await responseError(uploadResponse)
    const etag = uploadResponse.headers.get('etag')
    if (!etag) throw new ContentAssetClientError('UPLOAD_ETAG_MISSING')
    completedParts.push({ partNumber, etag })
  }
  completedParts.sort((left, right) => left.partNumber - right.partNumber)

  const completed = asRecord(await apiJson(fetchImpl, `${baseUrl}/content-assets/uploads/${encodeURIComponent(uploadId)}/complete`, {
    method: 'POST',
    credentials: 'include',
    headers: jsonHeaders(`${idempotencyKey}:complete`),
    body: JSON.stringify({ parts: completedParts }),
    signal,
  }))
  if (completed.status !== 'COMPLETED' || completed.id !== uploadId) {
    throw new ContentAssetClientError('UPLOAD_NOT_COMPLETED')
  }
  return uploadId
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
    typeof record.code === 'string' ? record.code : 'HTTP_ERROR',
    typeof record.message === 'string' ? record.message : `HTTP ${response.status}`,
    response.status,
  )
}

function validateFiles(files: readonly File[]): void {
  if (files.length < 1 || files.length > 8) {
    throw new ContentAssetClientError('CONTENT_ASSET_IMAGE_COUNT_INVALID')
  }
  for (const file of files) {
    if (!allowedImageTypes.has(file.type)) {
      throw new ContentAssetClientError('CONTENT_ASSET_IMAGE_TYPE_UNSUPPORTED')
    }
    if (file.size < 1 || file.size > maxImageBytes) {
      throw new ContentAssetClientError('CONTENT_ASSET_IMAGE_SIZE_INVALID')
    }
  }
}

function parseContentAssetJob(value: unknown): ContentAssetJob {
  const record = asRecord(value)
  const status = requiredString(record.status)
  if (!isCanonicalStatus(status) || !Array.isArray(record.artifacts)) {
    throw new ContentAssetClientError('API_RESPONSE_INVALID')
  }
  return {
    jobId: requiredString(record.jobId),
    status,
    progress: boundedProgress(record.progress),
    statusMessage: requiredString(record.statusMessage),
    errorCode: record.errorCode === null ? null : requiredString(record.errorCode),
    checkpoints: parseCheckpoints(record.checkpoints),
    artifacts: record.artifacts.map(parseArtifact),
    createdAt: requiredString(record.createdAt),
    updatedAt: requiredString(record.updatedAt),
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

function positiveSafeInteger(value: unknown): number {
  const number = typeof value === 'string' ? Number(value) : value
  if (!Number.isSafeInteger(number) || (number as number) < 1) {
    throw new ContentAssetClientError('API_RESPONSE_INVALID')
  }
  return number as number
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
