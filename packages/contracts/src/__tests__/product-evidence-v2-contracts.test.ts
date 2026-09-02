import { describe, expect, it } from 'vitest'

import {
  PRODUCT_PREPARE_EVIDENCE_JOB_TYPE,
  productEvidenceBusinessOutcomeSchema,
  productEvidenceProfileSchema,
  productPrepareEvidenceJobInputSchema,
  productPrepareEvidenceJobResultSchema,
  jobEnvelopeSchema,
  jobViewSchema,
} from '../index.js'

const JOB_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a10'
const TENANT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a11'
const PRODUCT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a12'
const FILE_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a13'
const PARSE_JOB_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a14'
const HASH = 'a'.repeat(64)
const NOW = '2026-09-02T08:00:00.000Z'

describe('product evidence V2 job contracts', () => {
  it('accepts only the allowlisted profiles and the versioned preparation request', () => {
    expect(productEvidenceProfileSchema.options).toEqual(['TEXT', 'TABLE', 'METADATA', 'OCR', 'VISION'])
    const request = productPrepareEvidenceJobInputSchema.parse({
      parseJobId: PARSE_JOB_ID,
      // The public request need not be sorted; persistence canonicalizes it before hashing.
      profiles: ['VISION', 'TEXT', 'METADATA'],
      parserVersion: 'parser/1',
      preprocessVersion: 'preprocess/1',
      modelVersion: 'model/1',
      promptVersion: 'prompt/1',
    })
    expect(request.profiles).toEqual(['VISION', 'TEXT', 'METADATA'])
    expect(() => productPrepareEvidenceJobInputSchema.parse({
      ...request,
      profiles: ['TEXT', 'TEXT'],
    })).toThrow()
    expect(() => productPrepareEvidenceJobInputSchema.parse({
      ...request,
      profiles: ['PROVIDER_X'],
    })).toThrow()
  })

  it('discriminates the new job envelope and truthful business outcomes', () => {
    expect(jobEnvelopeSchema.parse({
      jobId: JOB_ID,
      tenantId: TENANT_ID,
      generation: 0,
      type: PRODUCT_PREPARE_EVIDENCE_JOB_TYPE,
      schemaVersion: 1,
    }).type).toBe(PRODUCT_PREPARE_EVIDENCE_JOB_TYPE)

    for (const outcome of ['COMPLETE', 'PARTIAL', 'NEEDS_REVIEW', 'NEEDS_OCR', 'NEEDS_VISION', 'UNUSABLE']) {
      expect(productEvidenceBusinessOutcomeSchema.parse(outcome)).toBe(outcome)
      expect(productPrepareEvidenceJobResultSchema.parse({
        productId: PRODUCT_ID,
        productFileId: FILE_ID,
        sourceFileSha256: HASH,
        businessOutcome: outcome,
      }).businessOutcome).toBe(outcome)
    }
    expect(() => productEvidenceBusinessOutcomeSchema.parse('FALSE')).toThrow()

    const base = {
      id: JOB_ID,
      status: 'SUCCEEDED' as const,
      generation: 0,
      attempts: 1,
      progress: 100,
      errorCode: null,
      createdAt: NOW,
      updatedAt: NOW,
    }
    expect(jobViewSchema.parse({
      ...base,
      type: PRODUCT_PREPARE_EVIDENCE_JOB_TYPE,
      result: {
        productId: PRODUCT_ID,
        productFileId: FILE_ID,
        sourceFileSha256: HASH,
        businessOutcome: 'PARTIAL',
      },
    }).type).toBe(PRODUCT_PREPARE_EVIDENCE_JOB_TYPE)
  })
})
