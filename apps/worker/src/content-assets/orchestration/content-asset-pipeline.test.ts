import { createHash, randomUUID } from 'node:crypto'

import {
  CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS,
  contentAssetWorkflowArtifactSchema,
  contentAssetWorkflowManifestSchema,
  type ContentAssetRegionalCopy,
  type ContentAssetWorkflowArtifact,
  type ContentAssetWorkflowCheckpoint,
  type ContentAssetWorkflowCheckpointStep,
  type UploadView,
} from '@aivoya/contracts'
import { describe, expect, test } from 'vitest'

import {
  createContentAssetPipeline,
  createExistingUploadAdmissionPort,
  type AppendContentAssetWorkflowArtifactInput,
  type ContentAssetImageGenerationRequest,
  type ContentAssetPaidProviderPort,
  type ContentAssetPipelineDependencies,
  type ContentAssetPipelineInput,
  type ContentAssetProviderIdentity,
  type ContentAssetRegionalCopyInput,
} from './index.js'
import { buildTextGroundedImagePrompt, buildTextGroundedReview } from '../modules/product-manual/text-grounded.js'

const sha = (letter: string) => letter.repeat(64)
const evidenceId = `visual:${sha('a')}`
const tenantId = randomUUID()
const jobId = randomUUID()

class MemoryPersistence implements ContentAssetPipelineDependencies['persistence'] {
  readonly checkpoints = new Map<ContentAssetWorkflowCheckpointStep, ContentAssetWorkflowCheckpoint>()
  readonly artifacts: ContentAssetWorkflowArtifact[] = []
  failGetCheckpointStepOnce: ContentAssetWorkflowCheckpointStep | undefined

  constructor(inputArtifacts: ContentAssetWorkflowArtifact[]) {
    for (const step of CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS) this.checkpoints.set(step, checkpoint(step))
    this.artifacts.push(...inputArtifacts)
  }

  async getCheckpoint(input: { step: ContentAssetWorkflowCheckpointStep }) {
    if (this.failGetCheckpointStepOnce === input.step) {
      this.failGetCheckpointStepOnce = undefined
      throw new Error('DATABASE_UNAVAILABLE')
    }
    return structuredClone(this.checkpoints.get(input.step)!)
  }

  async startCheckpoint(input: {
    step: ContentAssetWorkflowCheckpointStep
    inputFingerprint: string
    jobGeneration: number
    attemptNumber: number
    provider: null | {
      providerId: string; modelId: string; modelVersion: string; profileVersion: string
      templateVersion: string | null; promptFingerprint: string; providerRequestKeyHash: string
    }
  }) {
    const current = this.checkpoints.get(input.step)!
    if (current.status === 'SUCCEEDED') return { disposition: 'SUCCEEDED' as const, checkpoint: structuredClone(current) }
    if (current.status === 'WAITING_PROVIDER') return { disposition: 'WAITING_PROVIDER' as const, checkpoint: structuredClone(current) }
    const newer = input.attemptNumber > current.attemptNumber || input.jobGeneration > current.jobGeneration
    const disposition = current.status === 'PENDING'
      ? 'STARTED' as const
      : newer ? 'RESTARTED' as const : 'RESUMED' as const
    const next = checkpoint(input.step, {
      status: 'RUNNING',
      resourceVersion: current.resourceVersion + 1,
      inputFingerprint: input.inputFingerprint,
      jobGeneration: input.jobGeneration,
      attemptNumber: input.attemptNumber,
      startedAt: '2026-08-24T00:00:00.000Z',
      providerId: input.provider?.providerId ?? null,
      modelId: input.provider?.modelId ?? null,
      modelVersion: input.provider?.modelVersion ?? null,
      profileVersion: input.provider?.profileVersion ?? null,
      templateVersion: input.provider?.templateVersion ?? null,
      promptFingerprint: input.provider?.promptFingerprint ?? null,
      providerRequestKeyHash: input.provider?.providerRequestKeyHash ?? null,
    })
    this.checkpoints.set(input.step, next)
    return { disposition, checkpoint: structuredClone(next) }
  }

