import type { RegionalCopyModelRequest } from '@aivoya/buyer-qualification'
import type { ContentAssetRegionalCopyModelResponse } from '@aivoya/contracts'
import { describe, expect, it, vi } from 'vitest'

import type { ProcessorContext } from './job-processor.js'
import {
  ContentAssetRegionalCopyProcessor,
  regionalCopyBundleIdempotencyKey,
  type ContentAssetRegionalCopyArtifactStore,
  type ContentAssetRegionalCopyBundleInput,
  type RegionalCopyModelPortFactory,
  type StoredContentAssetRegionalCopyBundle,
} from './content-asset-regional-copy.processor.js'

const identityEvidenceId = `visual:${'a'.repeat(64)}`
const featureEvidenceId = `visual:${'b'.repeat(64)}`

describe('ContentAssetRegionalCopyProcessor', () => {
  it('generates zh-CN then en-US independently from one immutable source and commits one versioned bundle', async () => {
    const fixture = createFixture()

    const result = await fixture.processor.execute(fixture.input, fixture.context)

    expect(fixture.seen.map(({ locale }) => locale)).toEqual(['zh-CN', 'en-US'])
    expect(fixture.seen[0]!.immutableFacts).toEqual(fixture.seen[1]!.immutableFacts)
    expect(fixture.seen[0]!.productProfile).toEqual(fixture.seen[1]!.productProfile)
    expect(fixture.seen[0]!.regionProfileVersion).toBe('region-zh-CN/1')
    expect(fixture.seen[1]!.regionProfileVersion).toBe('region-en-US/1')
    expect(result).toMatchObject({
      type: 'content.asset-regional-copy-bundle.v1',
      payload: {
        artifactId: 'regional-copy-artifact-1',
        artifactVersion: 1,
        sourceProfileFingerprint: fixture.input.sourceProfileFingerprint,
        locales: ['zh-CN', 'en-US'],
        provider: 'deepseek',
        model: 'deepseek-v4-flash',
        modelProfileVersion: 'deepseek/v4-flash/non-thinking-v1',
        promptProfileVersion: 'regional-copy/prompt-1',
        regionProfileVersions: {
          'zh-CN': 'region-zh-CN/1',
          'en-US': 'region-en-US/1',
        },
      },
    })
    expect(fixture.completed?.artifact).toMatchObject({
      schemaVersion: 'content-asset-regional-copy-bundle/1',
      artifactVersion: 1,
      provider: 'deepseek',
      model: 'deepseek-v4-flash',
      modelProfileVersion: 'deepseek/v4-flash/non-thinking-v1',
      promptProfileVersion: 'regional-copy/prompt-1',
      regionProfileVersions: {
        'zh-CN': 'region-zh-CN/1',
        'en-US': 'region-en-US/1',
      },
    })
    expect(fixture.completed?.artifact.copies['zh-CN'].summary.text)
      .not.toBe(fixture.completed?.artifact.copies['en-US'].summary.text)
    expect(fixture.progress).toEqual([10, 45, 80, 95])
  })

  it('derives the same idempotency key when evidence and immutable facts arrive in a different order', () => {
    const left = bundleInput()
    const right = bundleInput()
    right.evidenceRefs.reverse()
    right.immutableFacts.reverse()
    right.immutableFacts[0]!.evidenceBlockIds.reverse()

    expect(regionalCopyBundleIdempotencyKey(left)).toBe(regionalCopyBundleIdempotencyKey(right))
  })

  it('returns a stored successful artifact without repeating either provider call', async () => {
    const fixture = createFixture()
    await fixture.processor.execute(fixture.input, fixture.context)
    const callsAfterFirst = fixture.generate.mock.calls.length

    const replay = await fixture.processor.execute(fixture.input, fixture.context)

    expect(replay.payload).toEqual(fixture.result.payload)
    expect(fixture.generate).toHaveBeenCalledTimes(callsAfterFirst)
    expect(fixture.complete).toHaveBeenCalledTimes(1)
  })

  it('records a terminal bundle failure when one locale fails and never reports partial success', async () => {
    const fixture = createFixture({ failLocale: 'en-US' })

    await expect(fixture.processor.execute(fixture.input, fixture.context)).rejects.toMatchObject({
      code: 'CONTENT_ASSET_REGIONAL_COPY_MODEL_FAILED',
      retryable: false,
    })

    expect(fixture.failed).toMatchObject({
      errorCode: 'CONTENT_ASSET_REGIONAL_COPY_MODEL_FAILED',
      completedLocales: ['zh-CN'],
    })
    expect(fixture.complete).not.toHaveBeenCalled()
    expect(fixture.artifact).toBeUndefined()
  })

  it('rejects malformed model output, persists the schema terminal, and does not expose raw output', async () => {
    const fixture = createFixture({ malformedLocale: 'zh-CN' })

    const error = await fixture.processor.execute(fixture.input, fixture.context)
      .catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      code: 'CONTENT_ASSET_REGIONAL_COPY_OUTPUT_INVALID',
      retryable: false,
    })
    expect(fixture.failed).toMatchObject({
      errorCode: 'CONTENT_ASSET_REGIONAL_COPY_OUTPUT_INVALID',
      completedLocales: [],
    })
    expect(JSON.stringify(fixture.failed)).not.toContain('private malformed provider response')
  })

  it('rejects a bundle whose configured model profile differs from the immutable job input', async () => {
    const fixture = createFixture()
    fixture.input.modelProfileVersion = 'another-model/profile-2'

    await expect(fixture.processor.execute(fixture.input, fixture.context)).rejects.toMatchObject({
      code: 'CONTENT_ASSET_REGIONAL_COPY_PROFILE_MISMATCH',
      retryable: false,
    })
    expect(fixture.generate).not.toHaveBeenCalled()
    expect(fixture.acquire).not.toHaveBeenCalled()
  })
})

