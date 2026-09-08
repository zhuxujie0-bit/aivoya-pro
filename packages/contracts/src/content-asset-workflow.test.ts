import { describe, expect, it } from 'vitest'

import {
  CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS,
  CONTENT_ASSET_WORKFLOW_MANIFEST_SCHEMA_VERSION,
  computeContentAssetWorkflowManifestFingerprint,
  contentAssetWorkflowArtifactSchema,
  contentAssetWorkflowCheckpointSchema,
  contentAssetWorkflowJobInputSchema,
  contentAssetWorkflowJobResultSchema,
  contentAssetWorkflowManifestSchema,
  contentAssetWorkflowRequestSchema,
  contentAssetGenerationRequestSchema,
  isContentAssetWorkflowTerminalStatus,
  validateContentAssetWorkflowManifestClosure,
  validateContentAssetWorkflowCheckpointProvenance,
  validateContentAssetWorkflowTopology,
  type ContentAssetWorkflowArtifact,
} from './content-asset-workflow.js'

const jobId = '11111111-1111-4111-8111-111111111111'
const productId = '55555555-5555-4555-8555-555555555555'
const sourceFileA = '22222222-2222-4222-8222-222222222222'
const sourceFileB = '33333333-3333-4333-8333-333333333333'
const sourceFileC = '44444444-4444-4444-8444-444444444444'
const sha = (letter: string) => letter.repeat(64)

const generationRequest = {
  productId,
  sourceFileIds: [sourceFileA, sourceFileB],
  generationType: 'POSTER' as const,
  parameters: {
    locale: 'en-US',
    targetMarket: 'United States',
    aspectRatio: '4:5',
    durationSeconds: 60,
  },
}

