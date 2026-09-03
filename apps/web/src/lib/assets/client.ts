/**
 * canonical 内容资产库客户端（GET/DELETE /api/v1/assets）。
 * 风格与 apps/web/src/lib/products/canonical-client.ts 一致：ProductClientError 同构的错误类型 +
 * zod schema 解析响应体；浏览器只发 productId/folderId/version 等已知 id 与筛选参数，
 * tenant/actor/objectKey/provider 全部由服务端派生，从不出现在请求体里。
 */
import {
  assetChannelSchema,
  assetFolderPageSchema,
  assetFolderViewSchema,
  assetKindSchema,
  assetPageSchema,
  assetStatusSchema,
  assetVersionPageSchema,
  assetViewSchema,
  signedDownloadResponseSchema,
  type AssetView,
} from '@aivoya/contracts/assets'
import type { z } from 'zod'

export type AssetKind = z.infer<typeof assetKindSchema>
export type AssetStatus = z.infer<typeof assetStatusSchema>
export type AssetChannel = z.infer<typeof assetChannelSchema>
export type AssetFolderView = z.infer<typeof assetFolderViewSchema>

export interface AssetClientOptions {
  readonly apiBaseUrl?: string
  readonly fetchImpl?: typeof fetch
}

export interface AssetListQueryInput {
  readonly cursor?: string
  readonly limit?: number
  readonly folderId?: string | null
  readonly productId?: string
  readonly kind?: AssetKind
  readonly status?: AssetStatus
  readonly channel?: AssetChannel
  readonly market?: string
}

export interface AssetVersionListQueryInput {
  readonly cursor?: string
  readonly limit?: number
}

export interface SignedAssetDownload {
  readonly url: string
  readonly expiresAt: string
}

/** `inline`：浏览器内预览（img/video/iframe src）；`attachment`：显式下载按钮，强制另存为。省略时服务端按 `attachment` 处理。 */
export type AssetDownloadDisposition = 'inline' | 'attachment'

