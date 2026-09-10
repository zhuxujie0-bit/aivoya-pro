import { describe, expect, it, vi } from 'vitest'
import {
  PRODUCT_PARSE_ENTITLEMENT_KEY,
  TEST_JOB_ENTITLEMENT_KEY,
  productParsePeriodKey,
} from '@aivoya/database'

import type { AuthContext } from '../auth/auth-context.js'
import { productEvidenceParseRequestSchema, ProductsService } from './products.service.js'

const auth: AuthContext = {
  actorId: '11111111-1111-4111-8111-111111111111',
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  membershipId: '22222222-2222-4222-8222-222222222222',
  sessionId: '33333333-3333-4333-8333-333333333333',
  permissions: ['product.read', 'product.manage'],
}

const productId = '44444444-4444-4444-8444-444444444444'
const productFileId = '55555555-5555-4555-8555-555555555555'
const jobId = '66666666-6666-4666-8666-666666666666'
const parseJobId = '77777777-7777-4777-8777-777777777777'

function serviceWith(dependencies: {
  productJobs?: {
    createEvidencePreparationJob: ReturnType<typeof vi.fn>
    listParseJobs?: ReturnType<typeof vi.fn>
  }
  quota?: { reserveFromCandidates: ReturnType<typeof vi.fn> }
  audit?: { append: ReturnType<typeof vi.fn> }
  storage?: { headObject: ReturnType<typeof vi.fn>; getObject: ReturnType<typeof vi.fn> }
  runTransaction?: ReturnType<typeof vi.fn>
}) {
  const tx = {}
  const idempotency = {
    execute: vi.fn(async (_input: unknown, handler: (transaction: unknown) => Promise<unknown>) => ({
      ...(await handler(tx) as object),
      replayed: false,
    })),
  }
  const productJobs = dependencies.productJobs ?? { createEvidencePreparationJob: vi.fn() }
  const quota = dependencies.quota ?? { reserveFromCandidates: vi.fn(async () => undefined) }
  const audit = dependencies.audit ?? { append: vi.fn(async () => undefined) }
  const storage = dependencies.storage ?? { headObject: vi.fn(), getObject: vi.fn() }
  const runTransaction = dependencies.runTransaction ?? vi.fn(async (_context: unknown, callback: (value: unknown) => Promise<unknown>) => callback(tx))
  return {
    service: new ProductsService(
      { get: vi.fn(), attachFile: vi.fn(), create: vi.fn(), list: vi.fn(), update: vi.fn(), archive: vi.fn(), listFiles: vi.fn() } as never,
      idempotency as never,
      audit as never,
      productJobs as never,
      quota as never,
      { reliability: { jobAttempts: 3 }, storage: { parseQueueStalledAfterMs: 90_000 } } as never,
      {},
      storage as never,
      runTransaction as never,
    ),
    idempotency,
    productJobs,
    quota,
    audit,
  }
}