  async recordProviderOperation(input: { step: ContentAssetWorkflowCheckpointStep; providerOperationId: string }) {
    return this.update(input.step, 'WAITING_PROVIDER', { providerOperationId: input.providerOperationId })
  }
  async markSubmissionUnknown(input: { step: ContentAssetWorkflowCheckpointStep; failureCode: string }) {
    return this.update(input.step, 'SUBMISSION_UNKNOWN', { failureCode: input.failureCode })
  }
  async recordRecoveredProviderOperation(input: { step: ContentAssetWorkflowCheckpointStep; providerOperationId: string }) {
    return this.update(input.step, 'WAITING_PROVIDER', { providerOperationId: input.providerOperationId })
  }
  async completeCheckpoint(input: { step: ContentAssetWorkflowCheckpointStep; outputFingerprint: string }) {
    return this.update(input.step, 'SUCCEEDED', {
      outputFingerprint: input.outputFingerprint,
      finishedAt: '2026-08-24T00:00:01.000Z',
    })
  }
  async failCheckpoint(input: { step: ContentAssetWorkflowCheckpointStep; failureCode: string }) {
    return this.update(input.step, 'FAILED', {
      failureCode: input.failureCode,
      finishedAt: '2026-08-24T00:00:01.000Z',
    })
  }
  async findReusableProviderRequest() {
    // None of these tests trigger a provider-request-key collision (that requires a real Postgres
    // unique index — see content-asset-workflow-store.integration.test.ts and
    // content-asset-pipeline.integration.test.ts for that coverage), so this is never expected to be
    // called; it exists only to satisfy ContentAssetWorkflowPersistencePort.
    return undefined
  }
  async getArtifacts() { return structuredClone(this.artifacts) }
  async appendArtifact(input: AppendContentAssetWorkflowArtifactInput) {
    const existing = this.artifacts.find(({ artifactKey }) => artifactKey === input.artifactKey)
    if (existing) return structuredClone(existing)
    const artifact: ContentAssetWorkflowArtifact = {
      artifactId: input.artifactId,
      jobId: input.jobId,
      artifactKey: input.artifactKey,
      kind: input.kind,
      locale: input.locale,
      checkpointStep: input.checkpointStep,
      schemaVersion: input.schemaVersion,
      artifactVersion: input.artifactVersion,
      contentFingerprint: input.contentFingerprint,
      sha256: input.sha256,
      filename: input.filename,
      mimeType: input.mimeType,
      byteSize: input.byteSize.toString(),
      storageProvider: input.storageProvider,
      objectKey: input.objectKey,
      uploadId: null,
      provenance: {
        providerId: input.providerId, modelId: input.modelId, modelVersion: input.modelVersion,
        profileVersion: input.profileVersion, templateVersion: input.templateVersion,
        promptFingerprint: input.promptFingerprint,
      },
      sources: [...input.sources],
      createdAt: '2026-08-24T00:00:00.000Z',
    }
    this.artifacts.push(artifact)
    return structuredClone(artifact)
  }
  async buildSuccessResult() { throw new Error('processor completion owns buildSuccessResult') }

  private update(
    step: ContentAssetWorkflowCheckpointStep,
    status: ContentAssetWorkflowCheckpoint['status'],
    changes: Partial<ContentAssetWorkflowCheckpoint>,
  ) {
    const current = this.checkpoints.get(step)!
    const next = checkpoint(step, { ...current, ...changes, status, resourceVersion: current.resourceVersion + 1 })
    this.checkpoints.set(step, next)
    return structuredClone(next)
  }
}

class MemoryObjects implements ContentAssetPipelineDependencies['objects'] {
  readonly values = new Map<string, Uint8Array>()
  failGetOnce = false
  failGetObjectKeyOnce: string | undefined
  failPutArtifactKeyOnce: string | undefined

  async put(input: { artifactKey: string; content: Uint8Array; mimeType: string }) {
    if (this.failPutArtifactKeyOnce === input.artifactKey) {
      this.failPutArtifactKeyOnce = undefined
      throw new Error('OBJECT_STORAGE_UNAVAILABLE')
    }
    const objectKey = `workflow/${jobId}/${input.artifactKey}`
    const existing = this.values.get(objectKey)
    if (existing && !Buffer.from(existing).equals(Buffer.from(input.content))) throw new Error('OBJECT_CONFLICT')
    this.values.set(objectKey, Uint8Array.from(input.content))
    return {
      storageProvider: 'memory', objectKey, sha256: hash(input.content), byteSize: BigInt(input.content.byteLength),
    }
  }
  async get(input: { artifact: ContentAssetWorkflowArtifact }) {
    if (this.failGetOnce) {
      this.failGetOnce = false
      throw new Error('OBJECT_STORAGE_UNAVAILABLE')
    }
    if (this.failGetObjectKeyOnce === input.artifact.objectKey) {
      this.failGetObjectKeyOnce = undefined
      throw new Error('OBJECT_STORAGE_UNAVAILABLE')
    }
    const value = this.values.get(input.artifact.objectKey)
    if (!value) throw new Error('OBJECT_MISSING')
    return Uint8Array.from(value)
  }
}

