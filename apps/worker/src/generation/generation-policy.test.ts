import { describe, expect, it } from 'vitest'

import {
  buildGenerationPrompt,
  type GenerationBrandProfile,
  type GenerationKnowledgeInput,
} from './prompt-builder.js'
import {
  hashGeneratedText,
  validateGeneratedText,
} from './generation-policy.js'

const inputs: readonly GenerationKnowledgeInput[] = [
  {
    knowledgeVersionId: 'version-benefit',
    ordinal: 2,
    dimension: 'BENEFITS',
    title: 'Lower rework',
    body: 'Cuts rework by 15% for qualified production lines.',
  },
  {
    knowledgeVersionId: 'version-fact',
    ordinal: 1,
    dimension: 'FACTS',
    title: 'Tolerance',
    body: 'Verified machining tolerance is ±0.001 mm.',
  },
]

const brand: GenerationBrandProfile = {
  voice: 'Clear, factual, and concise.',
  forbiddenClaims: ['guaranteed zero defects'],
  requiredDisclaimers: ['Results depend on the application.'],
  companyFacts: ['Example Manufacturing is ISO 9001 certified.'],
}

const request = {
  purpose: 'EMAIL' as const,
  channel: 'EMAIL' as const,
  market: 'Germany',
  language: 'en-US',
  targetRole: 'Engineering manager',
  tone: 'Professional',
}