function createFixture(options: {
  failLocale?: 'zh-CN' | 'en-US'
  malformedLocale?: 'zh-CN' | 'en-US'
} = {}) {
  const input = bundleInput()
  const progress: number[] = []
  const seen: RegionalCopyModelRequest[] = []
  let artifact: StoredContentAssetRegionalCopyBundle | undefined
  let completed: Parameters<ContentAssetRegionalCopyArtifactStore['complete']>[0] | undefined
  let failed: Parameters<ContentAssetRegionalCopyArtifactStore['fail']>[0] | undefined
  const generate = vi.fn(async (request: RegionalCopyModelRequest) => {
    seen.push(request)
    if (request.locale === options.failLocale) throw new Error('private provider error')
    if (request.locale === options.malformedLocale) return { private: 'private malformed provider response' }
    return modelResponse(request.locale)
  })
  const factory: RegionalCopyModelPortFactory = {
    profile: {
      provider: 'deepseek',
      model: 'deepseek-v4-flash',
      modelProfileVersion: 'deepseek/v4-flash/non-thinking-v1',
    },
    create: () => ({ generate }),
  }
  const acquire = vi.fn(async () => artifact
    ? { status: 'SUCCEEDED' as const, artifact }
    : failed
      ? { status: 'FAILED' as const, errorCode: failed.errorCode }
      : { status: 'ACQUIRED' as const })
  const complete = vi.fn(async (record: Parameters<ContentAssetRegionalCopyArtifactStore['complete']>[0]) => {
    completed = record
    artifact = {
      id: 'regional-copy-artifact-1',
      version: 1,
      artifact: record.artifact,
    }
    return artifact
  })
  const fail = vi.fn(async (record: Parameters<ContentAssetRegionalCopyArtifactStore['fail']>[0]) => {
    failed = record
  })
  const artifacts: ContentAssetRegionalCopyArtifactStore = { acquire, complete, fail }
  const processor = new ContentAssetRegionalCopyProcessor({ modelPorts: factory, artifacts })
  const context: ProcessorContext = {
    tenantId: '00000000-0000-4000-8000-000000000001',
    jobId: '00000000-0000-4000-8000-000000000002',
    generation: 0,
    attemptNumber: 1,
    maxAttempts: 3,
    signal: new AbortController().signal,
    reportProgress: async (value) => { progress.push(value) },
  }
  return {
    input, progress, seen, generate, acquire, complete, fail, artifacts, processor, context,
    get artifact() { return artifact },
    get completed() { return completed },
    get failed() { return failed },
    get result() {
      if (!artifact) throw new Error('fixture has no successful artifact')
      return {
        type: 'content.asset-regional-copy-bundle.v1',
        payload: {
          artifactId: artifact.id,
          artifactVersion: artifact.version,
          artifactFingerprint: artifact.artifact.artifactFingerprint,
          sourceProfileFingerprint: artifact.artifact.sourceProfileFingerprint,
          locales: ['zh-CN', 'en-US'],
          provider: artifact.artifact.provider,
          model: artifact.artifact.model,
          modelProfileVersion: artifact.artifact.modelProfileVersion,
          promptProfileVersion: artifact.artifact.promptProfileVersion,
          regionProfileVersions: artifact.artifact.regionProfileVersions,
          copyFingerprints: {
            'zh-CN': artifact.artifact.copies['zh-CN'].semanticOutputFingerprint,
            'en-US': artifact.artifact.copies['en-US'].semanticOutputFingerprint,
          },
        },
      }
    },
  }
}

