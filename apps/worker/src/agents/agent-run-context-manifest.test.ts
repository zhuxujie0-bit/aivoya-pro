import type { ContextPack } from '@aivoya/memory'
import { describe, expect, it } from 'vitest'

import {
  assertControlledToolResultReference,
  buildAgentRunContextManifest,
} from './agent-run-context-manifest.js'

describe('Agent Run Context Manifest', () => {
  it('captures immutable hashes and timestamps for every mutable Context item', () => {
    const pack: ContextPack = {
      tenantId: 'd28b9a59-b1c3-4ccf-9626-c7acbb0ddd19', agentId: 'xiwei',
      taskId: 'task-1', projectId: 'project-1', entity: { type: 'product', id: 'product-1' },
      goal: 'Extract current product tolerance.', workingMemory: ['Current stage: extraction'],
      businessFacts: [{ id: 'fact-1', kind: 'KNOWLEDGE', text: 'Tolerance evidence exists.',
        occurredAt: '2026-08-12T08:00:00.000Z', evidenceRefs: ['evidence-1'], priority: 95 }],
      memories: [{ id: 'external-memory-1', bankId: 'bank-private', sourceRecordId: 'record-1',
        sourceEventId: 'event-1', evidenceRefs: ['evidence-2'], type: 'experience',
        text: 'Verify tolerances against current Evidence.', score: 0.91 }],
      estimatedTokens: 120, maxTokens: 512,
    }
    const capturedAt = new Date('2026-08-12T09:00:00.000Z')

    const manifest = buildAgentRunContextManifest({
      runId: 'run-1', pack, capturedAt,
      referenceVersions: {
        'business-fact:fact-1': { version: 3, resourceVersion: 8 },
        'memory:record-1': { resourceVersion: 2 },
      },
    })

    expect(manifest).toMatchObject({
      manifestVersion: '1.0.0', runId: 'run-1', capturedAt: capturedAt.toISOString(),
      goalHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      contextHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      businessFacts: [{ id: 'fact-1', version: 3, resourceVersion: 8,
        contentHash: expect.stringMatching(/^[a-f0-9]{64}$/), capturedAt: capturedAt.toISOString() }],
      recalledMemories: [{ id: 'record-1', externalMemoryId: 'external-memory-1',
        resourceVersion: 2, contentHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        capturedAt: capturedAt.toISOString() }],
    })
    expect(manifest.businessFacts[0]!.contentHash).not.toBe(manifest.recalledMemories[0]!.contentHash)
    expect(JSON.stringify(manifest)).not.toContain('Tolerance evidence exists.')
    expect(JSON.stringify(manifest)).not.toContain('Verify tolerances against current Evidence.')
  })

  it('requires a recoverable controlled Artifact or Evidence ref for consequential Tool Results', () => {
    expect(() => assertControlledToolResultReference({
      kind: 'tool-result', id: 'sha256-only', contentHash: 'a'.repeat(64),
      capturedAt: '2026-08-12T09:00:00.000Z',
    })).toThrowError('UNCONTROLLED_TOOL_RESULT_REFERENCE')
    expect(() => assertControlledToolResultReference({
      kind: 'knowledge-evidence', id: 'evidence-1', resourceVersion: 4,
      contentHash: 'a'.repeat(64), capturedAt: '2026-08-12T09:00:00.000Z',
    })).not.toThrow()
    expect(() => assertControlledToolResultReference({
      kind: 'controlled-artifact', id: 'artifact-1', version: 1,
      contentHash: 'b'.repeat(64), capturedAt: '2026-08-12T09:00:00.000Z',
    })).not.toThrow()
  })
})