describe('buildGenerationPrompt', () => {
  it('orders exact knowledge versions by stable ordinal and produces a stable hash', () => {
    const first = buildGenerationPrompt({ request, inputs, brand })
    const second = buildGenerationPrompt({ request, inputs: [...inputs].reverse(), brand })

    expect(first.knowledgeVersionIds).toEqual(['version-fact', 'version-benefit'])
    expect(first.messages).toEqual(second.messages)
    expect(first.promptHash).toBe(second.promptHash)
    expect(first.promptHash).toMatch(/^[a-f0-9]{64}$/u)
    expect(first.messages[1]?.content.indexOf('version-fact'))
      .toBeLessThan(first.messages[1]?.content.indexOf('version-benefit') ?? 0)
  })

  it('uses only opaque knowledge-version IDs and bounds supplied knowledge bodies', () => {
    const prompt = buildGenerationPrompt({
      request,
      brand,
      inputs: [{
        knowledgeVersionId: 'opaque-version-id',
        ordinal: 1,
        dimension: 'FACTS',
        title: 'Long private fact',
        body: `BEGIN-${'x'.repeat(20_000)}-SECRET-TAIL`,
      }],
      maxKnowledgeCharacters: 256,
    })
    const serialized = prompt.messages.map(({ content }) => content).join('\n')

    expect(serialized).toContain('opaque-version-id')
    expect(serialized).toContain('BEGIN-')
    expect(serialized).not.toContain('SECRET-TAIL')
    expect(serialized.length).toBeLessThan(5_000)
  })

  it('shares a tight content budget deterministically across every selected version', () => {
    const prompt = buildGenerationPrompt({
      request,
      brand,
      inputs: [
        { ...inputs[0]!, body: `FIRST-${'x'.repeat(2_000)}-FIRST-TAIL` },
        { ...inputs[1]!, body: `SECOND-${'y'.repeat(2_000)}-SECOND-TAIL` },
      ],
      maxKnowledgeCharacters: 256,
    })
    const serialized = prompt.messages[1]!.content

    expect(serialized).toContain('FIRST-')
    expect(serialized).toContain('SECOND-')
    expect(serialized).not.toContain('FIRST-TAIL')
    expect(serialized).not.toContain('SECOND-TAIL')
  })

  it('rejects an unbounded number of selected knowledge versions', () => {
    expect(() => buildGenerationPrompt({
      request,
      brand,
      inputs: Array.from({ length: 129 }, (_, ordinal) => ({
        knowledgeVersionId: `version-${String(ordinal).padStart(3, '0')}`,
        ordinal,
        dimension: 'FACTS',
        title: 'Fact',
        body: 'Body',
      })),
    })).toThrow(expect.objectContaining({ code: 'GENERATION_INPUT_INSUFFICIENT' }))
  })

  it.each([
    ['duplicate ordinal', [{ ...inputs[0]!, ordinal: 1 }, { ...inputs[1]!, ordinal: 1 }]],
    ['negative ordinal', [{ ...inputs[0]!, ordinal: -1 }]],
    ['fractional ordinal', [{ ...inputs[0]!, ordinal: 1.5 }]],
    ['unsafe ordinal', [{ ...inputs[0]!, ordinal: Number.MAX_SAFE_INTEGER + 1 }]],
    ['blank dimension', [{ ...inputs[0]!, dimension: '   ' }]],
    ['blank title', [{ ...inputs[0]!, title: '\n' }]],
    ['blank body', [{ ...inputs[0]!, body: '   ' }]],
  ])('rejects invalid frozen input: %s', (_name, invalidInputs) => {
    expect(() => buildGenerationPrompt({ request, brand, inputs: invalidInputs }))
      .toThrow(expect.objectContaining({ code: 'GENERATION_INPUT_INSUFFICIENT' }))
  })

  it('rejects a character budget that would leave a selected version without evidence text', () => {
    expect(() => buildGenerationPrompt({
      request,
      brand,
      inputs,
      maxKnowledgeCharacters: 1,
    })).toThrow(expect.objectContaining({ code: 'GENERATION_INPUT_INSUFFICIENT' }))
  })

  it('provides a strict JSON schema and parser for body and citations only', () => {
    const prompt = buildGenerationPrompt({ request, inputs, brand })

    expect(prompt.jsonSchema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['body', 'citations'],
      properties: {
        body: { type: 'string', minLength: 1 },
        citations: { type: 'array', minItems: 1, uniqueItems: true },
      },
    })
    expect(prompt.parse({ body: 'Grounded copy', citations: ['version-fact'] }))
      .toEqual({ body: 'Grounded copy', citations: ['version-fact'] })
    expect(() => prompt.parse({ body: 'Grounded copy', citations: ['version-fact'], prompt: 'leak' }))
      .toThrow(expect.objectContaining({ code: 'GENERATION_OUTPUT_INVALID' }))
    expect(() => prompt.parse({ body: 'Grounded copy', citations: [] }))
      .toThrow(expect.objectContaining({ code: 'GENERATION_OUTPUT_INVALID' }))
    expect(() => prompt.parse({ body: 'Grounded copy', citations: ['version-fact', ' version-fact'] }))
      .toThrow(expect.objectContaining({ code: 'GENERATION_OUTPUT_INVALID' }))
  })

  it('normalizes primitive Prisma JSON company facts without changing their value types', () => {
    const prompt = buildGenerationPrompt({
      request,
      inputs,
      brand: {
        ...brand,
        companyFacts: ['Factory in Ningbo', 25, true],
      },
    })
    const payload = JSON.parse(prompt.messages[1]!.content)

    expect(payload.constraints.companyFacts).toEqual(['Factory in Ningbo', 25, true])
  })

  it('accepts a scalar primitive Prisma JSON company fact as one bounded fact', () => {
    const prompt = buildGenerationPrompt({
      request,
      inputs,
      brand: { ...brand, companyFacts: true },
    })
    const payload = JSON.parse(prompt.messages[1]!.content)

    expect(payload.constraints.companyFacts).toEqual([true])
  })

  it('normalizes brand Unicode before hashing canonical prompt content', () => {
    const plain = buildGenerationPrompt({ request, inputs, brand: { ...brand, voice: 'Clear voice' } })
    const compatibility = buildGenerationPrompt({ request, inputs, brand: {
      ...brand,
      voice: 'Ｃｌｅａｒ\u200b ｖｏｉｃｅ',
    } })

    expect(compatibility.promptHash).toBe(plain.promptHash)
  })

  it.each([
    ['non-array forbidden claims', { ...brand, forbiddenClaims: { claim: 'unsafe' } }],
    ['nested company fact', { ...brand, companyFacts: [{ nested: 'unsafe' }] }],
    ['oversized voice', { ...brand, voice: 'v'.repeat(4_001) }],
    ['too many claims', { ...brand, forbiddenClaims: Array.from({ length: 51 }, () => 'claim') }],
    ['oversized disclaimer', { ...brand, requiredDisclaimers: ['d'.repeat(2_001)] }],
    ['oversized facts total', { ...brand, companyFacts: Array.from({ length: 21 }, () => 'f'.repeat(1_000)) }],
  ])('rejects unsafe or unbounded runtime brand JSON: %s', (_name, invalidBrand) => {
    expect(() => buildGenerationPrompt({ request, inputs, brand: invalidBrand }))
      .toThrow(expect.objectContaining({ code: 'GENERATION_INPUT_INSUFFICIENT' }))
  })

  it('rejects an oversized overall prompt even when individual fields are within bounds', () => {
    expect(() => buildGenerationPrompt({
      request,
      inputs: Array.from({ length: 128 }, (_, ordinal) => ({
        knowledgeVersionId: `version-${String(ordinal).padStart(3, '0')}`,
        ordinal,
        dimension: 'FACTS',
        title: 't'.repeat(240),
        body: 'b'.repeat(1_000),
      })),
      brand,
      maxKnowledgeCharacters: 60_000,
    })).toThrow(expect.objectContaining({ code: 'GENERATION_INPUT_INSUFFICIENT' }))
  })

  it('embeds explicit purpose, channel, locale, and brand constraints without exposing a logger hook', () => {
    const prompt = buildGenerationPrompt({ request, inputs, brand })
    const serialized = prompt.messages.map(({ content }) => content).join('\n')

    expect(serialized).toContain('EMAIL')
    expect(serialized).toContain('en-US')
    expect(serialized).toContain('Clear, factual, and concise.')
    expect(serialized).toContain('Results depend on the application.')
    expect(prompt).not.toHaveProperty('logger')
  })
})