function setup(options: {
  driftEn?: boolean
  pdfFailures?: number
  uploadCount?: number
  failObjectReadOnce?: boolean
  failGeneratedImageWriteOnce?: boolean
  failCheckpointReadStepOnce?: ContentAssetWorkflowCheckpointStep
  failGeneratedImageReadOnce?: boolean
  run?: SecondRunIdentity
} = {}) {
  const input = pipelineInput(options.uploadCount ?? 5, options.run)
  const objects = new MemoryObjects()
  objects.failGetOnce = options.failObjectReadOnce ?? false
  if (options.failGeneratedImageWriteOnce) objects.failPutArtifactKeyOnce = 'generated-image'
  if (options.failGeneratedImageReadOnce) {
    objects.failGetObjectKeyOnce = `workflow/${jobId}/generated-image`
  }
  for (const candidate of input.uploads) objects.values.set(candidate.inputArtifact.objectKey, Uint8Array.of(1, 2, 3))
  const persistence = new MemoryPersistence(input.uploads.map(({ inputArtifact }) => inputArtifact))
  persistence.failGetCheckpointStepOnce = options.failCheckpointReadStepOnce
  const calls = { vision: 0, image: 0, copy: 0, pdf: 0, poster: 0 }
  const imageReferenceOrder: string[] = []
  let pdfFailures = options.pdfFailures ?? 0
  const vision = paidProvider(identity('vision', 'vision-model', 'vision/1', 'b'), {
    submit: async () => {
      calls.vision += 1
      return { status: 'SUCCEEDED', output: stageOneReview(input.uploads) }
    },
  })
  const image = paidProvider<ContentAssetImageGenerationRequest, { bytes: Uint8Array; mimeType: 'image/png' }>(
    identity('aivo-internal', 'gpt-image-2', 'r11/1', 'c'),
    {
      submit: async ({ request }) => {
        calls.image += 1
        imageReferenceOrder.push(...request.references.map(({ artifactId }) => artifactId))
        return { status: 'ACCEPTED', operationId: 'aivo-operation-1' }
      },
      poll: async () => ({ status: 'SUCCEEDED', output: 'opaque-aivo-output' }),
      persist: async () => ({ bytes: Uint8Array.of(137, 80, 78, 71), mimeType: 'image/png' }),
    },
  )
  const copy = paidProvider<ContentAssetRegionalCopyInput, ContentAssetRegionalCopy>(
    identity('deepseek', 'deepseek-v4-flash', 'copy/1', 'd'),
    {
      submit: async ({ request }) => {
        calls.copy += 1
        return { status: 'SUCCEEDED', output: localizedCopy(request, options.driftEn === true) }
      },
    },
  )
  const dependencies: ContentAssetPipelineDependencies = {
    admission: createExistingUploadAdmissionPort((uploads) => ({
      accepted: uploads.map((upload) => ({
        sourceId: upload.id,
        originalName: upload.originalName,
        mimeType: 'image/png',
        sha256: upload.sha256!,
        sizeBytes: Number(upload.verifiedSize),
      })),
      rejected: [],
    })),
    vision,
    imageGeneration: image,
    regionalCopy: copy,
    persistence,
    objects,
    pdfRenderer: {
      async render() {
        calls.pdf += 1
        if (pdfFailures > 0) { pdfFailures -= 1; throw new Error('CHROMIUM_UNAVAILABLE') }
        return Uint8Array.from(Buffer.from('%PDF-1.7\nfixture'))
      },
    },
    posterComposer: {
      // Deterministic per locale (ignores the actual image bytes/copy text) so a checkpoint replay
      // of the same run produces byte-identical poster output, exactly like the pdfRenderer fake
      // above — this suite is hermetic and never shells out to the real Python/Pillow compositor
      // (see runtime/poster-compositor.ts), which is exercised separately.
      async compose({ locale }) {
        calls.poster += 1
        return Uint8Array.from(Buffer.from(`FAKE-POSTER-PNG:${locale}`))
      },
    },
  }
  return { input, dependencies, persistence, objects, calls, imageReferenceOrder }
}

