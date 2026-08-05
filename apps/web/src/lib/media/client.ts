export interface MediaClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
}

export type MediaApiResponse<T extends Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; error: { category?: string; message: string } }

export type MediaJobType = "poster" | "product_image" | "copy" | "script"

export interface MediaAssetDto {
  id: string
  type: MediaJobType
  title: string
  prompt: string
  productId?: string | null
  market: string
  channel: string
  role: string
  status: string
  textContent: string | null
  fileUrl?: string
  mimeType: string | null
  demo: boolean
  createdAt: string
}

export function createMediaJob(
  input: { type: MediaJobType; productId: string; channel: string; market: string; role: string; prompt?: string },
  config: MediaClientConfig = {},
): Promise<MediaApiResponse<{ jobId: string; duplicate?: boolean }>> {
  return request("/api/v1/media/jobs", { method: "POST", body: JSON.stringify(input) }, config)
}

export function getMediaJob(
  jobId: string,
  config: MediaClientConfig = {},
): Promise<MediaApiResponse<{ status: "pending" | "done" | "failed"; asset?: MediaAssetDto; error?: string }>> {
  return request(`/api/v1/media/jobs/${encodeURIComponent(jobId)}`, { method: "GET" }, config)
}

export function listMediaAssets(
  config: MediaClientConfig = {},
): Promise<MediaApiResponse<{ assets: MediaAssetDto[] }>> {
  return request("/api/v1/media/assets", { method: "GET" }, config)
}

async function request<T extends Record<string, unknown>>(
  path: string,
  init: RequestInit,
  config: MediaClientConfig,
): Promise<MediaApiResponse<T>> {
  const requestFetch = config.fetch ?? fetch
  const baseUrl = (config.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL)?.trim().replace(/\/+$/, "") ?? ""
  try {
    const response = await requestFetch(`${baseUrl}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    })
    return await response.json() as MediaApiResponse<T>
  } catch {
    return { ok: false, error: { message: "无法连接媒体服务，请确认服务正在运行后重试。" } }
  }
}
