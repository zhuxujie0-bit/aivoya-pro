export type AivoMediaOperation = "poster" | "product_image"

export type AivoMediaErrorCategory =
  | "auth_invalid"
  | "validation_error"
  | "input_url_not_allowed"
  | "provider_not_configured"
  | "provider_rate_limited"
  | "provider_request_failed"
  | "job_not_found"
  | "job_not_cancellable"
  | "idempotency_conflict"
  | "provider_unavailable"
  | "unknown_provider_error"

export interface AivoMediaProviderEnv {
  AIVO_MEDIA_PROVIDER?: string
  AIVO_API_BASE_URL?: string
  AIVO_SERVICE_TOKEN?: string
}

export interface AivoMediaJobRequest {
  prompt: string
  input_urls?: string[]
  aspect_ratio?: string
  language?: string
  options?: Record<string, unknown>
  metadata?: Record<string, unknown>
}

export interface AivoMediaJob {
  id: string
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled"
  operation: string
  statusUrl?: string
  result?: { outputUrls: string[]; mimeType?: string }
  error?: { code: string; message: string }
}

export class AivoMediaProviderError extends Error {
  category: AivoMediaErrorCategory
  statusCode?: number

  constructor(input: { category: AivoMediaErrorCategory; message: string; statusCode?: number }) {
    super(input.message)
    this.name = "AivoMediaProviderError"
    this.category = input.category
    this.statusCode = input.statusCode
  }
}

export interface AivoMediaProvider {
  mode: "mock" | "live"
  createJob(input: {
    operation: AivoMediaOperation
    request: AivoMediaJobRequest
    idempotencyKey: string
    workspace: string
  }): Promise<AivoMediaJob>
  getJob(jobId: string): Promise<AivoMediaJob>
}

export interface AivoMediaProviderContext {
  env: AivoMediaProviderEnv
  fetch?: typeof fetch
  now?: () => string
}

const DEFAULT_BASE_URL = "https://api.aivo.example.com"

const ERROR_CODE_CATEGORY: Record<string, AivoMediaErrorCategory> = {
  AIVO_SERVICE_AUTH_INVALID: "auth_invalid",
  VALIDATION_ERROR: "validation_error",
  INPUT_URL_NOT_ALLOWED: "input_url_not_allowed",
  PROVIDER_NOT_CONFIGURED: "provider_not_configured",
  PROVIDER_RATE_LIMITED: "provider_rate_limited",
  PROVIDER_REQUEST_FAILED: "provider_request_failed",
  JOB_NOT_FOUND: "job_not_found",
  JOB_NOT_CANCELLABLE: "job_not_cancellable",
  IDEMPOTENCY_CONFLICT: "idempotency_conflict",
}

const STATUS_CATEGORY: Record<number, AivoMediaErrorCategory> = {
  401: "auth_invalid",
  404: "job_not_found",
  409: "idempotency_conflict",
  422: "validation_error",
  429: "provider_rate_limited",
}

export function createAivoMediaProvider(context: AivoMediaProviderContext): AivoMediaProvider {
  if ((context.env.AIVO_MEDIA_PROVIDER ?? "mock").trim().toLowerCase() === "live") {
    return createLiveProvider(context)
  }
  return createMockProvider()
}