describe('canonical content asset pipeline', () => {
  test('skips vision and produces generated-only conceptual manuals for TEXT_GROUNDED', async () => {
    const fixture = setupTextGrounded()

    const result = await createContentAssetPipeline(fixture.dependencies).run(fixture.input)

    expect(result.status, JSON.stringify(result)).toBe('SUCCEEDED')
    expect(fixture.calls).toMatchObject({ vision: 0, image: 1 })
    expect(fixture.imageRequests).toEqual([expect.objectContaining({ inputMode: 'TEXT_GROUNDED', references: [], angles: [] })])
    const evidence = fixture.persistence.artifacts.find(({ kind }) => kind === 'EVIDENCE_BUNDLE')!
    const profile = fixture.persistence.artifacts.find(({ kind }) => kind === 'PRODUCT_PROFILE')!
    const generated = fixture.persistence.artifacts.find(({ artifactKey }) => artifactKey === 'generated-image')!
    expect(evidence).toMatchObject({ schemaVersion: 'content-asset-text-grounded-review/1', sources: [] })
    expect(generated.sources).toEqual([expect.objectContaining({ sourceArtifactId: profile.artifactId, role: 'EVIDENCE' })])
    const specArtifact = fixture.persistence.artifacts.find(({ artifactKey }) => artifactKey === 'brochure-spec:en-US')!
    const spec = JSON.parse(Buffer.from(fixture.objects.values.get(specArtifact.objectKey)!).toString('utf8')) as {
      pages: { blocks: { blockId: string }[]; imageSlots: { candidates: { role: string }[] }[] }[]
    }
    expect(spec.pages.flatMap(({ imageSlots }) => imageSlots)
      .every(({ candidates }) => candidates.every(({ role }) => role === 'GENERATED'))).toBe(true)
    expect(spec.pages.flatMap(({ blocks }) => blocks).some(({ blockId }) => blockId === 'conceptual-visual-label')).toBe(true)
  })

  test('classifies controlled object read transient before provider submission', async () => {
    const fixture = setup({ failObjectReadOnce: true })

    const result = await createContentAssetPipeline(fixture.dependencies).run(fixture.input)

    expect(result).toMatchObject({
      status: 'FAILED', failedStage: 'EVIDENCE',
      errorCode: 'CONTENT_ASSET_OBJECT_READ_FAILED', retryable: true,
    })
    expect(fixture.calls).toEqual({ vision: 0, image: 0, copy: 0, pdf: 0, poster: 0 })
  })

  test('recovers an image object-write transient from WAITING_PROVIDER without resubmitting', async () => {
    const fixture = setup({ failGeneratedImageWriteOnce: true })
    const pipeline = createContentAssetPipeline(fixture.dependencies)

    const first = await pipeline.run(fixture.input)
    const resumed = await pipeline.run({ ...fixture.input, attemptNumber: 2 })

    expect(first).toMatchObject({
      status: 'FAILED', failedStage: 'IMAGE_GENERATION',
      errorCode: 'CONTENT_ASSET_OBJECT_STORE_FAILED', retryable: true,
    })
    expect(resumed.status).toBe('SUCCEEDED')
    expect(fixture.calls.image).toBe(1)
  })

  test('retries a deterministic checkpoint read transient after providers without re-invoking them', async () => {
    const fixture = setup({ failCheckpointReadStepOnce: 'BROCHURE_SPEC_ZH_CN' })
    const pipeline = createContentAssetPipeline(fixture.dependencies)

    const first = await pipeline.run(fixture.input)
    const calls = { ...fixture.calls }
    const resumed = await pipeline.run({ ...fixture.input, attemptNumber: 2 })

    expect(first).toMatchObject({
      status: 'FAILED', failedStage: 'BROCHURE_SPEC_ZH_CN',
      errorCode: 'CONTENT_ASSET_CHECKPOINT_READ_FAILED', retryable: true,
    })
    expect(resumed.status).toBe('SUCCEEDED')
    expect(fixture.calls.vision).toBe(calls.vision)
    expect(fixture.calls.image).toBe(calls.image)
    expect(fixture.calls.copy).toBe(calls.copy)
  })

  test('retries a generated-image read transient without invoking any provider again', async () => {
    const fixture = setup({ failGeneratedImageReadOnce: true })
    const pipeline = createContentAssetPipeline(fixture.dependencies)

    const first = await pipeline.run(fixture.input)
    const calls = { ...fixture.calls }
    const resumed = await pipeline.run({ ...fixture.input, attemptNumber: 2 })

    expect(first).toMatchObject({
      status: 'FAILED', failedStage: 'HTML_ZH_CN',
      errorCode: 'CONTENT_ASSET_OBJECT_READ_FAILED', retryable: true,
    })
    expect(resumed.status).toBe('SUCCEEDED')
    expect(fixture.calls.vision).toBe(calls.vision)
    expect(fixture.calls.image).toBe(calls.image)
    expect(fixture.calls.copy).toBe(calls.copy)
  })

  test.each([1, 3, 5, 8, 9])('accepts %i uploaded images and gives every canonical reference to Aivo', async (uploadCount) => {
    const fixture = setup({ uploadCount })

    const result = await createContentAssetPipeline(fixture.dependencies).run(fixture.input)

    expect(result.status).toBe('SUCCEEDED')
    const expected = fixture.input.uploads
      .map(({ inputArtifact }) => inputArtifact.artifactId)
      .sort()
    expect(fixture.imageReferenceOrder).toEqual(expected)
    expect(fixture.imageReferenceOrder).toHaveLength(uploadCount)
  })

  test('writes every canonical artifact and a seven-slot manifest without location fields', async () => {
    const fixture = setup()
    const pipeline = createContentAssetPipeline(fixture.dependencies)

    const result = await pipeline.run(fixture.input)
    const replay = await pipeline.run(fixture.input)

    expect(result.status).toBe('SUCCEEDED')
    expect(replay).toEqual(result)
    if (result.status !== 'SUCCEEDED') throw new Error('expected success')
    expect(() => contentAssetWorkflowManifestSchema.parse(result.manifest)).not.toThrow()
    expect(result.manifest.artifacts).toHaveLength(7)
    expect(JSON.stringify(result.manifest)).not.toMatch(/storageKey|objectKey|downloadRef|contentRef|prompt/iu)
    const generatedKinds = fixture.persistence.artifacts.filter(({ kind }) => kind !== 'INPUT_IMAGE')
      .map(({ kind, locale }) => `${kind}:${locale ?? 'global'}`)
    expect(generatedKinds).toEqual(expect.arrayContaining([
      'EVIDENCE_BUNDLE:global', 'PRODUCT_PROFILE:global', 'GENERATED_IMAGE:global',
      'REGIONAL_COPY:zh-CN', 'REGIONAL_COPY:en-US', 'BROCHURE_SPEC:zh-CN', 'BROCHURE_SPEC:en-US',
      'HTML:zh-CN', 'HTML:en-US', 'PDF:zh-CN', 'PDF:en-US', 'MANIFEST:global',
    ]))
    for (const artifact of fixture.persistence.artifacts) {
      const parsed = contentAssetWorkflowArtifactSchema.safeParse(artifact)
      expect(parsed.success, `${artifact.artifactKey}:${parsed.success ? '' : parsed.error.message}`).toBe(true)
    }
    const byKind = (kind: ContentAssetWorkflowArtifact['kind'], locale: 'zh-CN' | 'en-US' | null) =>
      fixture.persistence.artifacts.find((artifact) => artifact.kind === kind && artifact.locale === locale)!
    expect(byKind('EVIDENCE_BUNDLE', null).sources).toHaveLength(5)
    expect(byKind('PRODUCT_PROFILE', null).sources).toHaveLength(1)
    expect(byKind('GENERATED_IMAGE', null)).toMatchObject({
      provenance: {
        providerId: 'aivo-internal', modelId: 'gpt-image-2', modelVersion: '2026-08-24',
        profileVersion: 'r11/1', promptFingerprint: hashText(fixture.input.imageGeneration.prompt),
      },
      sources: expect.arrayContaining([
        expect.objectContaining({ role: 'INPUT' }),
        expect.objectContaining({ role: 'EVIDENCE' }),
      ]),
    })
    expect(byKind('GENERATED_IMAGE', null).sources).toHaveLength(6)
    expect(byKind('REGIONAL_COPY', 'zh-CN').provenance.providerId).toBe('deepseek')
    expect(byKind('HTML', 'zh-CN').sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'RENDERED_FROM', sourceArtifactId: byKind('BROCHURE_SPEC', 'zh-CN').artifactId }),
      expect.objectContaining({ role: 'RENDERED_FROM', sourceArtifactId: byKind('GENERATED_IMAGE', null).artifactId }),
    ]))
    expect(byKind('MANIFEST', null).sources).toHaveLength(7)
    expect(fixture.persistence.checkpoints.get('IMAGE_GENERATION')).toMatchObject({
      status: 'SUCCEEDED',
      providerId: 'aivo-internal',
      modelId: 'gpt-image-2',
      modelVersion: '2026-08-24',
      profileVersion: 'r11/1',
      promptFingerprint: hashText(fixture.input.imageGeneration.prompt),
      providerRequestKeyHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      providerOperationId: 'aivo-operation-1',
    })
    // vision/image/copy/pdf are all checkpointed — the replay run above reuses their persisted
    // output instead of re-invoking the provider. Poster synthesis is deliberately not checkpointed
    // (see pipeline.ts's comment on why), so it recomputes on every run: 1 compose x 2 runs. It is
    // one compose per run, not one per locale, because every poster is written in POSTER_COPY_LOCALE
    // regardless of slot — composing per locale produced two byte-identical PNGs and two uploads of
    // them. The shared-identity assertions below are what keep that from silently coming back.
    expect(fixture.calls).toEqual({ vision: 1, image: 1, copy: 2, pdf: 2, poster: 2 })
    expect(result.posterArtifacts.map((poster) => poster.locale).sort()).toEqual(['en-US', 'zh-CN'])
    const [firstPoster, secondPoster] = result.posterArtifacts
    expect(firstPoster!.objectKey).toBe(secondPoster!.objectKey)
    expect(firstPoster!.sha256).toBe(secondPoster!.sha256)
    expect(firstPoster!.byteSize).toBe(secondPoster!.byteSize)
    // One stored object backs both slots, so the run must not have uploaded a second poster blob.
    expect([...fixture.objects.values.keys()].filter((key) => key.includes('poster'))).toHaveLength(1)
    for (const poster of result.posterArtifacts) {
      expect(poster.mimeType).toBe('image/png')
      expect(poster.sha256).toMatch(/^[a-f0-9]{64}$/u)
      expect(BigInt(poster.byteSize)).toBeGreaterThan(0n)
    }
  })

  test('同一批上传的第二次生成算出同一组付费请求键，跨任务复用才能命中', async () => {
    // 用户先生成海报、后生成手册（或反过来）时的真实形态：同一个产品、同一批上传文件，
    // 但那是两条独立的 workflow run。流水线看不到 generationType，两次跑的付费阶段完全相同，
    // 所以第二次本就不该再付一次费——跨任务复用靠的是 cawc_provider_request_key 这道
    // (tenant, provider, requestKeyHash) 唯一索引撞键，撞上了 runPaidProviderStage 才会转去
    // 读第一次的已验证产物（见 paid-provider-stage.ts 的 reuseProviderRequest）。
    // 撞键的前提是两次算出同一个 requestKeyHash，而这正是本用例锁的东西：
    // 指纹里一旦混进 per-run 的 artifactId，两次永远算不出同一个键，复用永远不触发。
    const first = setup()
    const second = setup({ run: { jobId: randomUUID() } })

    const firstResult = await createContentAssetPipeline(first.dependencies).run(first.input)
    const secondResult = await createContentAssetPipeline(second.dependencies).run(second.input)

    expect(firstResult.status).toBe('SUCCEEDED')
    expect(secondResult.status).toBe('SUCCEEDED')
    // 先确认这两次确实是不同的 run，否则下面的相等断言毫无意义。
    expect(second.input.jobId).not.toBe(first.input.jobId)
    expect(second.input.uploads[0]!.inputArtifact.artifactId)
      .not.toBe(first.input.uploads[0]!.inputArtifact.artifactId)
    // 而上传本身一个字节都没变。
    expect(second.input.uploads.map(({ upload }) => upload.id))
      .toEqual(first.input.uploads.map(({ upload }) => upload.id))

    const requestKey = (
      fixture: typeof first,
      step: ContentAssetWorkflowCheckpointStep,
    ) => fixture.persistence.checkpoints.get(step)!.providerRequestKeyHash
    for (const step of [
      'EVIDENCE', 'IMAGE_GENERATION', 'REGIONAL_COPY_ZH_CN', 'REGIONAL_COPY_EN_US',
    ] as const) {
      expect(requestKey(second, step), `${step} 的付费请求键必须跨 run 稳定`)
        .toBe(requestKey(first, step))
      expect(requestKey(first, step)).toMatch(/^[a-f0-9]{64}$/u)
    }
  })

  test('uses one canonical upload order for fingerprinted image references and generated-image HTML closure', async () => {
    const fixture = setup()
    const result = await createContentAssetPipeline(fixture.dependencies).run(fixture.input)

    expect(result.status).toBe('SUCCEEDED')
    const expected = fixture.input.uploads
      .map(({ inputArtifact }) => inputArtifact.artifactId)
      .sort()
    expect(fixture.imageReferenceOrder).toEqual(expected)
    for (const locale of ['zh-CN', 'en-US']) {
      const html = fixture.persistence.artifacts.find(({ artifactKey }) => artifactKey === `brochure-html:${locale}`)!
      const content = Buffer.from(await fixture.objects.get({ artifact: html, signal: new AbortController().signal })).toString('utf8')
      expect(content).toContain('data:image/png;base64,')
      expect(content).not.toMatch(/https?:\/\//u)
    }
  })

  test('rejects cross-locale fact drift before any brochure spec is persisted', async () => {
    const fixture = setup({ driftEn: true })

    const result = await createContentAssetPipeline(fixture.dependencies).run(fixture.input)

    expect(result).toMatchObject({
      status: 'FAILED', failedStage: 'BROCHURE_SPEC_ZH_CN', retryable: false,
    })
    expect(fixture.persistence.artifacts.some(({ kind }) => kind === 'BROCHURE_SPEC')).toBe(false)
  })

  test('retries a deterministic PDF failure from its checkpoint without invoking paid providers again', async () => {
    const fixture = setup({ pdfFailures: 1 })
    const pipeline = createContentAssetPipeline(fixture.dependencies)

    const first = await pipeline.run(fixture.input)
    const callsAfterFailure = { ...fixture.calls }
    const retryInput = { ...fixture.input, attemptNumber: 2 }
    const resumed = await pipeline.run(retryInput)

    expect(first).toMatchObject({ status: 'FAILED', failedStage: 'PDF_ZH_CN', retryable: true })
    expect(resumed.status).toBe('SUCCEEDED')
    expect(fixture.calls.vision).toBe(callsAfterFailure.vision)
    expect(fixture.calls.image).toBe(callsAfterFailure.image)
    expect(fixture.calls.copy).toBe(callsAfterFailure.copy)
    expect(fixture.calls.pdf).toBe(callsAfterFailure.pdf + 2)
  })
})