describe('ProductsService product evidence trigger', () => {
  it('accepts only OCR/VISION supplemental profiles and a known reason code', () => {
    expect(productEvidenceParseRequestSchema.parse({})).toEqual({
      supplementalProfiles: [],
      reasonCode: 'INITIAL_UPLOAD',
    })
    expect(productEvidenceParseRequestSchema.safeParse({ supplementalProfiles: ['TEXT'] }).success).toBe(false)
    expect(productEvidenceParseRequestSchema.safeParse({ supplementalProfiles: ['OCR', 'OCR'] }).success).toBe(false)
    expect(productEvidenceParseRequestSchema.safeParse({ reasonCode: 'provider/model/arbitrary' }).success).toBe(false)
    expect(productEvidenceParseRequestSchema.safeParse({ tenantId: auth.tenantId }).success).toBe(false)
  })

  it('creates a V2 upload request by default that allows automatic OCR and vision', async () => {
    const createEvidencePreparationJob = vi.fn(async (_tx: unknown, _input: unknown, beforeCreate: () => Promise<void>) => {
      await beforeCreate()
      return {
        created: true,
        parseJob: { id: parseJobId },
        job: { id: jobId },
      }
    })
    const reserve = vi.fn(async () => undefined)
    const audit = { append: vi.fn(async () => undefined) }
    const { service } = serviceWith({ productJobs: { createEvidencePreparationJob }, quota: { reserveFromCandidates: reserve }, audit })

    await expect(service.parse(auth, 'request-1', 'parse-key', productId, productFileId)).resolves.toMatchObject({
      statusCode: 202,
      body: { jobId, status: 'ACCEPTED' },
    })

    expect(createEvidencePreparationJob).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      jobId: 'd97acc15-83ce-5e42-a8e5-d0c64aa1473e',
      parseJobId: 'e039fd4f-d78e-543c-9a40-1708fb6c505b',
      tenantId: auth.tenantId,
      productId,
      productFileId,
      profiles: ['METADATA', 'OCR', 'TABLE', 'TEXT', 'VISION'],
    }), expect.any(Function))
    expect(reserve).toHaveBeenCalledOnce()
    expect(reserve).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      candidates: [
        { entitlementKey: PRODUCT_PARSE_ENTITLEMENT_KEY, periodKey: productParsePeriodKey() },
        { entitlementKey: TEST_JOB_ENTITLEMENT_KEY, periodKey: productParsePeriodKey() },
      ],
      amount: 1n,
      operationKey: expect.stringMatching(/^job:.*:g0:reserve$/u),
    })
    expect(audit.append).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({
      action: 'PRODUCT_EVIDENCE_ACCEPTED',
    }))
  })

  it('passes only allowlisted supplemental profiles and the enum reason code to V2', async () => {
    const createEvidencePreparationJob = vi.fn(async () => ({
      created: true,
      parseJob: { id: parseJobId },
      job: { id: jobId },
    }))
    const { service } = serviceWith({ productJobs: { createEvidencePreparationJob } })

    await service.parse(auth, 'request-2', 'parse-key-2', productId, productFileId, {
      supplementalProfiles: ['OCR', 'VISION'],
      reasonCode: 'USER_REQUESTED',
    })

    expect(createEvidencePreparationJob).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      profiles: ['METADATA', 'OCR', 'TABLE', 'TEXT', 'VISION'],
    }), expect.any(Function))
  })

  it('gives a secondary OCR/VISION request a distinct request version so it cannot replay upload evidence', async () => {
    const createEvidencePreparationJob = vi.fn()
      .mockResolvedValueOnce({ created: true, parseJob: { id: parseJobId }, job: { id: jobId } })
      .mockResolvedValueOnce({ created: true, parseJob: { id: '88888888-8888-4888-8888-888888888888' }, job: { id: '99999999-9999-4999-8999-999999999999' } })
    const { service } = serviceWith({ productJobs: { createEvidencePreparationJob } })

    await service.parse(auth, 'request-3', 'parse-key-3', productId, productFileId)
    await service.parse(auth, 'request-4', 'parse-key-4', productId, productFileId, {
      supplementalProfiles: ['OCR', 'VISION'], reasonCode: 'USER_REQUESTED',
    })

    const firstInput = createEvidencePreparationJob.mock.calls[0]?.[1]
    const secondInput = createEvidencePreparationJob.mock.calls[1]?.[1]
    expect(secondInput).toEqual(expect.objectContaining({
      profiles: ['METADATA', 'OCR', 'TABLE', 'TEXT', 'VISION'],
    }))
    expect(secondInput.modelVersion).not.toBe(firstInput.modelVersion)
    expect(secondInput.promptVersion).not.toBe(firstInput.promptVersion)
  })

  it('reads a referenced derived image only for the current tenant/product parse job', async () => {
    const assetSha256 = 'a'.repeat(64)
    const bytes = Uint8Array.of(0xff, 0xd8, 0xff)
    const storage = {
      headObject: vi.fn(async () => ({ contentType: 'image/jpeg', size: BigInt(bytes.byteLength) })),
      getObject: vi.fn(async () => new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(bytes); controller.close() },
      })),
    }
    const runTransaction = vi.fn(async (_context: unknown, callback: (tx: unknown) => Promise<unknown>) => callback({
      parseJob: { findFirst: vi.fn(async () => ({
        id: parseJobId,
        tenantId: auth.tenantId,
        productId,
        resultSnapshot: {
          parseJobId,
          tenantId: auth.tenantId,
          productId,
          sourceFileSha256: 'b'.repeat(64),
          blocks: [{ category: 'ASSET_REFERENCE', locator: { type: 'PAGE', pageNumber: 1 }, method: `derived-asset;assetSha256=${assetSha256}` }],
        },
      })) },
    }))
    const { service } = serviceWith({ storage, runTransaction })

    await expect(service.getEvidenceAsset(auth, 'request-asset', productId, jobId, assetSha256, new AbortController().signal))
      .resolves.toEqual({ bytes, contentType: 'image/jpeg' })
    expect(storage.headObject).toHaveBeenCalledWith(expect.objectContaining({ key: expect.stringContaining(assetSha256) }), expect.objectContaining({ tenantId: auth.tenantId }))
    expect(storage.getObject).toHaveBeenCalledOnce()
  })

  it('does not read storage when the snapshot does not reference the requested SHA', async () => {
    const storage = { headObject: vi.fn(), getObject: vi.fn() }
    const runTransaction = vi.fn(async (_context: unknown, callback: (tx: unknown) => Promise<unknown>) => callback({
      parseJob: { findFirst: vi.fn(async () => ({
        id: parseJobId, tenantId: auth.tenantId, productId,
        resultSnapshot: { parseJobId, tenantId: auth.tenantId, productId, blocks: [] },
      })) },
    }))
    const { service } = serviceWith({ storage, runTransaction })

    await expect(service.getEvidenceAsset(auth, 'request-asset-2', productId, jobId, 'c'.repeat(64), new AbortController().signal))
      .rejects.toMatchObject({ response: { code: 'PRODUCT_EVIDENCE_ASSET_NOT_FOUND' }, status: 404 })
    expect(storage.headObject).not.toHaveBeenCalled()
    expect(storage.getObject).not.toHaveBeenCalled()
  })
})