export interface AssetClient {
  listAssets(query?: AssetListQueryInput, signal?: AbortSignal): Promise<z.output<typeof assetPageSchema>>
  getAsset(assetId: string, signal?: AbortSignal): Promise<AssetView>
  listAssetVersions(
    assetId: string,
    query?: AssetVersionListQueryInput,
    signal?: AbortSignal,
  ): Promise<z.output<typeof assetVersionPageSchema>>
  /**
   * 经过服务端鉴权后签发的短时限地址（600 秒）；浏览器不直接拼接对象存储原始 URL。
   * `disposition` 默认 `attachment`（真下载）；预览渲染（img/video/iframe src）必须显式传 `inline`，
   * 否则响应头 Content-Disposition: attachment 会让浏览器把 iframe 导航当成下载而不是内联展示。
   */
  getAssetDownload(
    assetId: string,
    signal?: AbortSignal,
    disposition?: AssetDownloadDisposition,
  ): Promise<SignedAssetDownload>
  /** DELETE /api/v1/assets/:id：将资产软删除（归档）。 */
  deleteAsset(
    assetId: string,
    version: number,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<AssetView>
  /** DELETE /api/v1/assets/:id：归档。 */
  archiveAsset(
    assetId: string,
    version: number,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<AssetView>
  /** POST /api/v1/assets/:id/restore：把归档资产恢复到归档前的状态。 */
  restoreAsset(
    assetId: string,
    version: number,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<AssetView>
  listFolders(signal?: AbortSignal): Promise<z.output<typeof assetFolderPageSchema>>
  createFolder(name: string, idempotencyKey: string, signal?: AbortSignal): Promise<AssetFolderView>
  updateFolder(
    folderId: string,
    input: { version: number; name?: string; parentId?: string | null },
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<AssetFolderView>
  archiveFolder(folderId: string, version: number, idempotencyKey: string, signal?: AbortSignal): Promise<AssetFolderView>
  updateAssetFolder(
    assetId: string,
    version: number,
    folderId: string | null,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<AssetView>
}

export class AssetClientError extends Error {
  readonly code: string
  readonly status: number | undefined

  constructor(code: string, message = code, status?: number) {
    super(message)
    this.name = 'AssetClientError'
    this.code = code
    this.status = status
  }
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

export function createAssetClient(options: AssetClientOptions = {}): AssetClient {
  const fetchImpl = options.fetchImpl ?? fetch
  const baseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL) || '/api/v1'
  const deleteAsset = (assetId: string, version: number, idempotencyKey: string, signal?: AbortSignal) => {
    if (!uuidPattern.test(assetId)) return Promise.reject(new AssetClientError('ASSET_ID_INVALID'))
    const key = idempotencyKey.trim()
    if (!key) return Promise.reject(new AssetClientError('IDEMPOTENCY_KEY_REQUIRED'))
    return requestJson(
      fetchImpl,
      `${baseUrl}/assets/${encodeURIComponent(assetId)}`,
      {
        method: 'DELETE',
        credentials: 'include',
        headers: jsonHeaders(key),
        body: JSON.stringify({ version }),
        signal,
      },
      assetViewSchema.parse,
    )
  }

  return {
    listAssets(query = {}, signal) {
      const params = new URLSearchParams()
      if (query.cursor) params.set('cursor', query.cursor)
      params.set('limit', String(query.limit ?? 50))
      if (query.folderId !== undefined) params.set('folderId', query.folderId === null ? 'null' : query.folderId)
      if (query.productId) params.set('productId', query.productId)
      if (query.kind) params.set('kind', query.kind)
      if (query.status) params.set('status', query.status)
      if (query.channel) params.set('channel', query.channel)
      if (query.market) params.set('market', query.market)
      return requestJson(
        fetchImpl,
        `${baseUrl}/assets?${params.toString()}`,
        { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' }, signal },
        assetPageSchema.parse,
      )
    },

    getAsset(assetId, signal) {
      if (!uuidPattern.test(assetId)) return Promise.reject(new AssetClientError('ASSET_ID_INVALID'))
      return requestJson(
        fetchImpl,
        `${baseUrl}/assets/${encodeURIComponent(assetId)}`,
        { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' }, signal },
        assetViewSchema.parse,
      )
    },

    listAssetVersions(assetId, query = {}, signal) {
      if (!uuidPattern.test(assetId)) return Promise.reject(new AssetClientError('ASSET_ID_INVALID'))
      const params = new URLSearchParams()
      if (query.cursor) params.set('cursor', query.cursor)
      params.set('limit', String(query.limit ?? 50))
      return requestJson(
        fetchImpl,
        `${baseUrl}/assets/${encodeURIComponent(assetId)}/versions?${params.toString()}`,
        { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' }, signal },
        assetVersionPageSchema.parse,
      )
    },

    getAssetDownload(assetId, signal, disposition) {
      if (!uuidPattern.test(assetId)) return Promise.reject(new AssetClientError('ASSET_ID_INVALID'))
      const query = disposition ? `?disposition=${disposition}` : ''
      return requestJson(
        fetchImpl,
        `${baseUrl}/assets/${encodeURIComponent(assetId)}/download${query}`,
        { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' }, signal },
        signedDownloadResponseSchema.parse,
      )
    },

    deleteAsset,

    archiveAsset(assetId, version, idempotencyKey, signal) {
      return deleteAsset(assetId, version, idempotencyKey, signal)
    },

    restoreAsset(assetId, version, idempotencyKey, signal) {
      if (!uuidPattern.test(assetId)) return Promise.reject(new AssetClientError('ASSET_ID_INVALID'))
      const key = idempotencyKey.trim()
      if (!key) return Promise.reject(new AssetClientError('IDEMPOTENCY_KEY_REQUIRED'))
      return requestJson(
        fetchImpl,
        `${baseUrl}/assets/${encodeURIComponent(assetId)}/restore`,
        {
          method: 'POST',
          credentials: 'include',
          headers: jsonHeaders(key),
          body: JSON.stringify({ version }),
          signal,
        },
        assetViewSchema.parse,
      )
    },

    listFolders(signal) {
      return listAllFolders(fetchImpl, baseUrl, signal)
    },

    createFolder(name, idempotencyKey, signal) {
      return folderCommand(fetchImpl, `${baseUrl}/asset-folders`, 'POST', { name, parentId: null }, idempotencyKey, signal)
    },

    updateFolder(folderId, input, idempotencyKey, signal) {
      if (!uuidPattern.test(folderId)) return Promise.reject(new AssetClientError('FOLDER_ID_INVALID'))
      return folderCommand(
        fetchImpl,
        `${baseUrl}/asset-folders/${encodeURIComponent(folderId)}`,
        'PATCH',
        input,
        idempotencyKey,
        signal,
      )
    },

    archiveFolder(folderId, version, idempotencyKey, signal) {
      if (!uuidPattern.test(folderId)) return Promise.reject(new AssetClientError('FOLDER_ID_INVALID'))
      return folderCommand(
        fetchImpl,
        `${baseUrl}/asset-folders/${encodeURIComponent(folderId)}`,
        'DELETE',
        { version },
        idempotencyKey,
        signal,
      )
    },

    updateAssetFolder(assetId, version, folderId, idempotencyKey, signal) {
      if (!uuidPattern.test(assetId)) return Promise.reject(new AssetClientError('ASSET_ID_INVALID'))
      if (folderId !== null && !uuidPattern.test(folderId)) return Promise.reject(new AssetClientError('FOLDER_ID_INVALID'))
      const key = idempotencyKey.trim()
      if (!key) return Promise.reject(new AssetClientError('IDEMPOTENCY_KEY_REQUIRED'))
      return requestJson(
        fetchImpl,
        `${baseUrl}/assets/${encodeURIComponent(assetId)}`,
        {
          method: 'PATCH', credentials: 'include', headers: jsonHeaders(key),
          body: JSON.stringify({ version, folderId }), signal,
        },
        assetViewSchema.parse,
      )
    },
  }
}

async function listAllFolders(fetchImpl: typeof fetch, baseUrl: string, signal?: AbortSignal) {
  const items: AssetFolderView[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  while (true) {
    const params = new URLSearchParams({ limit: '100', parentId: 'null', ...(cursor ? { cursor } : {}) })
    const page = await requestJson(fetchImpl, `${baseUrl}/asset-folders?${params}`, {
      method: 'GET', credentials: 'include', headers: { Accept: 'application/json' }, signal,
    }, assetFolderPageSchema.parse)
    items.push(...page.items)
    if (!page.nextCursor) return { items, nextCursor: null }
    if (seen.has(page.nextCursor)) throw new AssetClientError('REPEATED_CURSOR')
    seen.add(page.nextCursor)
    cursor = page.nextCursor
  }
}

function folderCommand(
  fetchImpl: typeof fetch,
  url: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  body: unknown,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<AssetFolderView> {
  const key = idempotencyKey.trim()
  if (!key) return Promise.reject(new AssetClientError('IDEMPOTENCY_KEY_REQUIRED'))
  return requestJson(fetchImpl, url, {
    method, credentials: 'include', headers: jsonHeaders(key), body: JSON.stringify(body), signal,
  }, assetFolderViewSchema.parse)
}

async function requestJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  parse: (value: unknown) => T,
): Promise<T> {
  const response = await fetchImpl(url, init)
  if (!response.ok) throw await responseError(response)
  let value: unknown
  try {
    value = await response.json()
  } catch {
    throw new AssetClientError('API_RESPONSE_INVALID', 'API response is not valid JSON', response.status)
  }
  try {
    return parse(value)
  } catch (error) {
    if (error instanceof AssetClientError) throw error
    throw new AssetClientError('API_RESPONSE_INVALID', 'API response schema mismatch', response.status)
  }
}

async function responseError(response: Response): Promise<AssetClientError> {
  let value: unknown
  try {
    value = await response.json()
  } catch {
    value = undefined
  }
  const record = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  return new AssetClientError(
    typeof record.code === 'string' ? record.code : 'HTTP_ERROR',
    typeof record.message === 'string' ? record.message : `HTTP ${response.status}`,
    response.status,
  )
}

function jsonHeaders(idempotencyKey?: string): Record<string, string> {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
  }
}

function normalizeApiBaseUrl(value: string | undefined): string {
  return (value ?? '').trim().replace(/\/+$/u, '')
}