function bundleInput(): ContentAssetRegionalCopyBundleInput {
  return {
    schemaVersion: 'content-asset-regional-copy-bundle-input/1',
    profileReviewStatus: 'PENDING_REVIEW',
    sourceProfileFingerprint: 'd'.repeat(64),
    promptProfileVersion: 'regional-copy/prompt-1',
    modelProfileVersion: 'deepseek/v4-flash/non-thinking-v1',
    regionProfileVersions: {
      'zh-CN': 'region-zh-CN/1',
      'en-US': 'region-en-US/1',
    },
    productProfile: {
      schemaVersion: 'content-asset-product-profile/1',
      productName: {
        state: 'OBSERVED', value: 'ANKER PRIME A2345',
        evidenceBlockIds: [identityEvidenceId], confidence: 0.98,
      },
      category: { state: 'UNKNOWN', reason: 'No category label is readable' },
      visibleFeatures: [{
        state: 'OBSERVED', value: 'two visible USB-C ports',
        evidenceBlockIds: [featureEvidenceId], confidence: 0.95,
      }],
      sensitiveFindings: [],
    },
    evidenceRefs: [
      { evidenceBlockId: featureEvidenceId, category: 'INTERFACE', publicUse: 'ALLOW' },
      { evidenceBlockId: identityEvidenceId, category: 'PRODUCT_IDENTITY', publicUse: 'ALLOW' },
    ],
    immutableFacts: [
      { factId: 'visible-ports', value: '2 USB-C ports', evidenceBlockIds: [featureEvidenceId] },
      { factId: 'model-number', value: 'A2345', evidenceBlockIds: [identityEvidenceId] },
    ],
  }
}

function modelResponse(locale: 'zh-CN' | 'en-US'): ContentAssetRegionalCopyModelResponse {
  return {
    title: { claimStrength: 'HARD', text: 'ANKER PRIME A2345', evidenceBlockIds: [identityEvidenceId] },
    summary: {
      claimStrength: 'SOFT',
      text: locale === 'zh-CN' ? '清晰呈现可见产品信息。' : 'A clear presentation of visible product details.',
      evidenceBlockIds: [],
    },
    visibleFeatures: [{
      claimStrength: 'HARD',
      text: locale === 'zh-CN' ? '可见 2 个 USB-C 接口' : 'There are 2 USB-C ports visible',
      evidenceBlockIds: [featureEvidenceId],
    }],
    disclaimer: {
      claimStrength: 'SOFT',
      text: locale === 'zh-CN' ? '正式规格以后续资料为准。' : 'Formal specifications require supporting documents.',
      evidenceBlockIds: [],
    },
    cta: {
      claimStrength: 'SOFT',
      text: locale === 'zh-CN' ? '联系我们获取核验资料。' : 'Contact us for verified product details.',
      evidenceBlockIds: [],
    },
  }
}
