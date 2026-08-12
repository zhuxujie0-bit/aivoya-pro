import { describe, expect, it } from 'vitest'

import { createXiweiReflectionGenerator } from './xiwei-reflection-generator.js'

describe('Xiwei Reflection generator', () => {
  it('only produces evidence-grounding guidance for the verified evidence-validation failure code', async () => {
    const generator = createXiweiReflectionGenerator()
    const input = {
      run: { id: 'run-1', status: 'FAILED', businessOutcome: 'FAILURE' },
      summary: { id: 'summary-1', kind: 'FINAL' as const, majorEvent: false,
        contentHash: 'a'.repeat(64), safeErrorCode: 'STORAGE_TIMEOUT' },
      signals: {}, eligibilityCode: 'IMPORTANT_FAILURE' as const,
    }
    await expect(generator.generate(input)).resolves.toEqual([])
    await expect(generator.generate({
      ...input, summary: { ...input.summary, safeErrorCode: 'PARSE_INVALID_EVIDENCE' },
    })).resolves.toEqual([expect.objectContaining({
      reason: 'IMPORTANT_FAILURE', metadata: expect.objectContaining({
        sourceFailureCode: 'PARSE_INVALID_EVIDENCE',
      }),
    })])
  })
})
