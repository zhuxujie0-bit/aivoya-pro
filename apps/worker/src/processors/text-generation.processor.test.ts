import { randomUUID } from 'node:crypto'

import { AssetStoreError, GenerationStoreError } from '@aivoya/database'
import { LlmProviderError, type LlmProvider } from '@aivoya/provider-sdk'
import { describe, expect, it, vi } from 'vitest'

import { TextGenerationProcessor } from './text-generation.processor.js'

describe('TextGenerationProcessor', () => {
  it('freezes exact evidence before the provider and commits a provenance-linked draft', async () => {
    const fixture = createFixture()

    const result = await fixture.processor.execute(
      { generationRecordId: fixture.generationRecordId },
      fixture.context(),
    )

    expect(fixture.order.indexOf('freeze')).toBeLessThan(fixture.order.indexOf('provider'))
    expect(fixture.progress).toEqual([10, 25, 40, 60, 80, 95])
    expect(fixture.generations.freezeInputs).toHaveBeenCalledWith(expect.anything(), {
      generationRecordId: fixture.generationRecordId,
      knowledgeVersionIds: fixture.knowledge.map(({ currentVersion }) => currentVersion.id),
    })
    expect(fixture.generations.beginProcessing).toHaveBeenCalledWith(expect.anything(), {
      generationRecordId: fixture.generationRecordId,
      generation: 0,
      providerKey: 'openai-compatible',
      model: 'test-model',
      startedAt: fixture.startedAt,
    })
    expect(fixture.llm.completeStructured).toHaveBeenCalledWith(expect.objectContaining({
      templateKey: 'evidence_bound_text_generation',
      templateVersion: '1.0.0',
      schemaName: 'evidence_bound_generated_text_v1',
    }), expect.objectContaining({
      tenantId: fixture.tenantId,
      requestId: fixture.jobId,
      signal: expect.any(AbortSignal),
    }))
    expect(fixture.assets.commitGeneratedText).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      generationRecordId: fixture.generationRecordId,
      productId: fixture.productId,
      body: fixture.output.body,
      title: 'Test product — Value proposition',
    }))
    expect(fixture.generations.finishProcessing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      generationRecordId: fixture.generationRecordId,
      outcome: 'SUCCEEDED',
      inputTokens: 37,
      outputTokens: 11,
      settledUnits: 1n,
      responseSnapshot: { body: fixture.output.body, citations: fixture.output.citations },
      responseHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
    }))
    expect(result).toEqual({
      type: 'content.generate-text.v1',
      payload: { assetId: fixture.assetId, assetVersionNumber: 1, generationRecordId: fixture.generationRecordId },
    })
  })

  it('creates a new immutable version on the explicit COPY target', async () => {
    const fixture = createFixture({ target: true })
    fixture.assets.commitGeneratedText.mockResolvedValue({
      asset: { id: fixture.assetId, version: 8 },
      version: { versionNumber: 4 },
      created: true,
    })

    const result = await fixture.processor.execute(
      { generationRecordId: fixture.generationRecordId }, fixture.context(),
    )

    expect(fixture.assets.commitGeneratedText).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      targetAssetId: fixture.assetId,
      targetAssetVersion: 7,
    }))
    expect(result.payload.assetVersionNumber).toBe(4)
  })

  it('recovers a linked successful generation without another provider call or asset write', async () => {
    const fixture = createFixture({ succeeded: true })

    const result = await fixture.processor.execute(
      { generationRecordId: fixture.generationRecordId }, fixture.context(),
    )

    expect(result.payload).toEqual({
      assetId: fixture.assetId,
      assetVersionNumber: 3,
      generationRecordId: fixture.generationRecordId,
    })
    expect(fixture.llm.completeStructured).not.toHaveBeenCalled()
    expect(fixture.assets.commitGeneratedText).not.toHaveBeenCalled()
    expect(fixture.audit.append).not.toHaveBeenCalled()
    expect(fixture.events.append).not.toHaveBeenCalled()
  })

  it('rejects malformed provider output before creating an asset', async () => {
    const fixture = createFixture()
    fixture.llm.completeStructured.mockResolvedValue({
      value: { body: 'missing citations' },
      usage: { inputTokens: 3, outputTokens: 2 },
    })

    await expect(fixture.processor.execute(
      { generationRecordId: fixture.generationRecordId }, fixture.context(),
    )).rejects.toMatchObject({ code: 'GENERATION_OUTPUT_INVALID', retryable: false })
    expect(fixture.assets.commitGeneratedText).not.toHaveBeenCalled()
    expect(fixture.generations.finishProcessing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      outcome: 'FAILED', errorCode: 'GENERATION_OUTPUT_INVALID', settledUnits: 0n,
      inputTokens: 3, outputTokens: 2,
    }))
  })

  it('marks generation failed and leaves no partial asset for provider timeout', async () => {
    const fixture = createFixture()
    fixture.llm.completeStructured.mockRejectedValue(new LlmProviderError('LLM_TIMEOUT', true))

    await expect(fixture.processor.execute(
      { generationRecordId: fixture.generationRecordId }, fixture.context(),
    )).rejects.toMatchObject({ code: 'LLM_TIMEOUT', retryable: true })

    expect(fixture.assets.commitGeneratedText).not.toHaveBeenCalled()
    expect(fixture.generations.finishProcessing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      outcome: 'FAILED', errorCode: 'LLM_TIMEOUT', settledUnits: 0n,
    }))
  })

  it('rejects policy-invalid output without creating an asset', async () => {
    const fixture = createFixture()
    fixture.llm.completeStructured.mockImplementation(async (input) => ({
      value: input.parse({ body: '保证 20%。', citations: fixture.output.citations }),
      usage: { inputTokens: 5, outputTokens: 4 },
    }))
    fixture.brandVersion.forbiddenClaims = ['保证']

    await expect(fixture.processor.execute(
      { generationRecordId: fixture.generationRecordId }, fixture.context(),
    )).rejects.toMatchObject({ code: 'GENERATION_POLICY_REJECTED', retryable: false })
    expect(fixture.assets.commitGeneratedText).not.toHaveBeenCalled()
    expect(fixture.generations.finishProcessing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      outcome: 'FAILED', errorCode: 'GENERATION_POLICY_REJECTED', inputTokens: 5, outputTokens: 4,
    }))
  })

  it('normalizes a prepare-time provenance conflict before calling the provider', async () => {
    const fixture = createFixture()
    fixture.generations.freezeInputs.mockRejectedValue(
      new GenerationStoreError('GENERATION_INPUT_CONFLICT'),
    )

    await expect(fixture.processor.execute(
      { generationRecordId: fixture.generationRecordId }, fixture.context(),
    )).rejects.toMatchObject({ code: 'GENERATION_INPUT_INSUFFICIENT', retryable: false })
    expect(fixture.llm.completeStructured).not.toHaveBeenCalled()
    expect(fixture.assets.commitGeneratedText).not.toHaveBeenCalled()
  })

  it('normalizes a commit-time target conflict and marks the generation failed', async () => {
    const fixture = createFixture({ target: true })
    fixture.assets.commitGeneratedText.mockRejectedValue(
      new AssetStoreError('ASSET_VERSION_CONFLICT'),
    )

    await expect(fixture.processor.execute(
      { generationRecordId: fixture.generationRecordId }, fixture.context(),
    )).rejects.toMatchObject({ code: 'ASSET_VERSION_CONFLICT', retryable: false })
    expect(fixture.generations.finishProcessing).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        generationRecordId: fixture.generationRecordId,
        outcome: 'FAILED',
        errorCode: 'ASSET_VERSION_CONFLICT',
        settledUnits: 0n,
      }),
    )
    expect(fixture.audit.append).not.toHaveBeenCalled()
    expect(fixture.events.append).not.toHaveBeenCalled()
  })

  it('reuses frozen inputs, initial startedAt, and the brand version visible at that time on retry', async () => {
    const fixture = createFixture({ retry: true })

    await fixture.processor.execute({ generationRecordId: fixture.generationRecordId }, fixture.context())

    expect(fixture.assets.selectGenerationKnowledge).not.toHaveBeenCalled()
    expect(fixture.generations.freezeInputs).not.toHaveBeenCalled()
    expect(fixture.generations.beginProcessing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      startedAt: fixture.startedAt,
    }))
    expect(fixture.brandVersionFind).toHaveBeenCalledWith(expect.objectContaining({
      where: { createdAt: { lte: fixture.startedAt } },
    }))
  })
})

