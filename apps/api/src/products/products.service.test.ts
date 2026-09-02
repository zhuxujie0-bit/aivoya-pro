import { describe, expect, it, vi } from 'vitest'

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
  productJobs?: { createEvidencePreparationJob: ReturnType<typeof vi.fn> }
  quota?: { reserve: ReturnType<typeof vi.fn> }
  audit?: { append: ReturnType<typeof vi.fn> }
}) {
  const tx = {}
  const idempotency = {
    execute: vi.fn(async (_input: unknown, handler: (transaction: unknown) => Promise<unknown>) => ({
      ...(await handler(tx) as object),
      replayed: false,
    })),
  }
  const productJobs = dependencies.productJobs ?? { createEvidencePreparationJob: vi.fn() }
  const quota = dependencies.quota ?? { reserve: vi.fn(async () => undefined) }
  const audit = dependencies.audit ?? { append: vi.fn(async () => undefined) }
  return {
    service: new ProductsService(
      { get: vi.fn(), attachFile: vi.fn(), create: vi.fn(), list: vi.fn(), update: vi.fn(), archive: vi.fn(), listFiles: vi.fn() } as never,
      idempotency as never,
      audit as never,
      productJobs as never,
      quota as never,
      { reliability: { jobAttempts: 3 } } as never,
      {},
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

  it('creates a V2 baseline request by default and does not ask for OCR or vision', async () => {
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
    const { service } = serviceWith({ productJobs: { createEvidencePreparationJob }, quota: { reserve }, audit })

    await expect(service.parse(auth, 'request-1', 'parse-key', productId, productFileId)).resolves.toMatchObject({
      statusCode: 202,
      body: { jobId, status: 'ACCEPTED' },
    })

    expect(createEvidencePreparationJob).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      jobId: '7936d459-c646-5ebf-82f9-b469c7773b54',
      parseJobId: '9cf3b66b-f8f8-5a74-b3b4-57b57f0d14b0',
      tenantId: auth.tenantId,
      productId,
      productFileId,
      profiles: ['METADATA', 'TABLE', 'TEXT'],
    }), expect.any(Function))
    expect(reserve).toHaveBeenCalledOnce()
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
})
