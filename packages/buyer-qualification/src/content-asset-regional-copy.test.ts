import { describe, expect, test } from 'vitest'

import type {
  ContentAssetRegionalCopyInput,
  ContentAssetRegionalCopyModelResponse,
} from '@aivoya/contracts'

import {
  compileContentAssetRegionalCopy,
  validateContentAssetRegionalCopy,
  type RegionalCopyModelPort,
} from './content-asset-regional-copy.js'

const identityEvidenceId = `visual:${'a'.repeat(64)}`
const featureEvidenceId = `visual:${'b'.repeat(64)}`
const sensitiveEvidenceId = `visual:${'c'.repeat(64)}`

function input(locale: 'zh-CN' | 'en-US'): ContentAssetRegionalCopyInput {
  return {
    schemaVersion: 'content-asset-regional-copy-input/1',
    locale,
    profileReviewStatus: 'PENDING_REVIEW',
    sourceProfileFingerprint: 'd'.repeat(64),
    regionProfileVersion: 'region-profile/1',
    companyVoiceVersion: 'company-voice/1',
    promptProfileVersion: 'regional-copy-prompt/1',
    modelProfileVersion: 'regional-copy-model/1',
    productProfile: {
      schemaVersion: 'content-asset-product-profile/1',
      productName: {
        state: 'OBSERVED',
        value: 'ANKER PRIME A2345',
        evidenceBlockIds: [identityEvidenceId],
        confidence: 0.98,
      },
      category: { state: 'UNKNOWN', reason: 'No category label is readable' },
      visibleFeatures: [{
        state: 'OBSERVED',
        value: 'two visible USB-C ports',
        evidenceBlockIds: [featureEvidenceId],
        confidence: 0.95,
      }],
      sensitiveFindings: [{
        category: 'SUPPLIER_INFORMATION',
        evidenceBlockIds: [sensitiveEvidenceId],
        action: 'REDACT',
      }],
    },
    evidenceRefs: [
      { evidenceBlockId: identityEvidenceId, category: 'PRODUCT_IDENTITY', publicUse: 'ALLOW' },
      { evidenceBlockId: featureEvidenceId, category: 'INTERFACE', publicUse: 'ALLOW' },
      { evidenceBlockId: sensitiveEvidenceId, category: 'SENSITIVE', publicUse: 'REDACT' },
    ],
    immutableFacts: [{
      factId: 'model-number',
      value: 'A2345',
      evidenceBlockIds: [identityEvidenceId],
    }],
  }
}

function response(locale: 'zh-CN' | 'en-US'): ContentAssetRegionalCopyModelResponse {
  return {
    title: {
      claimStrength: 'HARD',
      text: 'ANKER PRIME A2345',
      evidenceBlockIds: [identityEvidenceId],
    },
    summary: {
      claimStrength: 'SOFT',
      text: locale === 'zh-CN' ? '为产品介绍提供清晰、克制的表达。' : 'A clear, restrained presentation for product review.',
      evidenceBlockIds: [],
    },
    visibleFeatures: [{
      claimStrength: 'HARD',
      text: locale === 'zh-CN' ? '可见两个 USB-C 接口' : 'Two visible USB-C ports',
      evidenceBlockIds: [featureEvidenceId],
    }],
    disclaimer: {
      claimStrength: 'SOFT',
      text: locale === 'zh-CN' ? '正式规格以后续资料为准。' : 'Formal specifications require supporting documentation.',
      evidenceBlockIds: [],
    },
    cta: {
      claimStrength: 'SOFT',
      text: locale === 'zh-CN' ? '联系我们获取核验后的产品资料。' : 'Contact us for verified product details.',
      evidenceBlockIds: [],
    },
  }
}

function fakePort(generate: RegionalCopyModelPort['generate']): RegionalCopyModelPort {
  return { generate }
}