function paidProvider<Request, Persisted>(
  providerIdentity: ContentAssetProviderIdentity,
  overrides: Partial<ContentAssetPaidProviderPort<Request, Persisted>>,
) {
  return {
    identity: providerIdentity,
    submit: async () => ({ status: 'SUCCEEDED' as const, output: undefined }),
    recover: async () => ({ status: 'UNKNOWN' as const }),
    poll: async () => ({ status: 'FAILED' as const, errorCode: 'POLL_UNSUPPORTED' }),
    persist: async ({ output }) => output as Persisted,
    ...overrides,
  }
}

function pipelineInput(uploadCount = 5, run?: SecondRunIdentity): ContentAssetPipelineInput {
  const letters = ['8', '3', '6', '1', '7', '2', '5', '4', '9'].slice(0, uploadCount)
  const runJobId = run?.jobId ?? jobId
  const ordered = letters.map((letter) => {
    const uploadId = `00000000-0000-4000-8000-${letter.repeat(12)}`
    const artifact = inputArtifact(
      uploadId,
      letter,
      run ? { jobId: runJobId, artifactId: randomUUID() } : undefined,
    )
    return {
      upload: upload(uploadId, letter),
      width: 1200,
      height: 1200,
      privacyFlags: [],
      inputArtifact: artifact,
    }
  })
  return {
    schemaVersion: 'content-asset-workflow-runtime-input/2',
    inputMode: 'VISUAL_REFERENCE',
    tenantId,
    jobId: runJobId,
    workflowRunId: runJobId,
    jobGeneration: 0,
    attemptNumber: 1,
    workflowVersion: 'content-asset-workflow/1',
    inputFingerprint: sha('9'),
    uploads: ordered,
    imageGeneration: {
      prompt: 'runtime-only prompt', promptProfileVersion: 'visual-reference-image/2', providerProfileVersion: 'r11/1',
    },
    regionalCopy: {
      promptProfileVersion: 'copy-prompt/1', modelProfileVersion: 'copy/1',
      regionProfileVersions: { 'zh-CN': 'zh/1', 'en-US': 'en/1' },
    },
  }
}

