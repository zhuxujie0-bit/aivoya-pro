import type { LlmProvider } from '@aivoya/provider-sdk'
import { describe, expect, it, vi } from 'vitest'

import { ContentAssetModuleOutputError } from '../types.js'
import {
  DIGITAL_HUMAN_SCRIPT_PROFILE_VERSION,
  generateGroundedDigitalHumanScript,
  validateGroundedDigitalHumanScript,
  type DigitalHumanKnowledgePoint,
} from './grounded-script.js'

const validSentenceTexts = [
  'Procurement teams can review this product using the documented information supplied for the current version.',
  'The available record describes a stainless steel housing and a documented input of 12 kW for evaluation.',
  'These details give technical reviewers a focused starting point for comparing the product with internal requirements.',
  'The description stays within the supplied material and does not assume a particular site or operating environment.',
  'Buyers can confirm how the stated housing material fits their maintenance practices and installation expectations.',
  'They can also compare the documented input with the electrical planning information prepared for their project.',
  'Any final selection can then follow the buyer organization’s own technical review and sourcing approval process.',
  'Further discussion can focus on configuration questions that are directly related to the documented product information.',
]
const validScript = validSentenceTexts.join(' ')

const knowledge: readonly DigitalHumanKnowledgePoint[] = [{
  entryId: 'entry-one',
  versionId: 'version-one',
  versionNumber: 3,
  title: 'Rated input',
  body: validSentenceTexts.join('\n'),
  confidence: 94,
  origin: 'AI_EXTRACTED',
  evidenceIds: ['evidence-one'],
  contentSha256: 'a'.repeat(64),
}]

function citedSentences(overrides: Readonly<{
  index?: number
  text?: string
  knowledgeVersionId?: string
  supportingSpan?: string
}> = {}) {
  return validSentenceTexts.map((text, index) => ({
    text: index === overrides.index && overrides.text !== undefined ? overrides.text : text,
    knowledgeVersionIds: [index === overrides.index && overrides.knowledgeVersionId
      ? overrides.knowledgeVersionId : 'version-one'],
    supportingSpan: index === overrides.index && overrides.supportingSpan !== undefined
      ? overrides.supportingSpan : text,
  }))
}

function modelReturning(value: unknown): LlmProvider & { completeStructured: ReturnType<typeof vi.fn> } {
  return {
    completeStructured: vi.fn(async (input: Parameters<LlmProvider['completeStructured']>[0]) => ({
      value: input.parse(value),
      usage: { inputTokens: 321, outputTokens: 145 },
    })),
  } as unknown as LlmProvider & { completeStructured: ReturnType<typeof vi.fn> }
}

