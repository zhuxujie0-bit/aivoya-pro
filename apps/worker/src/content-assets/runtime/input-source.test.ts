import type { NodeConfig } from '@aivoya/config'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createContentAssetInputSource } from './input-source.js'

const state = vi.hoisted(() => ({
  view: {} as Record<string, unknown>,
  findMany: vi.fn(async () => []),
  generationRecord: vi.fn(async () => null as unknown),
  knowledgeVersions: vi.fn(async () => [] as unknown[]),
}))

vi.mock('@aivoya/database', async (importOriginal) => {
  const original = await importOriginal<typeof import('@aivoya/database')>()
  return {
    ...original,
    ContentAssetWorkflowStore: class {
      async getView() { return state.view }
    },
    withTenantTransaction: async (_context: unknown, callback: (tx: unknown) => unknown) => callback({
      fileUpload: { findMany: state.findMany },
      generationRecord: { findUnique: state.generationRecord },
      knowledgeVersion: { findMany: state.knowledgeVersions },
    }),
  }
})

const tenantId = '11111111-1111-4111-8111-111111111111'
const jobId = '22222222-2222-4222-8222-222222222222'
const artifactId = '33333333-3333-4333-8333-333333333333'
const assetSha256 = 'a'.repeat(64)

describe('content asset runtime input source', () => {
  beforeEach(() => {
    state.findMany.mockClear()
    state.generationRecord.mockReset().mockResolvedValue(null)
    state.knowledgeVersions.mockReset().mockResolvedValue([])
    state.view = {
      workflowVersion: 'content-asset-workflow/1',
      inputFingerprint: 'b'.repeat(64),
      artifacts: [{
        artifactId,
        jobId,
        artifactKey: `input-evidence-image:${assetSha256}`,
        kind: 'INPUT_IMAGE',
        locale: null,
        checkpointStep: null,
        schemaVersion: 'content-asset-input-image/1',
        artifactVersion: '1',
        contentFingerprint: assetSha256,
        sha256: assetSha256,
        filename: `evidence-${assetSha256}.png`,
        mimeType: 'image/png',
        byteSize: '25',
        storageProvider: 's3',
        objectKey: `tenants/${tenantId}/product-evidence/44444444-4444-4444-8444-444444444444/assets/${assetSha256}`,
        uploadId: null,
        provenance: {
          providerId: null, modelId: null, modelVersion: null, profileVersion: null,
          templateVersion: null, promptFingerprint: null,
        },
        createdAt: '2026-09-03T00:00:00.000Z',
        sources: [],
      }],
    }
  })

  it('reads a derived evidence INPUT_IMAGE directly from its frozen object key without an upload row', async () => {
    const bytes = new Uint8Array(25)
    bytes.set([0x89, 0x50, 0x4e, 0x47], 0)
    new DataView(bytes.buffer).setUint32(16, 640)
    new DataView(bytes.buffer).setUint32(20, 480)
    const get = vi.fn(async () => bytes)
    const source = createContentAssetInputSource({
      reliability: {
        outboxBatchSize: 10, outboxLeaseMs: 30_000, outboxMaxAttempts: 3,
        outboxMaxAgeHours: 24, outboxMaxDelayMs: 60_000,
      },
    } as NodeConfig, { put: vi.fn(), get })

    const result = await source.load({
      tenantId,
      jobId,
      workflowRunId: jobId,
      generation: 0,
      attemptNumber: 1,
    })

    expect(state.findMany).not.toHaveBeenCalled()
    expect(get).toHaveBeenCalledWith(expect.objectContaining({
      artifact: expect.objectContaining({ artifactId, uploadId: null, sha256: assetSha256 }),
    }))
    expect(result.uploads).toEqual([
      expect.objectContaining({
        width: 640,
        height: 480,
        upload: expect.objectContaining({ id: artifactId, sha256: assetSha256, detectedMimeType: 'image/png' }),
      }),
    ])
  })

  it('loads frozen Knowledge for TEXT_GROUNDED without reading an input image or invoking vision', async () => {
    const versionId = '44444444-4444-4444-8444-444444444444'
    const evidenceId = '55555555-5555-4555-8555-555555555555'
    state.view = {
      workflowVersion: 'content-asset-workflow/1',
      inputFingerprint: 'b'.repeat(64),
      artifacts: [],
    }
    state.generationRecord.mockResolvedValue({
      requestSnapshot: {
        inputMode: 'TEXT_GROUNDED',
        request: { productId: tenantId, generationType: 'PRODUCT_MANUAL', inputMode: 'TEXT_GROUNDED' },
        knowledgeVersionIds: [versionId],
        evidenceIds: [evidenceId],
      },
      inputs: [{ knowledgeVersionId: versionId, ordinal: 0 }],
    })
    state.knowledgeVersions.mockResolvedValue([{
      id: versionId,
      entryId: '66666666-6666-4666-8666-666666666666',
      versionNumber: 1,
      title: '产品型号',
      body: '产品型号为 BX-240。',
      confidence: 99,
      origin: 'AI_EXTRACTED',
      evidence: [{ id: evidenceId }],
      entry: { productId: tenantId, dimension: 'FACTS' },
    }])
    const get = vi.fn(async () => new Uint8Array())
    const source = createContentAssetInputSource({
      reliability: {
        outboxBatchSize: 10, outboxLeaseMs: 30_000, outboxMaxAttempts: 3,
        outboxMaxAgeHours: 24, outboxMaxDelayMs: 60_000,
      },
    } as NodeConfig, { put: vi.fn(), get })

    const result = await source.load({
      tenantId, jobId, workflowRunId: jobId, generation: 0, attemptNumber: 1,
    })

    expect(result.inputMode).toBe('TEXT_GROUNDED')
    expect(result.uploads).toEqual([])
    expect(result.textGrounding?.evidenceBundle.sources[0]).toMatchObject({
      knowledgeVersionId: versionId, evidenceIds: [evidenceId],
    })
    expect(result.imageGeneration.prompt).toContain('产品型号为 BX-240')
    expect(result.imageGeneration.promptProfileVersion).toBe('text-grounded-image/1')
    expect(get).not.toHaveBeenCalled()
  })
})