function setupTextGrounded() {
  const review = buildTextGroundedReview({
    inputFingerprint: sha('9'),
    productId: '11111111-1111-4111-8111-111111111111',
    knowledge: [{
      entryId: '22222222-2222-4222-8222-222222222222',
      versionId: '33333333-3333-4333-8333-333333333333',
      versionNumber: 1,
      dimension: 'FACTS',
      title: '产品型号',
      body: '产品型号为 BX-240。',
      confidence: 99,
      origin: 'AI_EXTRACTED',
      evidenceIds: ['44444444-4444-4444-8444-444444444444'],
      contentSha256: sha('a'),
    }],
  })
  const input: ContentAssetPipelineInput = {
    ...pipelineInput(0),
    inputMode: 'TEXT_GROUNDED',
    uploads: [],
    textGrounding: review,
    imageGeneration: {
      prompt: buildTextGroundedImagePrompt(review),
      promptProfileVersion: 'text-grounded-image/1',
      providerProfileVersion: 'r11/1',
    },
  }
  const persistence = new MemoryPersistence([])
  const objects = new MemoryObjects()
  const calls = { vision: 0, image: 0, copy: 0, pdf: 0, poster: 0 }
  const imageRequests: ContentAssetImageGenerationRequest[] = []
  const dependencies: ContentAssetPipelineDependencies = {
    admission: createExistingUploadAdmissionPort(() => ({ accepted: [], rejected: [] })),
    vision: paidProvider(identity('vision', 'vision-model', 'vision/1', 'b'), {
      submit: async () => { calls.vision += 1; throw new Error('vision must be skipped') },
    }),
    imageGeneration: paidProvider(identity('aivo-internal', 'gpt-image-2', 'r11/1', 'c'), {
      submit: async ({ request }) => {
        calls.image += 1
        imageRequests.push(request)
        return { status: 'SUCCEEDED', output: { bytes: Uint8Array.of(137, 80, 78, 71), mimeType: 'image/png' as const } }
      },
    }),
    regionalCopy: paidProvider(identity('deepseek', 'deepseek-v4-flash', 'copy/1', 'd'), {
      submit: async ({ request }) => { calls.copy += 1; return { status: 'SUCCEEDED', output: localizedCopy(request, false) } },
    }),
    persistence,
    objects,
    pdfRenderer: { async render() { calls.pdf += 1; return Uint8Array.from(Buffer.from('%PDF-1.7\nfixture')) } },
    posterComposer: { async compose({ locale }) { calls.poster += 1; return Uint8Array.from(Buffer.from(`PNG:${locale}`)) } },
  }
  return { input, dependencies, persistence, objects, calls, imageRequests }
}

