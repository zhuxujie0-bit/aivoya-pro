import { describe, expect, it } from 'vitest'
import {
  CONTENT_ASSET_WORKFLOW_JOB_TYPE,
  contentAssetWorkflowJobResultSchema,
  echoJobInputSchema,
  eventCursorSchema,
  idempotencyKeySchema,
  jobEnvelopeSchema,
  jobViewSchema,
  systemEventEnvelopeSchema,
  xiweiAgentJobInputSchema,
  xiweiAgentJobResultSchema,
} from '../index.js'

const JOB_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a10'
const TENANT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a11'
const PRODUCT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a12'
const FILE_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a13'
const ASSET_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a14'
const GENERATION_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a15'
const NOW = '2026-07-21T08:00:00.000Z'

describe('reliable command contracts', () => {
  it('accepts printable ASCII idempotency keys from 1 through 128 bytes', () => {
    expect(idempotencyKeySchema.parse('echo-20260721')).toBe('echo-20260721')
    expect(() => idempotencyKeySchema.parse('line\nbreak')).toThrow()
    expect(() => idempotencyKeySchema.parse('x'.repeat(129))).toThrow()
  })

  it('rejects job envelopes without the exact versioned transport fields', () => {
    expect(jobEnvelopeSchema.parse({
      jobId: JOB_ID,
      tenantId: TENANT_ID,
      generation: 0,
      type: 'system.test.echo.v1',
      schemaVersion: 1,
    })).toMatchObject({ generation: 0, schemaVersion: 1 })
    expect(() => jobEnvelopeSchema.parse({ jobId: 'not-a-uuid' })).toThrow()
  })

  it('accepts phase one transport envelopes without domain payloads', () => {
    for (const type of ['product.parse.v1', 'content.generate-text.v1']) {
      expect(jobEnvelopeSchema.parse({
        jobId: JOB_ID,
        tenantId: TENANT_ID,
        generation: 0,
        type,
        schemaVersion: 1,
      })).toEqual({ jobId: JOB_ID, tenantId: TENANT_ID, generation: 0, type, schemaVersion: 1 })
    }
    expect(() => jobEnvelopeSchema.parse({
      jobId: JOB_ID,
      tenantId: TENANT_ID,
      generation: 0,
      type: 'product.parse.v1',
      schemaVersion: 1,
      productId: PRODUCT_ID,
    })).toThrow()
  })

  it('discriminates parse and text-generation job results', () => {
    const base = {
      id: JOB_ID,
      status: 'SUCCEEDED',
      generation: 0,
      attempts: 1,
      progress: 100,
      errorCode: null,
      createdAt: NOW,
      updatedAt: NOW,
    }
    expect(jobViewSchema.parse({
      ...base,
      type: 'product.parse.v1',
      result: {
        productId: PRODUCT_ID, productFileId: FILE_ID, knowledgeVersionCount: 7,
        providerProvenance: {
          providerKey: 'openai-compatible', model: 'gpt-5.6-luna',
          adapterVersion: 'openai-compatible/chat-completions-v1',
        },
        visionProvenance: {
          providerKey: 'openai-compatible-vision', model: 'gpt-5.6-luna',
          profileVersion: 'product-image-evidence/1', adapterVersion: 'openai-compatible/chat-completions-v1',
        },
      },
    }).type).toBe('product.parse.v1')
    expect(jobViewSchema.parse({
      ...base,
      type: 'content.generate-text.v1',
      result: { assetId: ASSET_ID, assetVersionNumber: 1, generationRecordId: GENERATION_ID },
    }).type).toBe('content.generate-text.v1')
    expect(() => jobViewSchema.parse({
      ...base,
      type: 'product.parse.v1',
      result: { assetId: ASSET_ID, assetVersionNumber: 1, generationRecordId: GENERATION_ID },
    })).toThrow()
  })

  it('accepts the xiwei agent job type with its exact input and result contracts', () => {
    const AGENT_RUN_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a16'
    const SKILL_RUN_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a17'
    const ARTIFACT_ID = '018f3df3-5bb0-7c24-a9e8-4d2435c66a18'
    expect(jobEnvelopeSchema.parse({
      jobId: JOB_ID,
      tenantId: TENANT_ID,
      generation: 0,
      type: 'agent.xiwei.v1',
      schemaVersion: 1,
    }).type).toBe('agent.xiwei.v1')

    expect(xiweiAgentJobInputSchema.parse({ agentRunId: AGENT_RUN_ID, skillRunId: SKILL_RUN_ID }))
      .toEqual({ agentRunId: AGENT_RUN_ID, skillRunId: SKILL_RUN_ID })
    expect(() => xiweiAgentJobInputSchema.parse({
      agentRunId: AGENT_RUN_ID,
      skillRunId: SKILL_RUN_ID,
      tenantId: TENANT_ID,
    })).toThrow()

    expect(xiweiAgentJobResultSchema.parse({
      agentRunId: AGENT_RUN_ID,
      skillRunId: SKILL_RUN_ID,
      status: 'completed',
      primaryArtifactId: ARTIFACT_ID,
    }).status).toBe('completed')
    expect(() => xiweiAgentJobResultSchema.parse({
      agentRunId: AGENT_RUN_ID,
      skillRunId: SKILL_RUN_ID,
      status: 'running',
      primaryArtifactId: ARTIFACT_ID,
    })).toThrow()

    const base = {
      id: JOB_ID,
      status: 'SUCCEEDED',
      generation: 0,
      attempts: 1,
      progress: 100,
      errorCode: null,
      createdAt: NOW,
      updatedAt: NOW,
    }
    expect(jobViewSchema.parse({
      ...base,
      type: 'agent.xiwei.v1',
      result: {
        agentRunId: AGENT_RUN_ID,
        skillRunId: SKILL_RUN_ID,
        status: 'needs_review',
        primaryArtifactId: ARTIFACT_ID,
      },
    }).type).toBe('agent.xiwei.v1')
    expect(() => jobViewSchema.parse({
      ...base,
      type: 'agent.xiwei.v1',
      result: { echoed: 'wrong', completedAt: NOW },
    })).toThrow()
  })

  it('admits the content asset workflow envelope and discriminates its closed result', () => {
    const manifestArtifactId = '018f3df3-5bb0-7c24-a9e8-4d2435c66a19'
    const generatedImageArtifactId = '018f3df3-5bb0-7c24-a9e8-4d2435c66a20'
    const zhPdfArtifactId = '018f3df3-5bb0-7c24-a9e8-4d2435c66a21'
    const enPdfArtifactId = '018f3df3-5bb0-7c24-a9e8-4d2435c66a22'
    const result = contentAssetWorkflowJobResultSchema.parse({
      manifestArtifactId,
      manifestFingerprint: 'a'.repeat(64),
      generatedImageArtifactId,
      pdfArtifacts: [
        { locale: 'zh-CN', artifactId: zhPdfArtifactId, contentFingerprint: 'b'.repeat(64) },
        { locale: 'en-US', artifactId: enPdfArtifactId, contentFingerprint: 'c'.repeat(64) },
      ],
    })
    expect(jobEnvelopeSchema.parse({
      jobId: JOB_ID,
      tenantId: TENANT_ID,
      generation: 0,
      type: CONTENT_ASSET_WORKFLOW_JOB_TYPE,
      schemaVersion: 1,
    }).type).toBe(CONTENT_ASSET_WORKFLOW_JOB_TYPE)
    expect(jobViewSchema.parse({
      id: JOB_ID,
      status: 'SUCCEEDED',
      generation: 0,
      attempts: 1,
      progress: 100,
      errorCode: null,
      createdAt: NOW,
      updatedAt: NOW,
      type: CONTENT_ASSET_WORKFLOW_JOB_TYPE,
      result,
    }).result).toEqual(result)
    expect(() => jobViewSchema.parse({
      id: JOB_ID,
      status: 'SUCCEEDED',
      generation: 0,
      attempts: 1,
      progress: 100,
      errorCode: null,
      createdAt: NOW,
      updatedAt: NOW,
      type: CONTENT_ASSET_WORKFLOW_JOB_TYPE,
      result: { echoed: 'wrong', completedAt: NOW },
    })).toThrow()
  })

  it('caps echo input and numeric SSE cursors', () => {
    expect(echoJobInputSchema.parse({ text: 'hello' })).toEqual({ text: 'hello' })
    expect(() => echoJobInputSchema.parse({ text: 'x'.repeat(4097) })).toThrow()
    expect(eventCursorSchema.parse('42')).toBe(42n)
    expect(() => eventCursorSchema.parse('-1')).toThrow()
  })

  it('requires a public, versioned SSE envelope', () => {
    expect(systemEventEnvelopeSchema.parse({
      streamId: '42',
      eventId: '018f3df3-5bb0-7c24-a9e8-4d2435c66a12',
      name: 'job.succeeded',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: '018f3df3-5bb0-7c24-a9e8-4d2435c66a10',
      resourceVersion: 3,
      payload: { status: 'SUCCEEDED' },
      occurredAt: '2026-07-21T08:00:00.000Z',
    }).payload).toEqual({ status: 'SUCCEEDED' })
  })

  it('allows only explicit phase one domain events and aggregate types', () => {
    expect(systemEventEnvelopeSchema.parse({
      streamId: '43',
      eventId: GENERATION_ID,
      name: 'asset.created',
      schemaVersion: 1,
      aggregateType: 'content_asset',
      aggregateId: ASSET_ID,
      resourceVersion: 1,
      payload: { assetId: ASSET_ID, status: 'DRAFT' },
      occurredAt: NOW,
    }).name).toBe('asset.created')
    expect(() => systemEventEnvelopeSchema.parse({
      streamId: '44',
      eventId: GENERATION_ID,
      name: 'secret.exposed',
      schemaVersion: 1,
      aggregateType: 'credential',
      aggregateId: ASSET_ID,
      resourceVersion: 1,
      payload: {},
      occurredAt: NOW,
    })).toThrow()
  })
})