describe('content asset regional copy compiler', () => {
  test('compiles zh-CN and en-US independently while preserving immutable facts', async () => {
    const port = fakePort(async (request) => response(request.locale))

    const zh = await compileContentAssetRegionalCopy(input('zh-CN'), port)
    const en = await compileContentAssetRegionalCopy(input('en-US'), port)

    expect(zh.status).toBe('SUCCEEDED')
    expect(en.status).toBe('SUCCEEDED')
    if (zh.status !== 'SUCCEEDED' || en.status !== 'SUCCEEDED') return
    expect(zh.copy.summary.text).not.toBe(en.copy.summary.text)
    expect(zh.copy.immutableFacts).toEqual(en.copy.immutableFacts)
    expect(zh.copy).not.toHaveProperty('translationOf')
    expect(zh.copy.semanticOutputFingerprint).toMatch(/^[a-f0-9]{64}$/u)
  })

  test('passes the fixed semantic precedence and no provider payload to the injected port', async () => {
    let seen: unknown
    const result = await compileContentAssetRegionalCopy(input('en-US'), fakePort(async (request) => {
      seen = request
      return response('en-US')
    }))

    expect(result.status).toBe('SUCCEEDED')
    expect(seen).toMatchObject({
      locale: 'en-US',
      semanticPrecedence: [
        'FACT_AND_COMPLIANCE',
        'LOCALE',
        'COMPANY_VOICE',
        'PRODUCT_FAMILY',
        'GENERIC',
      ],
    })
    expect(seen).not.toHaveProperty('providerPayload')
    expect(seen).not.toHaveProperty('model')
  })

  test('rejects a hard claim tied to sensitive or redacted evidence', () => {
    const unsafe = response('en-US')
    unsafe.visibleFeatures = [{
      claimStrength: 'HARD',
      text: 'Supplier identity is visible',
      evidenceBlockIds: [sensitiveEvidenceId],
    }]

    expect(() => validateContentAssetRegionalCopy(input('en-US'), unsafe))
      .toThrowError('CONTENT_ASSET_REGIONAL_COPY_EVIDENCE_INVALID')
  })

  test('does not allow UNKNOWN profile fields to become hard claims', () => {
    const unknownInput = input('en-US')
    unknownInput.productProfile = {
      ...unknownInput.productProfile,
      productName: { state: 'UNKNOWN', reason: 'No name is readable' },
      visibleFeatures: [],
    }
    const invented = response('en-US')
    invented.title = {
      claimStrength: 'HARD',
      text: 'A premium charging device',
      evidenceBlockIds: [featureEvidenceId],
    }
    invented.visibleFeatures = []

    expect(() => validateContentAssetRegionalCopy(unknownInput, invented))
      .toThrowError('CONTENT_ASSET_REGIONAL_COPY_EVIDENCE_INVALID')
  })

  test('returns a stable terminal when the model throws or returns malformed output', async () => {
    const failed = await compileContentAssetRegionalCopy(input('zh-CN'), fakePort(async () => {
      throw new Error('provider-specific secret')
    }))
    const malformed = await compileContentAssetRegionalCopy(input('zh-CN'), fakePort(async () => ({ title: 'bad' })))

    expect(failed).toEqual({
      status: 'FAILED',
      errorCode: 'CONTENT_ASSET_REGIONAL_COPY_MODEL_FAILED',
    })
    expect(malformed).toEqual({
      status: 'FAILED',
      errorCode: 'CONTENT_ASSET_REGIONAL_COPY_OUTPUT_INVALID',
    })
  })

  test('rejects a numeric hard claim that is absent from shared immutable facts', () => {
    const invented = response('en-US')
    invented.summary = {
      claimStrength: 'HARD',
      text: 'Delivers 100 W output',
      evidenceBlockIds: [featureEvidenceId],
    }

    expect(() => validateContentAssetRegionalCopy(input('en-US'), invented))
      .toThrowError('CONTENT_ASSET_REGIONAL_COPY_IMMUTABLE_FACT_INVALID')
  })
})