/**
 * 同一批上传的"第二次生成"身份：uploadId 与 sha256 一个字节都不变（用户选的还是那几张图），
 * 但这是一条新的 workflow run —— 新的 jobId，而且 artifact 表按 workflow_run_id 隔离，
 * 所以每个 INPUT_IMAGE 都是一条新行、新 artifactId。付费请求键必须对这两者免疫。
 */
type SecondRunIdentity = Readonly<{ jobId: string }>

function inputArtifact(
  uploadId: string,
  letter: string,
  override?: Readonly<{ jobId: string, artifactId: string }>,
): ContentAssetWorkflowArtifact {
  return {
    artifactId: override?.artifactId ?? uploadId,
    jobId: override?.jobId ?? jobId,
    artifactKey: `input-image:${uploadId}`,
    kind: 'INPUT_IMAGE',
    locale: null,
    checkpointStep: null,
    schemaVersion: 'content-asset-input-image/1',
    artifactVersion: '1',
    contentFingerprint: sha(letter),
    sha256: sha(letter),
    filename: `input-${letter}.png`,
    mimeType: 'image/png',
    byteSize: '3',
    storageProvider: 'memory',
    objectKey: `input/${uploadId}`,
    uploadId,
    provenance: { providerId: null, modelId: null, modelVersion: null, profileVersion: null,
      templateVersion: null, promptFingerprint: null },
    sources: [],
    createdAt: '2026-08-24T00:00:00.000Z',
  }
}

function upload(id: string, letter: string): UploadView {
  return {
    id,
    originalName: `private-${letter}.png`,
    declaredMimeType: 'image/png', detectedMimeType: 'image/png',
    declaredSize: '3', verifiedSize: '3', sha256: sha(letter), status: 'COMPLETED',
    partSize: '5242880', partCount: 1, expiresAt: '2026-08-25T00:00:00.000Z',
    completedAt: '2026-08-24T00:00:00.000Z', createdAt: '2026-08-24T00:00:00.000Z',
  }
}