describe('generateGroundedDigitalHumanScript', () => {
  it('generates a cited English script and preserves exact script-model provenance', async () => {
    const llm = modelReturning({
      sentences: citedSentences(),
    })

    const result = await generateGroundedDigitalHumanScript({
      tenantId: 'tenant-one',
      requestId: 'request-one',
      signal: new AbortController().signal,
      llm,
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' },
      knowledge,
    })

    expect(result).toMatchObject({
      text: validScript,
      wordCount: 127,
      knowledgeVersionIds: ['version-one'],
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' },
      profileVersion: DIGITAL_HUMAN_SCRIPT_PROFILE_VERSION,
      tokenUsage: { inputTokens: 321, outputTokens: 145 },
      sentences: expect.arrayContaining([
        expect.objectContaining({
          text: validSentenceTexts[1],
          knowledgeVersionIds: ['version-one'],
          supportingSpan: validSentenceTexts[1],
        }),
      ]),
    })
    expect(result.scriptSha256).toMatch(/^[a-f0-9]{64}$/u)
    expect(result.promptFingerprint).toMatch(/^[a-f0-9]{64}$/u)

    const request = llm.completeStructured.mock.calls[0]?.[0]
    expect(request.messages[0]?.content).toContain('ONLY the supplied Knowledge records')
    expect(request.messages[0]?.content).toContain('120 to 160 English words')
    expect(request.messages[1]?.content).toContain('version-one')
    expect(request.messages[1]?.content).not.toContain('Confidence')
  })

  it('rejects a citation that is not one of the supplied current Knowledge versions', async () => {
    const llm = modelReturning({
      sentences: citedSentences({ index: 0, knowledgeVersionId: 'stale-version' }),
    })

    await expect(generateGroundedDigitalHumanScript({
      tenantId: 'tenant-one',
      requestId: 'request-one',
      signal: new AbortController().signal,
      llm,
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' },
      knowledge,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INVALID' })
  })

  it('rejects a sentence whose claimed supporting span is not an exact normalized body span', async () => {
    const llm = modelReturning({
      sentences: citedSentences({
        index: 0,
        supportingSpan: 'This span does not exist in the Knowledge body.',
      }),
    })

    await expect(generateGroundedDigitalHumanScript({
      tenantId: 'tenant-one', requestId: 'request-one',
      signal: new AbortController().signal, llm,
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' }, knowledge,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INVALID' })
  })

  it('does not let 12 kW authorize a 12 tons claim', async () => {
    const llm = modelReturning({
      sentences: citedSentences({
        index: 1,
        text: validSentenceTexts[1]!.replace('12 kW', '12 tons'),
        supportingSpan: validSentenceTexts[1],
      }),
    })

    await expect(generateGroundedDigitalHumanScript({
      tenantId: 'tenant-one', requestId: 'request-one',
      signal: new AbortController().signal, llm,
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' }, knowledge,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INVALID' })
  })

  it.each([
    'This product cures respiratory disease for every operator.',
    'This product always delivers the lowest total cost in the market.',
  ])('rejects an unsupported medical or sales claim: %s', async (claim) => {
    const llm = modelReturning({
      sentences: citedSentences({ index: 0, text: claim, supportingSpan: validSentenceTexts[0] }),
    })

    await expect(generateGroundedDigitalHumanScript({
      tenantId: 'tenant-one', requestId: 'request-one',
      signal: new AbortController().signal, llm,
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' }, knowledge,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INVALID' })
  })

  it('rejects a claim record that renders more than one sentence', async () => {
    const combined = `${validSentenceTexts[0]} ${validSentenceTexts[1]}`
    const llm = modelReturning({
      sentences: citedSentences({ index: 0, text: combined, supportingSpan: combined }),
    })

    await expect(generateGroundedDigitalHumanScript({
      tenantId: 'tenant-one', requestId: 'request-one',
      signal: new AbortController().signal, llm,
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' }, knowledge,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INVALID' })
  })

  it('rejects repeated supporting spans used to pad the word count', async () => {
    const llm = modelReturning({
      sentences: citedSentences({
        index: 7, text: validSentenceTexts[0], supportingSpan: validSentenceTexts[0],
      }),
    })

    await expect(generateGroundedDigitalHumanScript({
      tenantId: 'tenant-one', requestId: 'request-one',
      signal: new AbortController().signal, llm,
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' }, knowledge,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INVALID' })
  })

  it('logs only irreversible summaries for invalid model text and Knowledge spans', async () => {
    const sensitiveKey = 'sk-test-SHOULD-NOT-LEAK'
    const sensitiveText = `${sensitiveKey} 假正文 must stay out of stdout.`
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const llm = modelReturning({
      sentences: citedSentences({
        index: 0,
        text: sensitiveText,
        supportingSpan: `${sensitiveText} private Knowledge supporting span.`,
      }),
    })

    await expect(generateGroundedDigitalHumanScript({
      tenantId: 'tenant-one', requestId: 'request-one',
      signal: new AbortController().signal, llm,
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' }, knowledge,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INVALID' })

    const logged = stdout.mock.calls.map(([chunk]) => String(chunk)).join('')
    expect(logged).toContain('"reason":"text-span-mismatch"')
    expect(logged).toMatch(/"textSha256":"[a-f0-9]{12}"/u)
    expect(logged).toMatch(/"supportingSpanSha256":"[a-f0-9]{12}"/u)
    expect(logged).not.toContain(sensitiveKey)
    expect(logged).not.toContain('假正文')
    expect(logged).not.toContain('private Knowledge supporting span')
    stdout.mockRestore()
  })
})

describe('validateGroundedDigitalHumanScript', () => {
  it('rejects an ungrounded number even when the word count is valid', () => {
    const script = `${Array.from({ length: 119 }, () => 'product').join(' ')} 99`

    expect(() => validateGroundedDigitalHumanScript([{
      text: script, knowledgeVersionIds: ['version-one'], supportingSpan: script,
    }], knowledge))
      .toThrowError(expect.objectContaining<Partial<ContentAssetModuleOutputError>>({
        code: 'CONTENT_ASSET_OUTPUT_INVALID',
      }))
  })

  it.each([
    Array.from({ length: 119 }, () => 'product').join(' '),
    `${Array.from({ length: 119 }, () => 'product').join(' ')} guaranteed`,
    `${Array.from({ length: 119 }, () => 'product').join(' ')} 产品`,
  ])('rejects a script outside the English evidence profile', (script) => {
    const matchingKnowledge = [{ ...knowledge[0]!, body: script }]
    expect(() => validateGroundedDigitalHumanScript([{
      text: script, knowledgeVersionIds: ['version-one'], supportingSpan: script,
    }], matchingKnowledge))
      .toThrowError(expect.objectContaining<Partial<ContentAssetModuleOutputError>>({
        code: 'CONTENT_ASSET_OUTPUT_INVALID',
      }))
  })
})
