import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { describe, expect, it } from 'vitest'

import type { AuthContext } from '../auth/auth-context.js'
import {
  ContentAssetWorkflowError,
  InMemoryContentAssetWorkflow,
  UnavailableContentAssetWorkflow,
  type ContentAssetWorkflowContext,
} from './content-asset-workflow.port.js'
import { ContentAssetsService } from './content-assets.service.js'

const authA: AuthContext = {
  actorId: '11111111-1111-4111-8111-111111111111',
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  membershipId: '22222222-2222-4222-8222-222222222222',
  sessionId: '33333333-3333-4333-8333-333333333333',
  permissions: ['content.manage'],
}

const authB: AuthContext = {
  ...authA,
  actorId: '44444444-4444-4444-8444-444444444444',
  tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
}

const productId = '77777777-7777-4777-8777-777777777770'
const sourceA = '55555555-5555-4555-8555-555555555555'
const sourceB = '66666666-6666-4666-8666-666666666666'
const generationRequest = (sourceFileIds: string[]) => ({
  productId,
  sourceFileIds,
  generationType: 'PRODUCT_MANUAL' as const,
})

describe('ContentAssetsService', () => {
  it.each([
    { productId, generationType: 'PRODUCT_MANUAL' as const },
    { productId, sourceFileIds: [], generationType: 'PRODUCT_MANUAL' as const },
  ])('accepts automatic source selection at the service boundary', async (request) => {
    const service = new ContentAssetsService(new InMemoryContentAssetWorkflow())

    await expect(service.createJob(
      authA,
      'request-auto',
      `automatic-${'sourceFileIds' in request ? 'empty' : 'omitted'}`,
      request,
      new AbortController().signal,
    )).resolves.toMatchObject({ body: { status: 'ACCEPTED' }, replayed: false })
  })

  it('derives actor and tenant only from authenticated context and replays the same idempotent create', async () => {
    const observed: ContentAssetWorkflowContext[] = []
    const workflow = new InMemoryContentAssetWorkflow({
      onCreate: (context) => { observed.push(context) },
    })
    const service = new ContentAssetsService(workflow)

    const first = await service.createJob(authA, 'request-1', 'same-operation', generationRequest([sourceA, sourceB]), new AbortController().signal)
    const replay = await service.createJob(authA, 'request-2', 'same-operation', generationRequest([sourceA, sourceB]), new AbortController().signal)

    expect(first.body.jobId).toBe(replay.body.jobId)
    expect(first.replayed).toBe(false)
    expect(replay.replayed).toBe(true)
    expect(workflow.createdJobCount).toBe(1)
    expect(observed).toEqual([{
      actorId: authA.actorId,
      tenantId: authA.tenantId,
      requestId: 'request-1',
    }])
  })

  it('rejects a missing key, duplicate sources, and reuse of one key for another batch', async () => {
    const service = new ContentAssetsService(new InMemoryContentAssetWorkflow())

    await expect(service.createJob(authA, 'request-1', undefined, generationRequest([sourceA]), new AbortController().signal)).rejects.toBeInstanceOf(BadRequestException)
    await expect(service.createJob(authA, 'request-1', 'duplicates', generationRequest([sourceA, sourceA]), new AbortController().signal)).rejects.toBeInstanceOf(BadRequestException)

    await service.createJob(authA, 'request-1', 'reused', generationRequest([sourceA]), new AbortController().signal)
    await expect(service.createJob(authA, 'request-2', 'reused', generationRequest([sourceB]), new AbortController().signal)).rejects.toBeInstanceOf(ConflictException)
  })

  it('keeps jobs and stable asset downloads tenant isolated', async () => {
    const workflow = new InMemoryContentAssetWorkflow()
    const service = new ContentAssetsService(workflow)
    const created = await service.createJob(authA, 'request-1', 'tenant-a', generationRequest([sourceA]), new AbortController().signal)
    workflow.complete(created.body.jobId, {
      artifacts: [
        {
          artifactId: '77777777-7777-4777-8777-777777777777',
          kind: 'PDF',
          locale: 'zh-CN',
          filename: 'brochure-zh-CN.pdf',
          mimeType: 'application/pdf',
          byteSize: '7',
          bytes: new TextEncoder().encode('%PDF zh'),
        },
        {
          artifactId: '88888888-8888-4888-8888-888888888888',
          kind: 'PDF',
          locale: 'en-US',
          filename: 'brochure-en-US.pdf',
          mimeType: 'application/pdf',
          byteSize: '7',
          bytes: new TextEncoder().encode('%PDF en'),
        },
        {
          artifactId: '99999999-9999-4999-8999-999999999999',
          kind: 'MANIFEST',
          locale: null,
          filename: 'manifest.json',
          mimeType: 'application/json',
          byteSize: '2',
          bytes: new TextEncoder().encode('{}'),
        },
      ],
    })

    await expect(service.getJob(authB, 'request-2', created.body.jobId, new AbortController().signal))
      .rejects.toBeInstanceOf(NotFoundException)
    await expect(service.getArtifact(authB, 'request-2', '77777777-7777-4777-8777-777777777777', new AbortController().signal))
      .rejects.toBeInstanceOf(NotFoundException)

    const job = await service.getJob(authA, 'request-3', created.body.jobId, new AbortController().signal)
    expect(job.status).toBe('SUCCEEDED')
    expect(job.artifacts).toEqual([
      expect.objectContaining({ artifactId: '77777777-7777-4777-8777-777777777777', locale: 'zh-CN', kind: 'PDF' }),
      expect.objectContaining({ artifactId: '88888888-8888-4888-8888-888888888888', locale: 'en-US', kind: 'PDF' }),
    ])
    const file = await service.getArtifact(authA, 'request-4', '88888888-8888-4888-8888-888888888888', new AbortController().signal)
    expect(new TextDecoder().decode(file.bytes)).toBe('%PDF en')
    expect(file.filename).toBe('brochure-en-US.pdf')
    await expect(service.getArtifact(
      authA,
      'request-5',
      '99999999-9999-4999-8999-999999999999',
      new AbortController().signal,
    )).rejects.toBeInstanceOf(NotFoundException)
  })

  it('cancels a running job, is idempotent once terminal, rejects invalid ids and other tenants', async () => {
    const workflow = new InMemoryContentAssetWorkflow()
    const service = new ContentAssetsService(workflow)
    const created = await service.createJob(authA, 'request-1', 'cancel-me', generationRequest([sourceA]), new AbortController().signal)
    expect(created.body.status).toBe('ACCEPTED')

    const cancelled = await service.cancelJob(authA, 'request-2', created.body.jobId, new AbortController().signal)
    expect(cancelled).toMatchObject({ status: 'CANCELLED', errorCode: 'CANCELLED_BY_USER' })

    // Idempotent: cancelling an already-CANCELLED job returns the unchanged view, not an error.
    await expect(service.cancelJob(authA, 'request-3', created.body.jobId, new AbortController().signal))
      .resolves.toEqual(cancelled)

    await expect(service.cancelJob(authB, 'request-4', created.body.jobId, new AbortController().signal))
      .rejects.toBeInstanceOf(NotFoundException)
    await expect(service.cancelJob(authA, 'request-5', 'not-a-uuid', new AbortController().signal))
      .rejects.toBeInstanceOf(BadRequestException)
  })

  it('cancelling an already-SUCCEEDED job is a no-op that keeps its artifacts', async () => {
    const workflow = new InMemoryContentAssetWorkflow()
    const service = new ContentAssetsService(workflow)
    const created = await service.createJob(authA, 'request-1', 'cancel-succeeded', generationRequest([sourceA]), new AbortController().signal)
    workflow.complete(created.body.jobId, {
      artifacts: [
        {
          artifactId: '77777777-7777-4777-8777-777777777777',
          kind: 'PDF',
          locale: 'zh-CN',
          filename: 'brochure-zh-CN.pdf',
          mimeType: 'application/pdf',
          byteSize: '7',
          bytes: new TextEncoder().encode('%PDF zh'),
        },
        {
          artifactId: '88888888-8888-4888-8888-888888888888',
          kind: 'PDF',
          locale: 'en-US',
          filename: 'brochure-en-US.pdf',
          mimeType: 'application/pdf',
          byteSize: '7',
          bytes: new TextEncoder().encode('%PDF en'),
        },
      ],
    })
    const succeeded = await service.getJob(authA, 'request-2', created.body.jobId, new AbortController().signal)

    await expect(service.cancelJob(authA, 'request-3', created.body.jobId, new AbortController().signal))
      .resolves.toEqual(succeeded)
  })

  it('preserves an explicit failed terminal status without output artifacts', async () => {
    const workflow = new InMemoryContentAssetWorkflow()
    const service = new ContentAssetsService(workflow)
    const created = await service.createJob(authA, 'request-1', 'failed', generationRequest([sourceA]), new AbortController().signal)
    workflow.fail(created.body.jobId, {
      code: 'CONTENT_ASSET_RENDER_FAILED',
      message: '内容资产生成失败',
    })

    await expect(service.getJob(authA, 'request-2', created.body.jobId, new AbortController().signal))
      .resolves.toMatchObject({
        status: 'DEAD',
        artifacts: [],
        errorCode: 'CONTENT_ASSET_RENDER_FAILED',
      })
  })

  it('fails closed when production orchestration has not registered an adapter', async () => {
    const service = new ContentAssetsService(new UnavailableContentAssetWorkflow())

    await expect(service.createJob(authA, 'request-1', 'unavailable', generationRequest([sourceA]), new AbortController().signal)).rejects.toBeInstanceOf(ServiceUnavailableException)
  })

  it('maps a specific DIGITAL_HUMAN configuration failure to a user-visible 400 body', async () => {
    const workflow = new InMemoryContentAssetWorkflow()
    workflow.createJob = async () => {
      throw new ContentAssetWorkflowError('DIGITAL_HUMAN_VOICE_NOT_CONFIGURED', 400)
    }
    const service = new ContentAssetsService(workflow)
    const error = await service.createJob(authA, 'request-1', 'digital-human-voice', {
      productId,
      sourceFileIds: [sourceA],
      generationType: 'DIGITAL_HUMAN',
    }, new AbortController().signal).catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(BadRequestException)
    expect((error as BadRequestException).getStatus()).toBe(400)
    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'DIGITAL_HUMAN_VOICE_NOT_CONFIGURED',
    })
  })
})