function createLiveProvider(context: AivoMediaProviderContext): AivoMediaProvider {
  const baseUrl = (context.env.AIVO_API_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "")

  function requireToken(): string {
    const token = stringValue(context.env.AIVO_SERVICE_TOKEN)
    if (!token) {
      throw new AivoMediaProviderError({
        category: "provider_not_configured",
        message: "AIVO live mode requires AIVO_SERVICE_TOKEN.",
      })
    }
    return token
  }

  async function call(path: string, init: RequestInit | undefined, workspace?: string): Promise<unknown> {
    const token = requireToken()
    if (!context.fetch) {
      throw new AivoMediaProviderError({
        category: "provider_unavailable",
        message: "No server-side fetch available for AIVO media API.",
      })
    }
    let response: Response
    try {
      response = await context.fetch(`${baseUrl}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          ...(workspace ? { "X-AIVO-Workspace": workspace } : {}),
          ...(init?.headers ?? {}),
        },
      })
    } catch {
      throw new AivoMediaProviderError({
        category: "provider_unavailable",
        message: "AIVO media API is unreachable.",
        statusCode: 502,
      })
    }
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      const errorRecord = asRecord(asRecord(payload).error)
      const code = stringValue(errorRecord.code)
      const category = (code ? ERROR_CODE_CATEGORY[code] : undefined) ?? STATUS_CATEGORY[response.status] ?? "unknown_provider_error"
      const message = stringValue(errorRecord.message) ?? `AIVO media API returned HTTP ${response.status}.`
      throw new AivoMediaProviderError({ category, message, statusCode: response.status })
    }
    return payload
  }

  return {
    mode: "live",
    async createJob(input) {
      // AIVO V1 splits jobs by media type: image ops go to /media/image-jobs,
      // video ops to /media/video-jobs. This app only issues image operations.
      // AIVO operation ids use hyphens (e.g. "product-image"), our type uses "_".
      const aivoOperation = input.operation.replace(/_/g, "-")
      // Map our internal snake_case request to AIVO V1's camelCase contract
      // ({ prompt, imageUrls, aspectRatio }). Passing snake_case through makes
      // AIVO ignore aspect ratio / input images and the generation fails.
      const aivoRequest: Record<string, unknown> = {
        prompt: input.request.prompt,
        imageUrls: input.request.input_urls ?? [],
        ...(input.request.aspect_ratio ? { aspectRatio: input.request.aspect_ratio } : {}),
        ...(input.request.language ? { language: input.request.language } : {}),
        ...(input.request.options ? { options: input.request.options } : {}),
      }
      const payload = await call(
        "/api/v1/media/image-jobs",
        {
          method: "POST",
          headers: { "Idempotency-Key": input.idempotencyKey },
          body: JSON.stringify({ operation: aivoOperation, request: aivoRequest }),
        },
        input.workspace,
      )
      const record = asRecord(payload)
      return {
        id: stringValue(record.id) ?? "",
        state: normalizeState(record.state),
        operation: stringValue(record.operation) ?? input.operation,
        ...(stringValue(record.statusUrl ?? record.status_url) ? { statusUrl: stringValue(record.statusUrl ?? record.status_url) } : {}),
      }
    },
    async getJob(jobId) {
      const payload = await call(`/api/v1/media/jobs/${encodeURIComponent(jobId)}`, undefined)
      const record = asRecord(payload)
      const resultRecord = asRecord(record.result)
      const errorRecord = asRecord(record.error)
      // AIVO V1 returns camelCase (outputUrls/mimeType/statusUrl); keep snake_case fallback for safety.
      const outputUrls = arrayValue(resultRecord.outputUrls ?? resultRecord.output_urls)
          .map((url) => stringValue(url))
          .filter((url): url is string => Boolean(url))
      const mimeType = stringValue(resultRecord.mimeType ?? resultRecord.mime_type)
      return {
        id: stringValue(record.id) ?? jobId,
        state: normalizeState(record.state),
        operation: stringValue(record.operation) ?? "",
        ...(stringValue(record.statusUrl ?? record.status_url) ? { statusUrl: stringValue(record.statusUrl ?? record.status_url) } : {}),
        ...(outputUrls.length > 0 || mimeType
          ? {
              result: {
                outputUrls,
                ...(mimeType ? { mimeType } : {}),
              },
            }
          : {}),
        ...(stringValue(errorRecord.code)
          ? { error: { code: stringValue(errorRecord.code)!, message: stringValue(errorRecord.message) ?? "" } }
          : {}),
      }
    },
  }
}

function createMockProvider(): AivoMediaProvider {
  const jobs = new Map<string, { operation: AivoMediaOperation; polls: number }>()
  let nextId = 0
  return {
    mode: "mock",
    async createJob(input) {
      nextId += 1
      const id = `mock-job-${nextId}`
      jobs.set(id, { operation: input.operation, polls: 0 })
      return { id, state: "queued", operation: input.operation }
    },
    async getJob(jobId) {
      const job = jobs.get(jobId)
      if (!job) {
        throw new AivoMediaProviderError({
          category: "job_not_found",
          message: `Mock media job ${jobId} does not exist.`,
        })
      }
      job.polls += 1
      if (job.polls === 1) {
        return { id: jobId, state: "queued", operation: job.operation }
      }
      if (job.polls === 2) {
        return { id: jobId, state: "running", operation: job.operation }
      }
      return {
        id: jobId,
        state: "succeeded",
        operation: job.operation,
        result: { outputUrls: [placeholderSvgDataUrl(job.operation)], mimeType: "image/svg+xml" },
      }
    },
  }
}

function placeholderSvgDataUrl(operation: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000" viewBox="0 0 800 1000">` +
    `<rect width="800" height="1000" fill="#1f2933"/>` +
    `<text x="400" y="470" font-family="sans-serif" font-size="96" fill="#f5f7fa" text-anchor="middle">演示</text>` +
    `<text x="400" y="560" font-family="sans-serif" font-size="40" fill="#9aa5b1" text-anchor="middle">${operation}</text>` +
    `</svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf-8").toString("base64")}`
}

function normalizeState(value: unknown): AivoMediaJob["state"] {
  const state = stringValue(value)
  if (state === "queued" || state === "running" || state === "succeeded" || state === "failed" || state === "cancelled") {
    return state
  }
  return "queued"
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}
