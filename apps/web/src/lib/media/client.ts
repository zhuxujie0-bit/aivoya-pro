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
  input: { type: MediaJobType; productId: string; channel: string; market: string; role: string; prompt?: string; contactInfo?: string; referenceImage?: string },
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

const DEMO_POSTER_ASSET: MediaAssetDto = {
  id: "demo-poster-battery-busbar",
  type: "poster",
  title: "新能源电池连接排 · 金属质感海报",
  prompt: "新能源电池连接排(铜铝排),金属质感,清晰呈现,冷色调高级感产品海报",
  productId: "battery-busbar",
  market: "德国",
  channel: "email",
  role: "采购负责人",
  status: "done",
  textContent: "新能源电池连接排\n金属质感，清晰呈现",
  fileUrl: "/demo-poster.jpg",
  mimeType: "image/jpeg",
  demo: true,
  createdAt: new Date().toISOString(),
}

export async function listMediaAssets(
  config: MediaClientConfig = {},
): Promise<MediaApiResponse<{ assets: MediaAssetDto[] }>> {
  const result = await request<{ assets: MediaAssetDto[] }>("/api/v1/media/assets", { method: "GET" }, config)
  // 演示态:仅当后端返回空资产列表时注入一张示例海报,便于产品演示;
  // 有真实资产或请求失败(错误需如实上抛)时不干预。
  if (result.ok) {
    const assets = Array.isArray(result.assets) ? result.assets : []
    if (assets.length === 0) return { ...result, assets: [DEMO_POSTER_ASSET] }
  }
  return result
}

/** 拖拽改归类：把资产移到目标产品文件夹（productId=null 表示未归类）。 */
export function updateMediaAssetProduct(
  assetId: string,
  productId: string | null,
  config: MediaClientConfig = {},
): Promise<MediaApiResponse<{ asset: MediaAssetDto }>> {
  return request(
    `/api/v1/media/assets/${encodeURIComponent(assetId)}`,
    { method: "PATCH", body: JSON.stringify({ productId }) },
    config,
  )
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