function createFixture(options: { target?: boolean; succeeded?: boolean; retry?: boolean } = {}) {
  const tenantId = randomUUID()
  const actorId = randomUUID()
  const jobId = randomUUID()
  const generationRecordId = randomUUID()
  const productId = randomUUID()
  const assetId = randomUUID()
  const startedAt = new Date('2026-07-23T08:00:00.000Z')
  const output = { body: '我们的产品已经验证，性能提升 20%。', citations: [randomUUID(), randomUUID()] }
  const knowledge = [
    knowledgeRow(output.citations[0]!, 'FACTS', '产品性能已经验证为 20%。'),
    knowledgeRow(output.citations[1]!, 'ADVANTAGES', '这一优势可以减少返工。'),
  ]
  const requestSnapshot = {
    productId,
    purpose: 'VALUE_PROPOSITION',
    channel: 'GENERAL',
    market: 'CN',
    language: 'zh-CN',
    targetRole: '工程师',
    tone: '专业',
    folderId: null,
    ...(options.target ? { targetAssetId: assetId, targetAssetVersion: 7 } : {}),
  }
  const generation = {
    id: generationRecordId,
    tenantId,
    backgroundJobId: jobId,
    purpose: 'VALUE_PROPOSITION',
    status: options.succeeded ? 'SUCCEEDED' : options.retry ? 'FAILED' : 'PENDING',
    promptTemplateKey: 'evidence_bound_text_generation',
    promptTemplateVersion: '1.0.0',
    requestSnapshot,
    reservedUnits: 1n,
    startedAt: options.retry ? startedAt : null,
    createdById: actorId,
  }
  const order: string[] = []
  const progress: number[] = []
  const brandVersion: {
    voice: string
    forbiddenClaims: string[]
    requiredDisclaimers: string[]
    companyFacts: unknown[]
  } = { voice: '清晰、专业、基于证据。', forbiddenClaims: [], requiredDisclaimers: [], companyFacts: [] }
  const brandVersionFind = vi.fn(async () => brandVersion)
  const linkedVersionFind = vi.fn(async () => options.succeeded
    ? { assetId, versionNumber: 3 }
    : null)
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: jobId }]),
    product: { findUnique: vi.fn(async () => ({ id: productId, name: 'Test product' })) },
    generationInput: { findMany: vi.fn(async () => knowledge.map((row, ordinal) => ({
      ordinal,
      knowledgeVersionId: row.currentVersion.id,
      knowledgeVersion: { ...row.currentVersion, entry: { dimension: row.dimension } },
    }))) },
    brandProfileVersion: { findFirst: brandVersionFind },
    contentAssetVersion: { findUnique: linkedVersionFind },
  }
  const generations = {
    getById: vi.fn(async () => generation),
    listInputs: vi.fn(async () => options.retry ? knowledge.map((row, ordinal) => ({
      ordinal, knowledgeVersionId: row.currentVersion.id,
    })) : []),
    freezeInputs: vi.fn(async () => { order.push('freeze'); return [] }),
    beginProcessing: vi.fn(async (_tx, input) => ({ ...generation, status: 'RUNNING', startedAt: input.startedAt })),
    finishProcessing: vi.fn(async (_tx, input) => ({ ...generation, status: input.outcome })),
  }
  const assets = {
    selectGenerationKnowledge: vi.fn(async () => knowledge),
    commitGeneratedText: vi.fn(async () => ({
      asset: { id: assetId, version: 1 }, version: { versionNumber: 1 }, created: true,
    })),
  }
  const llm: LlmProvider & { completeStructured: ReturnType<typeof vi.fn> } = {
    completeStructured: vi.fn(async (input) => {
      order.push('provider')
      return { value: input.parse(output), usage: { inputTokens: 37, outputTokens: 11 } }
    }),
  }
  const audit = { append: vi.fn(async () => ({ id: randomUUID() })) }
  const events = { append: vi.fn(async () => ({ streamId: 1n })) }
  const processor = new TextGenerationProcessor({
    llm,
    providerKey: 'openai-compatible',
    model: 'test-model',
    generations,
    assets,
    audit,
    events,
    runTransaction: async (_context, callback) => callback(tx as never),
    now: () => startedAt,
  })
  return {
    tenantId, actorId, jobId, generationRecordId, productId, assetId, startedAt,
    output, knowledge, brandVersion, brandVersionFind, order, progress,
    llm, generations, assets, audit, events, processor,
    context: () => ({
      tenantId, jobId, generation: 0, attemptNumber: options.retry ? 2 : 1, maxAttempts: 3,
      signal: new AbortController().signal,
      reportProgress: async (value: number) => { progress.push(value) },
    }),
  }
}

function knowledgeRow(id: string, dimension: 'FACTS' | 'ADVANTAGES', body: string) {
  return {
    id: randomUUID(),
    dimension,
    currentVersion: { id, title: `${dimension} title`, body, evidence: [{ id: randomUUID() }] },
  }
}