describe('content asset workflow request', () => {
  it.each(['POSTER', 'PRODUCT_MANUAL', 'FACTORY_TOUR', 'DIGITAL_HUMAN'] as const)(
    'accepts the bounded public request for %s',
    (generationType) => {
      expect(contentAssetGenerationRequestSchema.parse({ ...generationRequest, generationType }))
        .toEqual({ ...generationRequest, generationType })
    },
  )

  it('defaults omitted or empty sources to automatic selection while keeping explicit sources bounded and unique', () => {
    expect(contentAssetGenerationRequestSchema.safeParse({
      productId,
      generationType: generationRequest.generationType,
      parameters: generationRequest.parameters,
    }).success).toBe(true)
    expect(contentAssetGenerationRequestSchema.safeParse({
      ...generationRequest,
      sourceFileIds: [],
    }).success).toBe(true)
    expect(contentAssetGenerationRequestSchema.safeParse({
      ...generationRequest,
      sourceFileIds: [sourceFileA],
    }).success).toBe(true)
    for (const sourceFileIds of [
      [sourceFileA, sourceFileA],
      [sourceFileA, sourceFileB, sourceFileC],
    ]) {
      expect(contentAssetGenerationRequestSchema.safeParse({
        ...generationRequest,
        sourceFileIds,
      }).success).toBe(false)
    }
    expect(contentAssetGenerationRequestSchema.safeParse({
      sourceUploadIds: [sourceFileA],
      generationType: 'POSTER',
    }).success).toBe(false)
  })

  it('accepts every resolved image upload without an eight-source ceiling', () => {
    const sourceUploadIds = Array.from(
      { length: 9 },
      (_, index) => `60000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    )

    expect(contentAssetWorkflowRequestSchema.parse({ inputMode: 'VISUAL_REFERENCE', sourceUploadIds }))
      .toEqual({ inputMode: 'VISUAL_REFERENCE', sourceUploadIds })
  })

  it('accepts up to eight derived evidence images when no image upload exists', () => {
    const evidenceAssetSha256s = Array.from({ length: 8 }, (_, index) => sha(String(index)))
    expect(contentAssetWorkflowRequestSchema.parse({
      inputMode: 'VISUAL_REFERENCE', sourceUploadIds: [], evidenceAssetSha256s,
    })).toEqual({ inputMode: 'VISUAL_REFERENCE', sourceUploadIds: [], evidenceAssetSha256s })
    expect(contentAssetWorkflowRequestSchema.safeParse({
      inputMode: 'VISUAL_REFERENCE', sourceUploadIds: [],
    }).success).toBe(false)
    expect(contentAssetWorkflowRequestSchema.safeParse({
      inputMode: 'VISUAL_REFERENCE', sourceUploadIds: [], evidenceAssetSha256s: [...evidenceAssetSha256s, sha('a')],
    }).success).toBe(false)
  })

  it('bounds every optional public parameter and rejects arbitrary parameters', () => {
    const invalidParameters = [
      { locale: 'x' },
      { locale: 'x'.repeat(36) },
      { targetMarket: 'x'.repeat(65) },
      { aspectRatio: 'auto' },
      { aspectRatio: '12345:1' },
      { durationSeconds: 0 },
      { durationSeconds: 601 },
      { durationSeconds: 1.5 },
      { style: 'provider-specific' },
    ]
    for (const parameters of invalidParameters) {
      expect(contentAssetGenerationRequestSchema.safeParse({
        ...generationRequest,
        parameters,
      }).success).toBe(false)
    }
  })

  it.each([
    'tenantId',
    'tenant',
    'providerId',
    'provider',
    'modelId',
    'model',
    'prompt',
    'executionMode',
    'execution_mode',
    'execution-mode',
  ])('rejects the caller-controlled %s field at every request boundary', (field) => {
    expect(contentAssetGenerationRequestSchema.safeParse({
      ...generationRequest,
      [field]: 'caller-controlled',
    }).success).toBe(false)
    expect(contentAssetGenerationRequestSchema.safeParse({
      ...generationRequest,
      parameters: {
        ...generationRequest.parameters,
        [field]: 'caller-controlled',
      },
    }).success).toBe(false)
  })

  it('keeps every terminal background-job state explicit', () => {
    expect(['SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED'].map(isContentAssetWorkflowTerminalStatus))
      .toEqual([true, true, true, true])
    expect(['ACCEPTED', 'QUEUED', 'RUNNING'].map(isContentAssetWorkflowTerminalStatus))
      .toEqual([false, false, false])
  })

  it('binds a queue input to one workflow run and returns exactly both PDF downloads', () => {
    expect(contentAssetWorkflowJobInputSchema.parse({ workflowRunId: jobId }))
      .toEqual({ workflowRunId: jobId })
    expect(contentAssetWorkflowJobResultSchema.safeParse({
      manifestArtifactId: '70000000-0000-4000-8000-000000000001',
      manifestFingerprint: sha('a'),
      generatedImageArtifactId: '70000000-0000-4000-8000-000000000002',
      pdfArtifacts: [
        {
          locale: 'zh-CN',
          artifactId: '70000000-0000-4000-8000-000000000003',
          contentFingerprint: sha('b'),
        },
        {
          locale: 'en-US',
          artifactId: '70000000-0000-4000-8000-000000000004',
          contentFingerprint: sha('c'),
        },
      ],
    }).success).toBe(true)
    expect(contentAssetWorkflowJobResultSchema.safeParse({
      manifestArtifactId: '70000000-0000-4000-8000-000000000001',
      manifestFingerprint: sha('a'),
      generatedImageArtifactId: '70000000-0000-4000-8000-000000000002',
      pdfArtifacts: [{
        locale: 'zh-CN',
        artifactId: '70000000-0000-4000-8000-000000000003',
        contentFingerprint: sha('b'),
      }],
    }).success).toBe(false)
  })
})

describe('content asset workflow checkpoint', () => {
  const base = {
    checkpointId: '44444444-4444-4444-8444-444444444444',
    jobId,
    step: 'IMAGE_GENERATION' as const,
    status: 'WAITING_PROVIDER' as const,
    jobGeneration: 0,
    attemptNumber: 1,
    resourceVersion: 2,
    inputFingerprint: sha('a'),
    outputFingerprint: null,
    providerId: 'openai',
    modelId: 'gpt-image-2',
    modelVersion: '2026-08-01',
    profileVersion: 'image-profile/1',
    templateVersion: null,
    promptFingerprint: sha('b'),
    providerRequestKeyHash: sha('c'),
    providerOperationId: 'provider-job-123',
    failureCode: null,
    startedAt: '2026-08-24T10:00:00.000Z',
    finishedAt: null,
    updatedAt: '2026-08-24T10:01:00.000Z',
  }

  it('requires a recoverable provider identity while waiting', () => {
    expect(contentAssetWorkflowCheckpointSchema.safeParse(base).success).toBe(true)
    expect(contentAssetWorkflowCheckpointSchema.safeParse({
      ...base,
      providerOperationId: null,
    }).success).toBe(false)
    expect(contentAssetWorkflowCheckpointSchema.safeParse({
      ...base,
      providerRequestKeyHash: null,
    }).success).toBe(false)
    expect(contentAssetWorkflowCheckpointSchema.safeParse({
      ...base,
      modelVersion: null,
    }).success).toBe(false)
  })

  it('represents an uncertain paid submission without permitting raw prompts or provider bodies', () => {
    expect(contentAssetWorkflowCheckpointSchema.safeParse({
      ...base,
      status: 'SUBMISSION_UNKNOWN',
      providerOperationId: null,
      failureCode: 'PROVIDER_SUBMISSION_UNKNOWN',
      finishedAt: '2026-08-24T10:02:00.000Z',
    }).success).toBe(true)
    expect(contentAssetWorkflowCheckpointSchema.safeParse({
      ...base,
      prompt: 'raw prompt must not persist',
    }).success).toBe(false)
    expect(contentAssetWorkflowCheckpointSchema.safeParse({
      ...base,
      providerRawBody: { id: 'provider-job-123' },
    }).success).toBe(false)
  })
})

describe('content asset workflow artifacts and manifest', () => {
  function artifact(
    artifactId: string,
    artifactKey: string,
    kind: ContentAssetWorkflowArtifact['kind'],
    fingerprint: string,
    locale: 'zh-CN' | 'en-US' | null,
  ): ContentAssetWorkflowArtifact {
    return contentAssetWorkflowArtifactSchema.parse({
      artifactId,
      jobId,
      artifactKey,
      kind,
      locale,
      checkpointStep: kind === 'GENERATED_IMAGE' ? 'IMAGE_GENERATION'
        : kind === 'BROCHURE_SPEC' ? (locale === 'zh-CN' ? 'BROCHURE_SPEC_ZH_CN' : 'BROCHURE_SPEC_EN_US')
          : kind === 'HTML' ? (locale === 'zh-CN' ? 'HTML_ZH_CN' : 'HTML_EN_US')
            : (locale === 'zh-CN' ? 'PDF_ZH_CN' : 'PDF_EN_US'),
      schemaVersion: `content-asset-${kind.toLowerCase()}/1`,
      artifactVersion: '1',
      contentFingerprint: fingerprint,
      sha256: fingerprint,
      filename: `${artifactKey}.bin`,
      mimeType: kind === 'PDF' ? 'application/pdf' : 'application/octet-stream',
      byteSize: '128',
      storageProvider: 's3',
      objectKey: `tenant/job/${artifactKey}`,
      uploadId: null,
      provenance: {
        providerId: kind === 'GENERATED_IMAGE' ? 'openai' : null,
        modelId: kind === 'GENERATED_IMAGE' ? 'gpt-image-2' : null,
        modelVersion: kind === 'GENERATED_IMAGE' ? '2026-08-01' : null,
        profileVersion: 'content-asset-profile/1',
        templateVersion: ['BROCHURE_SPEC', 'HTML', 'PDF'].includes(kind) ? 'light-a4/1' : null,
        promptFingerprint: kind === 'GENERATED_IMAGE' ? sha('f') : null,
      },
      sources: [],
      createdAt: '2026-08-24T10:05:00.000Z',
    })
  }

  const artifacts = [
    artifact('50000000-0000-4000-8000-000000000001', 'generated-image', 'GENERATED_IMAGE', sha('1'), null),
    artifact('50000000-0000-4000-8000-000000000002', 'spec-zh', 'BROCHURE_SPEC', sha('2'), 'zh-CN'),
    artifact('50000000-0000-4000-8000-000000000003', 'spec-en', 'BROCHURE_SPEC', sha('3'), 'en-US'),
    artifact('50000000-0000-4000-8000-000000000004', 'html-zh', 'HTML', sha('4'), 'zh-CN'),
    artifact('50000000-0000-4000-8000-000000000005', 'html-en', 'HTML', sha('5'), 'en-US'),
    artifact('50000000-0000-4000-8000-000000000006', 'pdf-zh', 'PDF', sha('6'), 'zh-CN'),
    artifact('50000000-0000-4000-8000-000000000007', 'pdf-en', 'PDF', sha('7'), 'en-US'),
  ] as const

  function manifest() {
    const unsigned = {
      schemaVersion: CONTENT_ASSET_WORKFLOW_MANIFEST_SCHEMA_VERSION,
      jobId,
      workflowVersion: 'content-asset-workflow/1',
      inputFingerprint: sha('0'),
      artifacts: artifacts.map(({ artifactId, kind, locale, contentFingerprint }) => ({
        artifactId,
        kind,
        locale,
        contentFingerprint,
      })),
    }
    return {
      ...unsigned,
      manifestFingerprint: computeContentAssetWorkflowManifestFingerprint(unsigned),
    }
  }

  it('requires locale only on locale-specific artifacts', () => {
    expect(() => artifact(
      '60000000-0000-4000-8000-000000000001',
      'pdf-without-locale',
      'PDF',
      sha('8'),
      null,
    )).toThrow(/locale/u)
    expect(contentAssetWorkflowArtifactSchema.safeParse({
      ...artifacts[0],
      locale: 'zh-CN',
    }).success).toBe(false)
  })

  it('requires complete model and template provenance for generated and rendered outputs', () => {
    expect(contentAssetWorkflowArtifactSchema.safeParse({
      ...artifacts[0],
      provenance: { ...artifacts[0].provenance, modelId: null },
    }).success).toBe(false)
    expect(contentAssetWorkflowArtifactSchema.safeParse({
      ...artifacts[5],
      provenance: { ...artifacts[5].provenance, templateVersion: null },
    }).success).toBe(false)
    expect(contentAssetWorkflowArtifactSchema.safeParse({
      ...artifacts[0],
      kind: 'EVIDENCE_BUNDLE',
      checkpointStep: 'EVIDENCE',
      provenance: {
        providerId: null,
        modelId: null,
        modelVersion: null,
        profileVersion: null,
        templateVersion: null,
        promptFingerprint: null,
      },
    }).success).toBe(false)
  })

  it('rejects external URLs and query-bearing object locators', () => {
    expect(contentAssetWorkflowArtifactSchema.safeParse({
      ...artifacts[5],
      objectKey: 'https://cdn.example.test/file.pdf?token=secret',
    }).success).toBe(false)
    expect(contentAssetWorkflowArtifactSchema.safeParse({
      ...artifacts[5],
      objectKey: 'tenant/job/file.pdf?X-Amz-Signature=secret',
    }).success).toBe(false)
    for (const objectKey of ['urn:artifact:123', 'tenant\\job\\file.pdf', 'tenant/./file.pdf']) {
      expect(contentAssetWorkflowArtifactSchema.safeParse({ ...artifacts[5], objectKey }).success).toBe(false)
    }
  })

  it('accepts exactly one generated image and both locale variants of Spec, HTML, and PDF', () => {
    expect(contentAssetWorkflowManifestSchema.parse(manifest()).artifacts).toHaveLength(7)
    const missingEnglishPdf = manifest()
    missingEnglishPdf.artifacts = missingEnglishPdf.artifacts.filter(({ artifactId }) =>
      artifactId !== artifacts[6].artifactId)
    missingEnglishPdf.manifestFingerprint = computeContentAssetWorkflowManifestFingerprint(missingEnglishPdf)
    expect(() => contentAssetWorkflowManifestSchema.parse(missingEnglishPdf)).toThrow(/PDF:en-US/u)
  })

  it('closes every manifest entry over the same run artifact fingerprint', () => {
    expect(() => validateContentAssetWorkflowManifestClosure({
      manifest: manifest(),
      artifacts,
    })).not.toThrow()
    expect(() => validateContentAssetWorkflowManifestClosure({
      manifest: manifest(),
      artifacts: artifacts.map((entry) => entry.kind === 'HTML' && entry.locale === 'en-US'
        ? { ...entry, contentFingerprint: sha('9') }
        : entry),
    })).toThrow(/MANIFEST_ARTIFACT_FINGERPRINT_MISMATCH/u)
  })

  it.each([1, 5, 8, 9])('accepts worker-shaped canonical topology for %i input images', (inputCount) => {
    const fixture = topologyFixture(inputCount)
    expect(validateContentAssetWorkflowTopology(fixture)).toEqual({
      admittedInputArtifactIds: fixture.admittedInputArtifactIds,
      selectedInputArtifactIds: fixture.admittedInputArtifactIds,
    })
  })

  it('accepts partial admission while keeping rejected input artifacts outside evidence and image sources', () => {
    const fixture = topologyFixture(8, [0, 2, 4, 6])
    expect(validateContentAssetWorkflowTopology(fixture)).toEqual({
      admittedInputArtifactIds: fixture.admittedInputArtifactIds,
      selectedInputArtifactIds: fixture.admittedInputArtifactIds,
    })
  })

  it('accepts a generated-only topology only when its evidence root is explicitly text-grounded', () => {
    const fixture = topologyFixture(0, undefined, true)
    expect(validateContentAssetWorkflowTopology(fixture)).toEqual({
      admittedInputArtifactIds: [],
      selectedInputArtifactIds: [],
    })
    const visualEvidence = fixture.artifacts.map((entry) => entry.kind === 'EVIDENCE_BUNDLE'
      ? { ...entry, schemaVersion: 'content-asset-stage-one/1' }
      : entry)
    expect(() => validateContentAssetWorkflowTopology({ ...fixture, artifacts: visualEvidence }))
      .toThrow()
  })

  it('rejects worker-shaped HTML that omits the generated image source', () => {
    const fixture = topologyFixture(5)
    const artifacts = fixture.artifacts.map((entry) => entry.kind === 'HTML' && entry.locale === 'zh-CN'
      ? { ...entry, sources: entry.sources.filter(({ sourceArtifactId }) =>
        sourceArtifactId !== fixture.generatedImageArtifactId) }
      : entry)
    expect(() => validateContentAssetWorkflowTopology({ ...fixture, artifacts }))
      .toThrow(/CONTENT_ASSET_WORKFLOW_TOPOLOGY_INVALID/u)
  })

  it('requires model artifact provenance to match its succeeded checkpoint exactly', () => {
    const fixture = topologyFixture(5)
    const checkpoints = topologyCheckpointFixture(fixture.artifacts)
    expect(() => validateContentAssetWorkflowCheckpointProvenance({
      artifacts: fixture.artifacts,
      checkpoints,
    })).not.toThrow()
    const mismatched = checkpoints.map((checkpoint) => checkpoint.step === 'IMAGE_GENERATION'
      ? { ...checkpoint, modelVersion: 'different-model-version' }
      : checkpoint)
    expect(() => validateContentAssetWorkflowCheckpointProvenance({
      artifacts: fixture.artifacts,
      checkpoints: mismatched,
    })).toThrow(/CONTENT_ASSET_WORKFLOW_PROVENANCE_INVALID/u)
  })

  function topologyFixture(inputCount: number, admittedIndexes?: readonly number[], textGrounded = false) {
    let serial = 100
    const nextId = () => `80000000-0000-4000-8000-${String(serial++).padStart(12, '0')}`
    const fingerprint = (index: number) => index.toString(16).padStart(64, '0')
    const source = (
      artifact: ContentAssetWorkflowArtifact,
      role: 'INPUT' | 'EVIDENCE' | 'DERIVED_FROM' | 'RENDERED_FROM',
    ) => ({ sourceArtifactId: artifact.artifactId, role, sourceFingerprint: artifact.contentFingerprint })
    const create = (input: {
      kind: ContentAssetWorkflowArtifact['kind']
      locale: 'zh-CN' | 'en-US' | null
      checkpointStep: ContentAssetWorkflowArtifact['checkpointStep']
      sources: ContentAssetWorkflowArtifact['sources']
      provenance?: Partial<ContentAssetWorkflowArtifact['provenance']>
      uploadId?: string | null
      artifactKey: string
      contentFingerprint?: string
      schemaVersion?: string
    }) => contentAssetWorkflowArtifactSchema.parse({
      artifactId: nextId(),
      jobId,
      artifactKey: input.artifactKey,
      kind: input.kind,
      locale: input.locale,
      checkpointStep: input.checkpointStep,
      schemaVersion: input.schemaVersion ?? `content-asset-${input.kind.toLowerCase()}/1`,
      artifactVersion: '1',
      contentFingerprint: input.contentFingerprint ?? fingerprint(serial),
      sha256: fingerprint(serial + 100),
      filename: `${input.artifactKey}.bin`,
      mimeType: input.kind === 'PDF' ? 'application/pdf' : 'application/octet-stream',
      byteSize: '128',
      storageProvider: 's3',
      objectKey: `tenant/job/${input.artifactKey}`,
      uploadId: input.uploadId ?? null,
      provenance: {
        providerId: null,
        modelId: null,
        modelVersion: null,
        profileVersion: null,
        templateVersion: null,
        promptFingerprint: null,
        ...input.provenance,
      },
      sources: input.sources,
      createdAt: '2026-08-24T10:05:00.000Z',
    })

    const inputs = Array.from({ length: inputCount }, (_, index) => create({
      kind: 'INPUT_IMAGE',
      locale: null,
      checkpointStep: null,
      sources: [],
      uploadId: `90000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      artifactKey: `input-image:${index}`,
    })).sort((left, right) => left.artifactId.localeCompare(right.artifactId))
    const admitted = (admittedIndexes ?? inputs.map((_, index) => index))
      .map((index) => inputs[index]!)
      .sort((left, right) => left.artifactId.localeCompare(right.artifactId))
    const selected = admitted
    const modelProvenance = {
      providerId: 'provider', modelId: 'model', modelVersion: '2026-08-24',
      profileVersion: 'profile/1', promptFingerprint: sha('f'),
    }
    const evidence = create({
      kind: 'EVIDENCE_BUNDLE', locale: null, checkpointStep: 'EVIDENCE', artifactKey: 'evidence',
      schemaVersion: textGrounded ? 'content-asset-text-grounded-review/1' : undefined,
      provenance: textGrounded ? {} : modelProvenance,
      sources: admitted.map((entry) => source(entry, 'INPUT')),
    })
    const profile = create({
      kind: 'PRODUCT_PROFILE', locale: null, checkpointStep: 'EVIDENCE', artifactKey: 'profile',
      sources: [source(evidence, 'EVIDENCE')],
    })
    const image = create({
      kind: 'GENERATED_IMAGE', locale: null, checkpointStep: 'IMAGE_GENERATION', artifactKey: 'generated-image',
      provenance: modelProvenance,
      sources: [...selected.map((entry) => source(entry, 'INPUT')), source(profile, 'EVIDENCE')],
    })
    const artifacts: ContentAssetWorkflowArtifact[] = [...inputs, evidence, profile, image]
    const manifestSlots: ContentAssetWorkflowArtifact[] = [image]
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const suffix = locale === 'zh-CN' ? 'zh' : 'en'
      const copy = create({
        kind: 'REGIONAL_COPY', locale,
        checkpointStep: locale === 'zh-CN' ? 'REGIONAL_COPY_ZH_CN' : 'REGIONAL_COPY_EN_US',
        artifactKey: `copy-${suffix}`, provenance: modelProvenance,
        sources: [source(profile, 'EVIDENCE')],
      })
      const spec = create({
        kind: 'BROCHURE_SPEC', locale,
        checkpointStep: locale === 'zh-CN' ? 'BROCHURE_SPEC_ZH_CN' : 'BROCHURE_SPEC_EN_US',
        artifactKey: `spec-${suffix}`, provenance: { templateVersion: 'light-a4/1' },
        sources: [source(copy, 'DERIVED_FROM'), source(image, 'DERIVED_FROM')],
      })
      const html = create({
        kind: 'HTML', locale,
        checkpointStep: locale === 'zh-CN' ? 'HTML_ZH_CN' : 'HTML_EN_US',
        artifactKey: `html-${suffix}`, provenance: { templateVersion: 'light-a4/1' },
        sources: [source(spec, 'RENDERED_FROM'), source(image, 'RENDERED_FROM')],
      })
      const pdf = create({
        kind: 'PDF', locale,
        checkpointStep: locale === 'zh-CN' ? 'PDF_ZH_CN' : 'PDF_EN_US',
        artifactKey: `pdf-${suffix}`, provenance: { templateVersion: 'light-a4/1' },
        sources: [source(html, 'RENDERED_FROM')],
      })
      artifacts.push(copy, spec, html, pdf)
      manifestSlots.push(spec, html, pdf)
    }
    const unsigned = {
      schemaVersion: CONTENT_ASSET_WORKFLOW_MANIFEST_SCHEMA_VERSION,
      jobId,
      workflowVersion: 'content-asset-workflow/1',
      inputFingerprint: sha('0'),
      artifacts: manifestSlots.map(({ artifactId, kind, locale, contentFingerprint }) => ({
        artifactId,
        kind: kind as 'GENERATED_IMAGE' | 'BROCHURE_SPEC' | 'HTML' | 'PDF',
        locale,
        contentFingerprint,
      })),
    }
    const manifest = contentAssetWorkflowManifestSchema.parse({
      ...unsigned,
      manifestFingerprint: computeContentAssetWorkflowManifestFingerprint(unsigned),
    })
    const manifestArtifact = create({
      kind: 'MANIFEST', locale: null, checkpointStep: 'MANIFEST', artifactKey: 'manifest',
      contentFingerprint: manifest.manifestFingerprint,
      sources: manifest.artifacts.map((entry) => ({
        sourceArtifactId: entry.artifactId,
        role: 'DERIVED_FROM',
        sourceFingerprint: entry.contentFingerprint,
      })),
    })
    artifacts.push(manifestArtifact)
    return {
      artifacts,
      manifest,
      admittedInputArtifactIds: admitted.map(({ artifactId }) => artifactId),
      generatedImageArtifactId: image.artifactId,
    }
  }

  function topologyCheckpointFixture(artifacts: readonly ContentAssetWorkflowArtifact[]) {
    const modeledArtifact = (step: (typeof CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS)[number]) => {
      if (step === 'EVIDENCE') return artifacts.find(({ kind }) => kind === 'EVIDENCE_BUNDLE')
      if (step === 'IMAGE_GENERATION') return artifacts.find(({ kind }) => kind === 'GENERATED_IMAGE')
      if (step === 'REGIONAL_COPY_ZH_CN') {
        return artifacts.find(({ kind, locale }) => kind === 'REGIONAL_COPY' && locale === 'zh-CN')
      }
      if (step === 'REGIONAL_COPY_EN_US') {
        return artifacts.find(({ kind, locale }) => kind === 'REGIONAL_COPY' && locale === 'en-US')
      }
      return undefined
    }
    return CONTENT_ASSET_WORKFLOW_CHECKPOINT_STEPS.map((step, index) => {
      const artifact = modeledArtifact(step)
      return contentAssetWorkflowCheckpointSchema.parse({
        checkpointId: `a0000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        jobId,
        step,
        status: 'SUCCEEDED',
        jobGeneration: 0,
        attemptNumber: 1,
        resourceVersion: 2,
        inputFingerprint: sha('1'),
        outputFingerprint: sha('2'),
        providerId: artifact?.provenance.providerId ?? null,
        modelId: artifact?.provenance.modelId ?? null,
        modelVersion: artifact?.provenance.modelVersion ?? null,
        profileVersion: artifact?.provenance.profileVersion ?? null,
        templateVersion: artifact?.provenance.templateVersion ?? null,
        promptFingerprint: artifact?.provenance.promptFingerprint ?? null,
        providerRequestKeyHash: artifact ? fingerprintFromIndex(index + 1) : null,
        providerOperationId: null,
        failureCode: null,
        startedAt: '2026-08-24T10:00:00.000Z',
        finishedAt: '2026-08-24T10:01:00.000Z',
        updatedAt: '2026-08-24T10:01:00.000Z',
      })
    })
  }

  function fingerprintFromIndex(index: number): string {
    return index.toString(16).padStart(64, '0')
  }
})