describe('validateGeneratedText', () => {
  it('accepts grounded output with known citations and a required disclaimer', () => {
    expect(validateGeneratedText({
      body: 'Verified tolerance is ±0.001 mm. Results depend on the application.',
      citations: ['version-fact'],
    }, inputs, brand, request)).toEqual({
      body: 'Verified tolerance is ±0.001 mm. Results depend on the application.',
      citations: ['version-fact'],
    })
  })

  it.each([
    ['blank output', { body: '   ', citations: ['version-fact'] }, 'OUTPUT_EMPTY'],
    ['missing citations', { body: 'Useful copy. Results depend on the application.', citations: [] }, 'CITATIONS_MISSING'],
    ['unknown citations', { body: 'Useful copy. Results depend on the application.', citations: ['unknown'] }, 'CITATION_UNKNOWN'],
  ])('rejects %s', (_name, output, reason) => {
    expect(() => validateGeneratedText(output, inputs, brand, request))
      .toThrow(expect.objectContaining({ code: 'GENERATION_POLICY_REJECTED', reason }))
  })

  it('rejects numeric claims absent from the cited knowledge', () => {
    expect(() => validateGeneratedText({
      body: 'Tolerance is ±0.001 mm. Results depend on the application.',
      citations: ['version-benefit'],
    }, inputs, brand, request)).toThrow(expect.objectContaining({
      code: 'GENERATION_POLICY_REJECTED',
      reason: 'NUMERIC_CLAIM_UNSUPPORTED',
    }))
  })

  it('normalizes Unicode numeric forms and binds claims to their adjacent unit', () => {
    expect(validateGeneratedText({
      body: '１５％ less rework. Results depend on the application.',
      citations: ['version-benefit'],
    }, inputs, brand, request)).toBeDefined()
    expect(() => validateGeneratedText({
      body: 'Tolerance is 15 mm. Results depend on the application.',
      citations: ['version-benefit'],
    }, inputs, brand, request)).toThrow(expect.objectContaining({
      code: 'GENERATION_POLICY_REJECTED',
      reason: 'NUMERIC_CLAIM_UNSUPPORTED',
    }))
  })

  it.each(['1000 kg', '1 000 kg', '1\u202f000 kg'])('equates grouped %s with a cited comma-grouped integer', (claim) => {
    const groupedInputs: readonly GenerationKnowledgeInput[] = [{
      knowledgeVersionId: 'version-capacity',
      ordinal: 1,
      dimension: 'FACTS',
      title: 'Capacity',
      body: 'Verified capacity is 1,000 kg.',
    }]
    expect(validateGeneratedText({
      body: `Verified capacity is ${claim}. Results depend on the application.`,
      citations: ['version-capacity'],
    }, groupedInputs, brand, request)).toBeDefined()
  })

  it('equates a deterministic decimal comma with a decimal point', () => {
    const decimalInputs: readonly GenerationKnowledgeInput[] = [{
      knowledgeVersionId: 'version-ratio',
      ordinal: 1,
      dimension: 'FACTS',
      title: 'Ratio',
      body: 'Verified ratio is 15,5%.',
    }]
    expect(validateGeneratedText({
      body: 'Verified ratio is 15.5%. Results depend on the application.',
      citations: ['version-ratio'],
    }, decimalInputs, brand, request)).toBeDefined()
  })

  it('does not interpret a zero-prefixed decimal as a grouped integer', () => {
    const decimalInputs: readonly GenerationKnowledgeInput[] = [{
      knowledgeVersionId: 'version-small-tolerance',
      ordinal: 1,
      dimension: 'FACTS',
      title: 'Small tolerance',
      body: 'Verified tolerance is 0.001 mm.',
    }]
    expect(() => validateGeneratedText({
      body: 'Verified tolerance is 1 mm. Results depend on the application.',
      citations: ['version-small-tolerance'],
    }, decimalInputs, brand, request)).toThrow(expect.objectContaining({
      reason: 'NUMERIC_CLAIM_UNSUPPORTED',
    }))
  })

  it('removes only the exact labeled contact span before validating a following claim', () => {
    expect(() => validateGeneratedText({
      body: 'Phone: +49 (0) 123 456 789. 42 mm. Results depend on the application.',
      citations: ['version-fact'],
    }, inputs, brand, request)).toThrow(expect.objectContaining({
      code: 'GENERATION_POLICY_REJECTED',
      reason: 'NUMERIC_CLAIM_UNSUPPORTED',
    }))
  })

  it('allows numeric date and labeled contact formatting without evidence', () => {
    expect(validateGeneratedText({
      body: 'Updated 2026-07-22. Phone: +49 (0) 123 456 789. Rework can fall by 15%. Results depend on the application.',
      citations: ['version-benefit'],
    }, inputs, brand, request)).toBeDefined()
  })

  it('allows locale-native calendar dates without treating them as claims', () => {
    expect(validateGeneratedText({
      body: '2026年7月22日更新。Results depend on the application.',
      citations: ['version-fact'],
    }, inputs, brand, { ...request, language: 'zh-CN' })).toBeDefined()
  })

  it('rejects forbidden brand claims using normalized case and whitespace', () => {
    expect(() => validateGeneratedText({
      body: 'We provide GUARANTEED   ZERO DEFECTS. Results depend on the application.',
      citations: ['version-fact'],
    }, inputs, brand, request)).toThrow(expect.objectContaining({
      code: 'GENERATION_POLICY_REJECTED',
      reason: 'BRAND_CLAIM_FORBIDDEN',
    }))
  })

  it('matches forbidden claims across punctuation and invisible Unicode format characters', () => {
    expect(() => validateGeneratedText({
      body: 'We promise guaranteed\u200b—zero, defects. Results depend on the application.',
      citations: ['version-fact'],
    }, inputs, brand, request)).toThrow(expect.objectContaining({
      code: 'GENERATION_POLICY_REJECTED',
      reason: 'BRAND_CLAIM_FORBIDDEN',
    }))
  })

  it('requires every brand disclaimer', () => {
    expect(() => validateGeneratedText({
      body: 'Verified machining tolerance is ±0.001 mm.',
      citations: ['version-fact'],
    }, inputs, brand, request)).toThrow(expect.objectContaining({
      code: 'GENERATION_POLICY_REJECTED',
      reason: 'DISCLAIMER_MISSING',
    }))
  })

  it.each([
    [{ ...request, purpose: 'VALUE_PROPOSITION' as const, channel: 'GENERAL' as const }, 601],
    [{ ...request, purpose: 'WHATSAPP' as const, channel: 'WHATSAPP' as const }, 1_001],
    [{ ...request, purpose: 'LINKEDIN' as const, channel: 'LINKEDIN' as const }, 3_001],
  ])('enforces deterministic purpose and channel length limits', (policy, length) => {
    expect(() => validateGeneratedText({
      body: `${'a'.repeat(length)} Results depend on the application.`,
      citations: ['version-fact'],
    }, inputs, brand, policy)).toThrow(expect.objectContaining({
      code: 'GENERATION_POLICY_REJECTED',
      reason: 'OUTPUT_TOO_LONG',
    }))
  })

  it('rejects a deterministic locale mismatch', () => {
    expect(() => validateGeneratedText({
      body: '经验证的产品文案。Results depend on the application.',
      citations: ['version-fact'],
    }, inputs, brand, request)).toThrow(expect.objectContaining({
      code: 'GENERATION_POLICY_REJECTED',
      reason: 'LOCALE_MISMATCH',
    }))
  })

  it('rejects English copy for a French locale and pure Han copy for Japanese', () => {
    expect(() => validateGeneratedText({
      body: 'This product is verified for the application. Results depend on the application.',
      citations: ['version-fact'],
    }, inputs, brand, { ...request, language: 'fr-FR' })).toThrow(expect.objectContaining({
      reason: 'LOCALE_MISMATCH',
    }))
    expect(() => validateGeneratedText({
      body: '高精度製品。Results depend on the application.',
      citations: ['version-fact'],
    }, inputs, brand, { ...request, language: 'ja-JP' })).toThrow(expect.objectContaining({
      reason: 'LOCALE_MISMATCH',
    }))
  })

  it.each([
    ['en-US', 'This product is verified for the application.'],
    ['de-DE', 'Dieses Produkt ist für die Anwendung geprüft.'],
    ['fr-FR', 'Ce produit est vérifié pour cette application.'],
    ['es-ES', 'Este producto está verificado para esta aplicación.'],
    ['it-IT', 'Questo prodotto è verificato per questa applicazione.'],
    ['pt-PT', 'Este produto é verificado para esta aplicação.'],
    ['nl-NL', 'Dit product is geverifieerd voor deze toepassing.'],
  ])('accepts deterministically identifiable %s copy', (language, body) => {
    expect(validateGeneratedText({ body, citations: ['version-fact'] }, inputs, {
      ...brand,
      requiredDisclaimers: [],
    }, { ...request, language })).toBeDefined()
  })

  it('fails closed for an unsupported or unidentifiable locale', () => {
    expect(() => validateGeneratedText({
      body: 'Grounded product copy.',
      citations: ['version-fact'],
    }, inputs, { ...brand, requiredDisclaimers: [] }, {
      ...request,
      language: 'ar-SA',
    })).toThrow(expect.objectContaining({ reason: 'LOCALE_MISMATCH' }))
  })

  it('validates malformed brand input before output policy classification', () => {
    expect(() => validateGeneratedText({
      body: 'Grounded product copy.',
      citations: ['version-fact'],
    }, inputs, { ...brand, forbiddenClaims: { nested: true } }, {
      ...request,
      language: 'unsupported-LOCALE',
    })).toThrow(expect.objectContaining({ code: 'GENERATION_INPUT_INSUFFICIENT' }))
  })

  it('hashes normalized valid output deterministically without citation-order instability', () => {
    const first = hashGeneratedText({ body: 'Stable body', citations: ['version-fact', 'version-benefit'] })
    const second = hashGeneratedText({ body: 'Stable body', citations: ['version-benefit', 'version-fact'] })

    expect(first).toBe(second)
    expect(first).toMatch(/^[a-f0-9]{64}$/u)
  })
})
