import { describe, expect, it, vi } from 'vitest'

import { createApiClient } from './client.js'
import { createPhaseOneClient } from './index.js'

const ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'
const THIRD_ID = '33333333-3333-4333-8333-333333333333'
const NOW = '2026-07-22T12:00:00.000Z'
const SHA256 = 'a'.repeat(64)

function product(overrides: Record<string, unknown> = {}) {
  return {
    id: ID,
    name: 'Precision Gear',
    description: null,
    status: 'ACTIVE',
    knowledgePointCount: 0,
    sourceFileCount: 0,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

function knowledgeCommand(overrides: Record<string, unknown> = {}) {
  return {
    id: ID,
    productId: OTHER_ID,
    status: 'ACTIVE',
    version: 2,
    currentVersionId: THIRD_ID,
    currentVersionNumber: 2,
    ...overrides,
  }
}

describe('createPhaseOneClient', () => {
  it('creates, signs multipart parts, completes, reads, and aborts uploads on exact routes', async () => {
    const responses = [
      { uploadId: ID, partSize: '5242880', partCount: 2, expiresAt: NOW },
      { parts: [{ partNumber: 2, url: 'https://storage.test/part-2', expiresAt: NOW }] },
      {
        id: ID,
        originalName: 'manual.pdf',
        declaredMimeType: 'application/pdf',
        detectedMimeType: 'application/pdf',
        declaredSize: '10',
        verifiedSize: '10',
        sha256: SHA256,
        status: 'COMPLETED',
        partSize: '5242880',
        partCount: 1,
        expiresAt: NOW,
        completedAt: NOW,
        createdAt: NOW,
      },
      {
        id: ID,
        originalName: 'manual.pdf',
        declaredMimeType: 'application/pdf',
        detectedMimeType: 'application/pdf',
        declaredSize: '10',
        verifiedSize: '10',
        sha256: SHA256,
        status: 'COMPLETED',
        partSize: '5242880',
        partCount: 1,
        expiresAt: NOW,
        completedAt: NOW,
        createdAt: NOW,
      },
    ]
    const fetchImpl = vi.fn(async () => {
      const body = responses.shift()
      return body === undefined ? new Response(null, { status: 204 }) : Response.json(body)
    })
    const client = createPhaseOneClient(createApiClient({ baseUrl: 'https://api.test/api/v1', fetchImpl }))

    await client.uploads.create({ originalName: 'manual.pdf', declaredMimeType: 'application/pdf', size: '10' }, {
      idempotencyKey: 'create-upload',
    })
    await client.uploads.signParts(ID, { partNumbers: [2] })
    await client.uploads.complete(ID, { parts: [{ partNumber: 2, etag: 'etag-2' }] }, {
      idempotencyKey: 'complete-upload',
    })
    await client.uploads.get(ID)
    await client.uploads.abort(ID, { idempotencyKey: 'abort-upload' })

    expect(fetchImpl.mock.calls.map(([url, init]) => [url, init?.method, init?.headers, init?.body])).toEqual([
      ['https://api.test/api/v1/uploads', 'POST', expect.objectContaining({ 'Idempotency-Key': 'create-upload' }), JSON.stringify({ originalName: 'manual.pdf', declaredMimeType: 'application/pdf', size: '10' })],
      [`https://api.test/api/v1/uploads/${ID}/parts`, 'POST', { Accept: 'application/json', 'Content-Type': 'application/json' }, JSON.stringify({ partNumbers: [2] })],
      [`https://api.test/api/v1/uploads/${ID}/complete`, 'POST', expect.objectContaining({ 'Idempotency-Key': 'complete-upload' }), JSON.stringify({ parts: [{ partNumber: 2, etag: 'etag-2' }] })],
      [`https://api.test/api/v1/uploads/${ID}`, 'GET', { Accept: 'application/json' }, undefined],
      [`https://api.test/api/v1/uploads/${ID}`, 'DELETE', expect.objectContaining({ 'Idempotency-Key': 'abort-upload' }), undefined],
    ])
  })

  it('encodes product cursors, never serializes undefined query values, and sends optimistic command bodies', async () => {
    const responses = [
      { items: [product()], nextCursor: null },
      product({ version: 2, name: 'Gear V2' }),
      product({ status: 'ARCHIVED', version: 3 }),
    ]
    const fetchImpl = vi.fn(async () => Response.json(responses.shift()))
    const client = createPhaseOneClient(createApiClient({ baseUrl: 'https://api.test/api/v1', fetchImpl }))

    await client.products.list({ limit: 25, cursor: 'after + slash/中文' })
    await client.products.update(ID, { version: 1, name: 'Gear V2' }, { idempotencyKey: 'update-product' })
    await client.products.archive(ID, { idempotencyKey: 'archive-product' })

    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://api.test/api/v1/products?limit=25&cursor=after+%2B+slash%2F%E4%B8%AD%E6%96%87')
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(`https://api.test/api/v1/products/${ID}`)
    expect(fetchImpl.mock.calls[1]?.[1]).toMatchObject({
      method: 'PATCH',
      body: JSON.stringify({ version: 1, name: 'Gear V2' }),
      headers: expect.objectContaining({ 'Idempotency-Key': 'update-product' }),
    })
    expect(fetchImpl.mock.calls[2]?.[1]).toMatchObject({ method: 'DELETE' })
  })

  it('exposes product file, parse, and job routes with contract validation', async () => {
    const file = {
      id: OTHER_ID,
      productId: ID,
      originalName: 'manual.pdf',
      mimeType: 'application/pdf',
      size: '10',
      sha256: SHA256,
      kind: 'DOCUMENT',
      status: 'READY',
      createdAt: NOW,
    }
    const job = {
      id: THIRD_ID,
      type: 'product.parse.v1',
      status: 'ACCEPTED',
      generation: 0,
      attempts: 0,
      progress: 0,
      result: null,
      errorCode: null,
      createdAt: NOW,
      updatedAt: NOW,
    }
    const responses = [file, { items: [file], nextCursor: null }, { ...file, status: 'DELETED' }, { jobId: THIRD_ID, status: 'ACCEPTED' }, { items: [{ ...job, productFileId: OTHER_ID }], nextCursor: null }, job]
    const fetchImpl = vi.fn(async () => Response.json(responses.shift()))
    const client = createPhaseOneClient(createApiClient({ baseUrl: 'https://api.test/api/v1', fetchImpl }))

    await client.products.attachFile(ID, { uploadId: OTHER_ID }, { idempotencyKey: 'attach-file' })
    await client.products.listFiles(ID, { limit: 10 })
    await client.products.removeFile(ID, OTHER_ID, { idempotencyKey: 'remove-file' })
    await client.products.parseFile(ID, OTHER_ID, { idempotencyKey: 'parse-file' })
    await client.products.listParseJobs(ID, { cursor: 'next', limit: undefined })
    await client.jobs.get(THIRD_ID)

    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      `https://api.test/api/v1/products/${ID}/files`,
      `https://api.test/api/v1/products/${ID}/files?limit=10`,
      `https://api.test/api/v1/products/${ID}/files/${OTHER_ID}`,
      `https://api.test/api/v1/products/${ID}/files/${OTHER_ID}/parse`,
      `https://api.test/api/v1/products/${ID}/parse-jobs?cursor=next`,
      `https://api.test/api/v1/jobs/${THIRD_ID}`,
    ])
  })

  it('submits V2 evidence profiles and reason code as a strict parse request body', async () => {
    const responses = [{ jobId: THIRD_ID, status: 'ACCEPTED' }]
    const fetchImpl = vi.fn(async () => Response.json(responses.shift()))
    const client = createPhaseOneClient(createApiClient({ baseUrl: 'https://api.test/api/v1', fetchImpl }))

    await client.products.parseFile(ID, OTHER_ID, {
      supplementalProfiles: ['OCR', 'VISION'],
      reasonCode: 'USER_REQUESTED',
    }, { idempotencyKey: 'parse-v2' })

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`https://api.test/api/v1/products/${ID}/files/${OTHER_ID}/parse`)
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ supplementalProfiles: ['OCR', 'VISION'], reasonCode: 'USER_REQUESTED' }),
      headers: expect.objectContaining({ 'Idempotency-Key': 'parse-v2' }),
    })
  })

  it('sends knowledge optimistic bodies, boolean filters, and idempotency keys on command routes only', async () => {
    const responses = [
      { items: [], nextCursor: null },
      knowledgeCommand(),
      knowledgeCommand({ status: 'DOUBTED', version: 3 }),
      knowledgeCommand({ status: 'DELETED', version: 4 }),
      knowledgeCommand({ version: 5 }),
      knowledgeCommand({ version: 6, currentVersionNumber: 1 }),
    ]
    const fetchImpl = vi.fn(async () => Response.json(responses.shift()))
    const client = createPhaseOneClient(createApiClient({ baseUrl: 'https://api.test/api/v1', fetchImpl }))

    await client.knowledge.list(OTHER_ID, { includeDoubted: true, includeDeleted: false, cursor: undefined })
    await client.knowledge.revise(ID, { version: 1, title: 'Title', body: 'Body', evidenceIds: [] }, { idempotencyKey: 'revise' })
    await client.knowledge.doubt(ID, { version: 2 }, { idempotencyKey: 'doubt' })
    await client.knowledge.delete(ID, { version: 3 }, { idempotencyKey: 'delete' })
    await client.knowledge.restore(ID, { version: 4 }, { idempotencyKey: 'restore' })
    await client.knowledge.rollback(ID, { version: 5, targetVersionId: THIRD_ID }, { idempotencyKey: 'rollback' })

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`https://api.test/api/v1/products/${OTHER_ID}/knowledge?includeDoubted=true&includeDeleted=false`)
    expect(fetchImpl.mock.calls.slice(1).map(([url, init]) => [url, init?.method, init?.body, (init?.headers as Record<string, string>)['Idempotency-Key']])).toEqual([
      [`https://api.test/api/v1/knowledge/${ID}`, 'PATCH', JSON.stringify({ version: 1, title: 'Title', body: 'Body', evidenceIds: [] }), 'revise'],
      [`https://api.test/api/v1/knowledge/${ID}/doubt`, 'POST', JSON.stringify({ version: 2 }), 'doubt'],
      [`https://api.test/api/v1/knowledge/${ID}`, 'DELETE', JSON.stringify({ version: 3 }), 'delete'],
      [`https://api.test/api/v1/knowledge/${ID}/restore`, 'POST', JSON.stringify({ version: 4 }), 'restore'],
      [`https://api.test/api/v1/knowledge/${ID}/rollback`, 'POST', JSON.stringify({ version: 5, targetVersionId: THIRD_ID }), 'rollback'],
    ])
  })

  it('uses exact asset, folder, and generation routes', async () => {
    const version = {
      id: OTHER_ID,
      versionNumber: 1,
      title: 'Email',
      body: 'Hello',
      language: 'en',
      channel: 'EMAIL',
      market: 'DE',
      targetRole: 'Buyer',
      mimeType: null,
      size: null,
      sha256: null,
      durationMs: null,
      width: null,
      height: null,
      generationRecordId: null,
      generationTruth: null,
      createdAt: NOW,
    }
    const asset = { id: ID, folderId: null, productId: THIRD_ID, kind: 'COPY', status: 'DRAFT', version: 1, currentVersion: version, createdAt: NOW, updatedAt: NOW }
    const folder = { id: ID, parentId: null, name: 'Campaigns', status: 'ACTIVE', version: 1, createdAt: NOW, updatedAt: NOW }
    const responses = [
      { items: [folder], nextCursor: null },
      folder,
      { ...folder, name: 'Campaigns 2026', version: 2 },
      { ...folder, status: 'ARCHIVED', version: 3 },
      { items: [asset], nextCursor: null },
      asset,
      asset,
      asset,
      { items: [version], nextCursor: null },
      asset,
      { ...asset, status: 'ARCHIVED', version: 3, archivedAt: NOW, archivedById: OTHER_ID, archivedFromStatus: 'APPROVED' },
      { ...asset, status: 'APPROVED', version: 4 },
      { url: 'https://storage.test/download', expiresAt: NOW },
      { jobId: OTHER_ID, status: 'ACCEPTED' },
    ]
    const fetchImpl = vi.fn(async () => Response.json(responses.shift()))
    const client = createPhaseOneClient(createApiClient({ baseUrl: 'https://api.test/api/v1', fetchImpl }))

    await client.assets.listFolders({ limit: 20 })
    await client.assets.createFolder({ name: 'Campaigns' }, { idempotencyKey: 'folder-create' })
    await client.assets.updateFolder(ID, { version: 1, name: 'Campaigns 2026' }, { idempotencyKey: 'folder-update' })
    await client.assets.archiveFolder(ID, { version: 2 }, { idempotencyKey: 'folder-archive' })
    await client.assets.list({ cursor: 'asset-cursor', folderId: null, kind: 'COPY', status: undefined })
    await client.assets.create({ kind: 'COPY', productId: THIRD_ID, title: 'Email', body: 'Hello' }, { idempotencyKey: 'asset-create' })
    await client.assets.get(ID)
    await client.assets.update(ID, { version: 1, title: 'Email v2' }, { idempotencyKey: 'asset-update' })
    await client.assets.listVersions(ID, { limit: 10 })
    await client.assets.approve(ID, { version: 2 }, { idempotencyKey: 'asset-approve' })
    await client.assets.archive(ID, { version: 2 }, { idempotencyKey: 'asset-archive' })
    await client.assets.restore(ID, { version: 3 }, { idempotencyKey: 'asset-restore' })
    await client.assets.download(ID)
    await client.generation.generateText({
      productId: THIRD_ID,
      purpose: 'EMAIL',
      channel: 'EMAIL',
      market: 'DE',
      language: 'en',
      targetRole: 'Buyer',
      tone: 'Professional',
    }, { idempotencyKey: 'generate-text' })

    expect(fetchImpl.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ['https://api.test/api/v1/asset-folders?limit=20', 'GET'],
      ['https://api.test/api/v1/asset-folders', 'POST'],
      [`https://api.test/api/v1/asset-folders/${ID}`, 'PATCH'],
      [`https://api.test/api/v1/asset-folders/${ID}`, 'DELETE'],
      ['https://api.test/api/v1/assets?cursor=asset-cursor&folderId=null&kind=COPY', 'GET'],
      ['https://api.test/api/v1/assets', 'POST'],
      [`https://api.test/api/v1/assets/${ID}`, 'GET'],
      [`https://api.test/api/v1/assets/${ID}`, 'PATCH'],
      [`https://api.test/api/v1/assets/${ID}/versions?limit=10`, 'GET'],
      [`https://api.test/api/v1/assets/${ID}/approve`, 'POST'],
      [`https://api.test/api/v1/assets/${ID}`, 'DELETE'],
      [`https://api.test/api/v1/assets/${ID}/restore`, 'POST'],
      [`https://api.test/api/v1/assets/${ID}/download`, 'GET'],
      ['https://api.test/api/v1/content/generate-text', 'POST'],
    ])
    const restoreInit = fetchImpl.mock.calls[11]?.[1]
    expect(JSON.parse(String(restoreInit?.body))).toEqual({ version: 3 })
    expect(new Headers(restoreInit?.headers).get('Idempotency-Key')).toBe('asset-restore')
  })

  it('forwards abort and timeout controls through domain methods', async () => {
    vi.useFakeTimers()
    try {
      const external = new AbortController()
      const signals: AbortSignal[] = []
      const fetchImpl = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
        signals.push(init?.signal as AbortSignal)
        if (signals.length === 1) resolve(Response.json(product()))
        else init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
      }))
      const client = createPhaseOneClient(createApiClient({ baseUrl: 'https://api.test/api/v1', fetchImpl }))

      await client.products.get(ID, { signal: external.signal })
      const timed = client.jobs.get(ID, { timeoutMs: 15 })
      const rejection = expect(timed).rejects.toBeDefined()
      await vi.advanceTimersByTimeAsync(15)
      await rejection

      expect(signals[0]).toBe(external.signal)
      expect(signals[1]?.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects a domain response that does not match the public contract', async () => {
    const client = createPhaseOneClient(createApiClient({
      baseUrl: 'https://api.test/api/v1',
      fetchImpl: async () => Response.json({ id: ID, unexpected: true }),
    }))

    await expect(client.products.get(ID)).rejects.toThrow(/response schema mismatch/)
  })

  it('marks parse-job reads as no-store so progress cannot come from an HTTP cache', async () => {
    const job = {
      id: THIRD_ID, type: 'product.parse.v1', productFileId: OTHER_ID, status: 'RUNNING',
      generation: 0, attempts: 1, progress: 17, errorCode: null,
      createdAt: NOW, updatedAt: NOW, result: null,
    }
    const fetchImpl = vi.fn(async () => Response.json({ items: [job], nextCursor: null }))
    const client = createPhaseOneClient(createApiClient({ baseUrl: 'https://api.test/api/v1', fetchImpl }))

    await client.products.listParseJobs(ID)
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ cache: 'no-store' })
  })
})