describe('ProductsService parse-job failure contract', () => {
  const baseJob = {
    id: jobId,
    type: 'product.prepare-evidence.v2',
    generation: 0,
    attemptCount: 1,
    progress: 0,
    result: null,
    createdAt: new Date('2026-09-03T08:00:00.000Z'),
    updatedAt: new Date('2026-09-03T08:00:00.000Z'),
  }

  it('passes through the durable completed-image checkpoint for a running job', async () => {
    const listParseJobs = vi.fn(async () => ({
      items: [{ productFileId, resultSnapshot: null, imageProgress: { completed: 17, total: 69 }, backgroundJob: {
        ...baseJob, status: 'RUNNING', errorCode: null,
      } }],
      nextCursor: null,
    }))
    const { service } = serviceWith({
      productJobs: { createEvidencePreparationJob: vi.fn(), listParseJobs },
    })

    const result = await service.listParseJobs(auth, 'request-image-progress', productId, { limit: 100 })

    expect(result.items[0]).toMatchObject({
      status: 'RUNNING',
      imageProgress: { completed: 17, total: 69 },
    })
  })

  it('marks ACCEPTED/QUEUED jobs stale at the configured threshold without leaking a worker value', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-03T08:01:30.000Z'))
    try {
      const listParseJobs = vi.fn(async () => ({
        items: [{ productFileId, resultSnapshot: null, backgroundJob: {
          ...baseJob, status: 'QUEUED', errorCode: 'redis://secret-worker/queue',
        } }],
        nextCursor: null,
      }))
      const { service } = serviceWith({
        productJobs: { createEvidencePreparationJob: vi.fn(), listParseJobs },
      })

      const result = await service.listParseJobs(auth, 'request-stalled', productId, { limit: 100 })

      expect(result.items[0]).toMatchObject({
        status: 'QUEUED',
        errorCode: 'PRODUCT_PARSE_QUEUE_STALLED',
        result: { failureReason: 'WORKER_UNAVAILABLE' },
      })
      expect(JSON.stringify(result)).not.toContain('secret-worker')
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['LLM_TIMEOUT', 'TIMEOUT'],
    ['PRODUCT_PARSE_SOURCE_INVALID', 'INPUT_INVALID'],
    ['PROVIDER_RATE_LIMITED', 'PROVIDER_UNAVAILABLE'],
    ['JOB_RESULT_TYPE_MISMATCH', 'OUTPUT_INVALID'],
    ['WORKER_HEARTBEAT_EXPIRED', 'WORKER_UNAVAILABLE'],
    ['contains /srv/private/path', 'UNKNOWN'],
  ] as const)('normalizes terminal worker failure %s to PRODUCT_PARSE_FAILED/%s', async (rawCode, failureReason) => {
    const listParseJobs = vi.fn(async () => ({
      items: [{ productFileId, resultSnapshot: null, backgroundJob: {
        ...baseJob, status: 'DEAD', errorCode: rawCode,
      } }],
      nextCursor: null,
    }))
    const { service } = serviceWith({
      productJobs: { createEvidencePreparationJob: vi.fn(), listParseJobs },
    })

    const result = await service.listParseJobs(auth, 'request-failed', productId, { limit: 100 })

    expect(result.items[0]).toMatchObject({
      errorCode: 'PRODUCT_PARSE_FAILED',
      result: { failureReason },
    })
    expect(JSON.stringify(result)).not.toContain(rawCode)
  })
})
