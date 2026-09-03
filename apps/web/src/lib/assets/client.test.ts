import { describe, expect, it, vi } from 'vitest'

import { AssetClientError, createAssetClient } from './client'

const assetId = '11111111-1111-4111-8111-111111111111'
const productId = '22222222-2222-4222-8222-222222222222'
const folderId = '66666666-6666-4666-8666-666666666666'
const now = '2026-08-28T00:00:00.000Z'
const apiBaseUrl = 'http://127.0.0.1:3355/api/v1'

describe('canonical content asset library client', () => {
  it('lists assets with credentials included and never sends tenant/actor/objectKey fields', async () => {
    const requests: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      requests.push({ url: String(input), init })
      return json({ items: [asset(assetId, 'APPROVED')], nextCursor: null })
    })
    const client = createAssetClient({ apiBaseUrl, fetchImpl })

    const page = await client.listAssets({ productId, limit: 20 })

    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({ id: assetId, status: 'APPROVED' })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toBe(`${apiBaseUrl}/assets?limit=20&productId=${productId}`)
    expect((requests[0]!.init as { credentials?: string }).credentials).toBe('include')
    expect(JSON.stringify(requests[0]!.init)).not.toMatch(/tenantId|actorId|objectKey|apiKey/iu)
  })

  it('defaults to the relative canonical API base URL', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('/api/v1/assets?limit=50')
      return json({ items: [], nextCursor: null })
    })
    const client = createAssetClient({ apiBaseUrl: '   ', fetchImpl })

    await expect(client.listAssets()).resolves.toEqual({ items: [], nextCursor: null })
  })

  it('gets a single asset by id and rejects a malformed id before issuing a request', async () => {
    const fetchImpl = vi.fn(async () => json(asset(assetId, 'DRAFT')))
    const client = createAssetClient({ apiBaseUrl, fetchImpl })

    await expect(client.getAsset(assetId)).resolves.toMatchObject({ id: assetId, status: 'DRAFT' })
    await expect(client.getAsset('not-a-uuid')).rejects.toEqual(
      expect.objectContaining({ code: 'ASSET_ID_INVALID' }),
    )
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('signs a short-lived download URL through the authenticated endpoint (never a raw object URL)', async () => {
    const fetchImpl = vi.fn(async () => json({
      url: 'https://storage.test/signed?token=abc',
      expiresAt: now,
    }))
    const client = createAssetClient({ apiBaseUrl, fetchImpl })

    const download = await client.getAssetDownload(assetId)

    expect(download).toEqual({ url: 'https://storage.test/signed?token=abc', expiresAt: now })
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(String(url)).toBe(`${apiBaseUrl}/assets/${assetId}/download`)
    expect((init as RequestInit).credentials).toBe('include')
  })

  it('回归：显式传 disposition 时才拼接查询参数，省略时保持旧路径（服务端按 attachment 默认处理）', async () => {
    const fetchImpl = vi.fn(async () => json({ url: 'https://storage.test/signed', expiresAt: now }))
    const client = createAssetClient({ apiBaseUrl, fetchImpl })

    await client.getAssetDownload(assetId, undefined, 'inline')
    expect(String(fetchImpl.mock.calls[0]![0])).toBe(`${apiBaseUrl}/assets/${assetId}/download?disposition=inline`)

    await client.getAssetDownload(assetId, undefined, 'attachment')
    expect(String(fetchImpl.mock.calls[1]![0])).toBe(`${apiBaseUrl}/assets/${assetId}/download?disposition=attachment`)

    await client.getAssetDownload(assetId)
    expect(String(fetchImpl.mock.calls[2]![0])).toBe(`${apiBaseUrl}/assets/${assetId}/download`)
  })

  it('archives an asset with an idempotency key and its current version, and surfaces a version conflict', async () => {
    const requests: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      requests.push({ url: String(input), init })
      if (JSON.parse(String(init.body)).version === 1) return json(asset(assetId, 'ARCHIVED'), 200)
      return json({ code: 'ASSET_VERSION_CONFLICT' }, 409)
    })
    const client = createAssetClient({ apiBaseUrl, fetchImpl })

    const archived = await client.deleteAsset(assetId, 1, 'archive-attempt-1')
    expect(archived).toMatchObject({ status: 'ARCHIVED' })
    expect(requests[0]!.init.method).toBe('DELETE')
    expect(new Headers(requests[0]!.init.headers).get('Idempotency-Key')).toBe('archive-attempt-1')
    expect(JSON.parse(String(requests[0]!.init.body))).toEqual({ version: 1 })

    await expect(client.archiveAsset(assetId, 999, 'stale-attempt')).rejects.toEqual(
      expect.objectContaining({ code: 'ASSET_VERSION_CONFLICT', status: 409 }),
    )
  })

  it('keeps archiveAsset as a compatibility alias for deleteAsset', async () => {
    const fetchImpl = vi.fn(async () => json(asset(assetId, 'ARCHIVED')))
    const client = createAssetClient({ apiBaseUrl, fetchImpl })

    await client.archiveAsset(assetId, 1, 'archive-alias')

    expect(fetchImpl).toHaveBeenCalledWith(`${apiBaseUrl}/assets/${assetId}`, expect.objectContaining({
      method: 'DELETE', body: JSON.stringify({ version: 1 }),
    }))
  })

  it('requires a non-empty idempotency key before issuing an archive request', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const client = createAssetClient({ apiBaseUrl, fetchImpl })

    await expect(client.archiveAsset(assetId, 1, '   ')).rejects.toBeInstanceOf(AssetClientError)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('restores an archived asset with an idempotency key and its current version', async () => {
    const requests: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      requests.push({ url: String(input), init })
      return json(asset(assetId, 'APPROVED'))
    })
    const client = createAssetClient({ apiBaseUrl, fetchImpl })

    const restored = await client.restoreAsset(assetId, 2, 'restore-attempt-1')

    expect(restored).toMatchObject({ status: 'APPROVED' })
    expect(requests[0]!.url).toBe(`${apiBaseUrl}/assets/${assetId}/restore`)
    expect(requests[0]!.init.method).toBe('POST')
    expect(new Headers(requests[0]!.init.headers).get('Idempotency-Key')).toBe('restore-attempt-1')
    expect(JSON.parse(String(requests[0]!.init.body))).toEqual({ version: 2 })
  })

  it('surfaces the server error code and HTTP status verbatim on failure', async () => {
    const fetchImpl = vi.fn(async () => json({ code: 'FORBIDDEN' }, 403))
    const client = createAssetClient({ apiBaseUrl, fetchImpl })

    await expect(client.listAssets()).rejects.toEqual(
      expect.objectContaining({ code: 'FORBIDDEN', status: 403 }),
    )
  })

  it('lists version history for an asset', async () => {
    const fetchImpl = vi.fn(async () => json({
      items: [{
        id: '33333333-3333-4333-8333-333333333333',
        versionNumber: 1,
        title: 'v1',
        body: 'hello',
        language: null,
        channel: null,
        market: null,
        targetRole: null,
        mimeType: null,
        size: null,
        sha256: null,
        durationMs: null,
        width: null,
        height: null,
        generationRecordId: null,
        generationTruth: null,
        createdAt: now,
      }],
      nextCursor: null,
    }))
    const client = createAssetClient({ apiBaseUrl, fetchImpl })

    await expect(client.listAssetVersions(assetId)).resolves.toMatchObject({
      items: [{ versionNumber: 1, title: 'v1' }],
    })
  })

  it('persists folder create, rename, archive, and asset moves with optimistic versions', async () => {
    const requests: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      requests.push({ url: String(input), init })
      const method = init.method ?? 'GET'
      if (method === 'GET') return json({ items: [folder(1)], nextCursor: null })
      if (String(input).endsWith(`/assets/${assetId}`)) return json({ ...asset(assetId, 'DRAFT'), folderId })
      return json(folder(method === 'POST' ? 1 : 2))
    })
    const client = createAssetClient({ apiBaseUrl, fetchImpl })

    await expect(client.listFolders()).resolves.toMatchObject({ items: [{ id: folderId, version: 1 }] })
    await client.createFolder('Q1 德国', 'folder-create')
    await client.updateFolder(folderId, { version: 1, name: 'Q2 德国' }, 'folder-rename')
    await client.archiveFolder(folderId, 2, 'folder-archive')
    await client.updateAssetFolder(assetId, 1, folderId, 'asset-move')

    expect(requests.map(({ url }) => url)).toEqual([
      `${apiBaseUrl}/asset-folders?limit=100&parentId=null`,
      `${apiBaseUrl}/asset-folders`,
      `${apiBaseUrl}/asset-folders/${folderId}`,
      `${apiBaseUrl}/asset-folders/${folderId}`,
      `${apiBaseUrl}/assets/${assetId}`,
    ])
    expect(requests.slice(1).map(({ init }) => init.method)).toEqual(['POST', 'PATCH', 'DELETE', 'PATCH'])
    expect(JSON.parse(String(requests[2]!.init.body))).toEqual({ version: 1, name: 'Q2 德国' })
    expect(JSON.parse(String(requests[3]!.init.body))).toEqual({ version: 2 })
    expect(JSON.parse(String(requests[4]!.init.body))).toEqual({ version: 1, folderId })
    expect(requests.slice(1).every(({ init }) => Boolean(new Headers(init.headers).get('Idempotency-Key')))).toBe(true)
  })

  it('paginates every root folder and rejects a repeated cursor', async () => {
    const urls: string[] = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input); urls.push(url)
      if (url.includes('cursor=next')) return json({ items: [{ ...folder(1), id: '77777777-7777-4777-8777-777777777777' }], nextCursor: null })
      return json({ items: [folder(1)], nextCursor: 'next' })
    })
    const client = createAssetClient({ apiBaseUrl, fetchImpl })
    await expect(client.listFolders()).resolves.toMatchObject({ items: [expect.any(Object), expect.any(Object)], nextCursor: null })
    expect(urls).toEqual([
      `${apiBaseUrl}/asset-folders?limit=100&parentId=null`,
      `${apiBaseUrl}/asset-folders?limit=100&parentId=null&cursor=next`,
    ])

    fetchImpl.mockImplementation(async () => json({ items: [], nextCursor: 'same' }))
    await expect(client.listFolders()).rejects.toMatchObject({ code: 'REPEATED_CURSOR' })
  })
})

function asset(id: string, status: 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'ARCHIVED') {
  return {
    id,
    folderId: null,
    productId,
    kind: 'COPY',
    status,
    version: 1,
    ...(status === 'ARCHIVED'
      ? { archivedAt: now, archivedById: '55555555-5555-4555-8555-555555555555', archivedFromStatus: 'APPROVED' }
      : {}),
    currentVersion: {
      id: '44444444-4444-4444-8444-444444444444',
      versionNumber: 1,
      title: '资产标题',
      body: 'line one\nline two',
      language: 'zh',
      channel: 'EMAIL',
      market: '德国',
      targetRole: null,
      mimeType: null,
      size: null,
      sha256: null,
      durationMs: null,
      width: null,
      height: null,
      generationRecordId: null,
      generationTruth: null,
      createdAt: now,
    },
    createdAt: now,
    updatedAt: now,
  }
}

function folder(version: number) {
  return {
    id: folderId,
    parentId: null,
    name: 'Q1 德国',
    status: version === 2 ? 'ARCHIVED' : 'ACTIVE',
    version,
    createdAt: now,
    updatedAt: now,
  }
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
