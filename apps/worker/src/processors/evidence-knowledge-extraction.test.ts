import { describe, expect, it, vi } from 'vitest'

import type { LlmProvider } from '@aivoya/provider-sdk'

import {
  extractKnowledgeFromEvidence,
  type EvidenceKnowledgeExtractionDependencies,
  type EvidenceKnowledgeExtractionInput,
} from './evidence-knowledge-extraction.js'

const TENANT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a11'
const PRODUCT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a12'
const FILE_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a13'
const PARSE_JOB_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a14'
const ACTOR_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a16'

describe('extractKnowledgeFromEvidence', () => {
  it('turns eligible evidence blocks into grounded commitExtraction input', async () => {
    const llm = {
      completeStructured: vi.fn(async () => ({
        value: {
          entries: [{
            dimension: 'ADVANTAGES',
            title: '耐用外壳',
            body: '产品采用耐腐蚀金属外壳。',
            confidence: 92,
            evidence: [{ segmentId: 'source-block:one', confidence: 88 }],
          }],
        },
        usage: { inputTokens: 10, outputTokens: 20 },
      })),
    } as unknown as LlmProvider & { completeStructured: ReturnType<typeof vi.fn> }
    const committer = { commitExtraction: vi.fn(async () => ({
      productId: PRODUCT_ID,
      productFileId: FILE_ID,
      knowledgeVersionCount: 1,
      versionIds: ['version-1'],
      replayed: false,
    })) }
    const dependencies = testDependencies(llm, committer)

    const result = await extractKnowledgeFromEvidence(dependencies, input([
      block('source-block:one', '产品采用耐腐蚀金属外壳。', { type: 'PAGE', pageNumber: 2 }),
      block('source-block:ignored', '不应进入提炼', { type: 'ASSET_REFERENCE' }),
      block('source-block:blank', '   ', { type: 'PAGE', pageNumber: 3 }),
    ]))

    expect(result).toEqual({ status: 'COMMITTED', knowledgeVersionCount: 1, replayed: false })
    expect(llm.completeStructured).toHaveBeenCalledOnce()
    expect(JSON.parse(String(llm.completeStructured.mock.calls[0]![0].messages[1].content)))
      .toMatchObject({ currentEvidenceSegments: [{ id: 'source-block:one', text: '产品采用耐腐蚀金属外壳。' }] })
    expect(String(llm.completeStructured.mock.calls[0]![0].messages[0].content))
      .toContain('the literal marker "[EN] "')
    expect(committer.commitExtraction).toHaveBeenCalledWith(
      expect.anything(),
      { tenantId: TENANT_ID, actorId: ACTOR_ID, requestId: PARSE_JOB_ID },
      {
        parseJobId: PARSE_JOB_ID,
        productId: PRODUCT_ID,
        productFileId: FILE_ID,
        entries: [{
          dimension: 'ADVANTAGES',
          title: '耐用外壳',
          body: '产品采用耐腐蚀金属外壳。',
          confidence: 92,
          evidence: [{
            locator: { type: 'PAGE', pageNumber: 2 },
            excerpt: '产品采用耐腐蚀金属外壳。',
            confidence: 88,
          }],
        }],
      },
    )
  })

  it('isolates an LLM failure and returns a failure marker', async () => {
    const llm = {
      completeStructured: vi.fn(async () => { throw new Error('provider unavailable') }),
    } as unknown as LlmProvider
    const committer = { commitExtraction: vi.fn() }
    const log = vi.spyOn(process.stdout, 'write').mockImplementation(() => undefined)

    const result = await extractKnowledgeFromEvidence(testDependencies(llm, committer), input([
      block('source-block:one', 'evidence', { type: 'WHOLE_FILE' }),
    ]))

    expect(result).toEqual({ status: 'FAILED', errorCode: 'UNEXPECTED_KNOWLEDGE_EXTRACTION_ERROR' })
    expect(committer.commitExtraction).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(`${JSON.stringify({
      event: 'evidence_knowledge_extraction_failed',
      parseJobId: PARSE_JOB_ID,
      errorCode: 'UNEXPECTED_KNOWLEDGE_EXTRACTION_ERROR',
    })}\n`)
    log.mockRestore()
  })

  it('silently skips when LLM is not injected', async () => {
    const committer = { commitExtraction: vi.fn() }

    const result = await extractKnowledgeFromEvidence({
      committer,
      runTransaction: async (_context, callback) => callback({} as never),
    }, input([
      block('source-block:one', 'evidence', { type: 'WHOLE_FILE' }),
    ]))

    expect(result).toEqual({ status: 'SKIPPED', reason: 'LLM_UNAVAILABLE' })
    expect(committer.commitExtraction).not.toHaveBeenCalled()
  })
})

function testDependencies(
  llm: LlmProvider,
  committer: { commitExtraction: ReturnType<typeof vi.fn> },
): EvidenceKnowledgeExtractionDependencies {
  return {
    llm,
    committer: committer as never,
    runTransaction: async (_context, callback) => callback({} as never),
  }
}

function input(blocks: EvidenceKnowledgeExtractionInput['blocks']): EvidenceKnowledgeExtractionInput {
  return {
    tenantId: TENANT_ID,
    productId: PRODUCT_ID,
    productFileId: FILE_ID,
    parseJobId: PARSE_JOB_ID,
    actorId: ACTOR_ID,
    requestId: PARSE_JOB_ID,
    signal: new AbortController().signal,
    productName: '工业齿轮',
    productDescription: '精密传动组件',
    blocks,
  }
}

function block(
  sourceBlockId: string,
  text: string,
  locator: Record<string, unknown>,
): EvidenceKnowledgeExtractionInput['blocks'][number] {
  return {
    sourceBlockId,
    category: locator.type === 'ASSET_REFERENCE' ? 'ASSET_REFERENCE' : 'EXTRACTED_TEXT',
    locator,
    text,
  } as EvidenceKnowledgeExtractionInput['blocks'][number]
}