function stageOneReview(uploads: ContentAssetPipelineInput['uploads']) {
  const ordered = uploads.slice().sort((left, right) => left.upload.id.localeCompare(right.upload.id))
  const sourceIds = ordered.map(({ upload }) => upload.id)
  const source = sourceIds.slice().sort()[0]!
  const observed = { state: 'OBSERVED' as const, value: 'Fixture Product', evidenceBlockIds: [evidenceId], confidence: 0.99 }
  return {
    schemaVersion: 'content-asset-stage-one/1' as const,
    inputFingerprint: sha('7'), semanticOutputFingerprint: sha('8'),
    evidenceBundle: {
      schemaVersion: 'content-asset-evidence/1' as const,
      sources: ordered.map(({ upload }) => ({ sourceId: upload.id, mimeType: 'image/png' as const,
        sha256: upload.sha256!, sizeBytes: 3, width: 1200, height: 1200, privacyFlags: [] })),
      evidenceBlocks: [{ evidenceBlockId: evidenceId, sourceId: source, modality: 'VISUAL' as const,
        category: 'PRODUCT_IDENTITY' as const, region: { x: 0, y: 0, width: 1, height: 1 },
        rawContent: 'Fixture Product', normalizedContent: 'Fixture Product', confidence: 0.99,
        publicUse: 'ALLOW' as const }],
      productGroup: { groupId: 'group-primary', sourceIds: sourceIds.slice().sort(),
        evidenceBlockIds: [evidenceId], confidence: 0.99 },
      warnings: [],
    },
    productProfile: { schemaVersion: 'content-asset-product-profile/1' as const,
      productName: observed, category: observed, visibleFeatures: [observed], sensitiveFindings: [] },
    readiness: { schemaVersion: 'content-asset-readiness/1' as const, level: 'LIGHT' as const,
      status: 'REVIEW_REQUIRED' as const, missingEvidence: ['SPECIFICATION_SHEET' as const],
      supplementSuggestions: ['SPECIFICATION_SHEET' as const] },
  }
}

function localizedCopy(input: ContentAssetRegionalCopyInput, driftEn: boolean): ContentAssetRegionalCopy {
  const drift = driftEn && input.locale === 'en-US'
  return {
    schemaVersion: 'content-asset-regional-copy/1', locale: input.locale,
    inputMode: input.inputMode,
    profileReviewStatus: input.profileReviewStatus, inputFingerprint: sha(input.locale === 'zh-CN' ? '3' : '4'),
    semanticOutputFingerprint: sha(input.locale === 'zh-CN' ? '5' : '6'),
    sourceProfileFingerprint: input.sourceProfileFingerprint, regionProfileVersion: input.regionProfileVersion,
    promptProfileVersion: input.promptProfileVersion, modelProfileVersion: input.modelProfileVersion,
    immutableFacts: input.immutableFacts.map((fact, index) =>
      drift && index === 0 ? { ...fact, value: 'Different Product' } : fact),
    title: { claimStrength: 'SOFT', text: 'Fixture Product', evidenceBlockIds: [] },
    summary: { claimStrength: 'SOFT', text: 'Visible facts.', evidenceBlockIds: [] },
    visibleFeatures: input.inputMode === 'TEXT_GROUNDED' ? [] : [{
      claimStrength: 'HARD', text: 'Visible feature.', evidenceBlockIds: [evidenceId],
    }],
    ...(input.inputMode === 'TEXT_GROUNDED' ? { groundedFacts: input.immutableFacts.map((fact) => ({
      claimStrength: 'HARD' as const, text: fact.value, evidenceBlockIds: [...fact.evidenceBlockIds],
    })) } : {}),
    disclaimer: { claimStrength: 'SOFT', text: 'Image evidence only.', evidenceBlockIds: [] },
    cta: { claimStrength: 'SOFT', text: 'Contact us.', evidenceBlockIds: [] },
  }
}

function identity(providerId: string, modelId: string, profileVersion: string, letter: string): ContentAssetProviderIdentity {
  return { providerId, modelId, modelVersion: '2026-08-24', profileVersion,
    templateVersion: null, promptFingerprint: sha(letter) }
}

function checkpoint(
  step: ContentAssetWorkflowCheckpointStep,
  overrides: Partial<ContentAssetWorkflowCheckpoint> = {},
): ContentAssetWorkflowCheckpoint {
  return {
    checkpointId: randomUUID(), jobId, step, status: 'PENDING', jobGeneration: 0, attemptNumber: 0,
    resourceVersion: 0, inputFingerprint: null, outputFingerprint: null, providerId: null, modelId: null,
    modelVersion: null, profileVersion: null, templateVersion: null, promptFingerprint: null,
    providerRequestKeyHash: null, providerOperationId: null, failureCode: null, startedAt: null,
    finishedAt: null, updatedAt: '2026-08-24T00:00:00.000Z', ...overrides,
  }
}

function hash(value: Uint8Array) { return createHash('sha256').update(value).digest('hex') }
function hashText(value: string) { return createHash('sha256').update(value).digest('hex') }
