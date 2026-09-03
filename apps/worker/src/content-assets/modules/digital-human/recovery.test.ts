import { describe, expect, it, vi } from 'vitest'
import { DigitalHumanRecoveryStoreError } from '@aivoya/database'

import { createDigitalHumanRecoveryPersistence } from './recovery.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const generationRecordId = '22222222-2222-4222-8222-222222222222'
const jobId = '33333333-3333-4333-8333-333333333333'

const recovery = {
  schemaVersion: 'digital-human-recovery/1' as const,
  tenantId,
  productId: '44444444-4444-4444-8444-444444444444',
  requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  executionBinding: { jobId, generationRecordId, generation: 3 },
  submittedAttemptNumber: 1,
  videoId: 'video-123',
  provenance: {
    schemaVersion: 'digital-human-live-provenance/1' as const,
    knowledge: [{
      entryId: 'entry-one', versionId: 'version-one', versionNumber: 1, confidence: 90,
      origin: 'AI_EXTRACTED', evidenceIds: ['evidence-one'], contentSha256: 'a'.repeat(64),
    }],
    script: {
      text: 'Grounded script.', wordCount: 127, scriptSha256: 'b'.repeat(64),
      knowledgeVersionIds: ['version-one'],
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' },
      profileVersion: 'digital-human-script/en-grounded/2' as const,
      promptFingerprint: 'c'.repeat(64), tokenUsage: { inputTokens: 10, outputTokens: 5 },
      sentences: [{
        text: 'Grounded script.', knowledgeVersionIds: ['version-one'],
        supportingSpan: 'Grounded script.', supportingSpanSha256: 'd'.repeat(64),
      }],
    },
    speech: {
      providerId: 'heygen', apiVersion: 'v3', modelId: null,
      profileVersion: 'heygen-voice-speech/1', voiceId: 'voice-01', audioUrlSha256: 'e'.repeat(64),
    },
    render: {
      providerId: 'heygen', apiVersion: 'v3', modelId: null,
      profileVersion: 'heygen-image-avatar/1', videoId: 'video-123',
      avatarImageUrl: 'https://assets.example/avatar.png', aspectRatio: '16:9' as const,
      resolution: '720p' as const,
    },
  },
}

describe('createDigitalHumanRecoveryPersistence', () => {
  it('persists the full validated state with the stable execution and submitted-attempt fence', async () => {
    const recordSubmitted = vi.fn(async () => undefined)
    const persistence = createDigitalHumanRecoveryPersistence({
      store: { recordSubmitted, load: vi.fn() } as never,
      runTransaction: async (_context, callback) => callback({} as never),
    })

    await persistence.recordSubmitted(recovery)

    expect(recordSubmitted).toHaveBeenCalledWith(expect.anything(), {
      tenantId, generationRecordId, backgroundJobId: jobId, jobGeneration: 3,
      submittedAttemptNumber: 1, providerId: 'heygen', providerOperationId: 'video-123',
      recoveryState: recovery,
    })
  })

  it('loads and validates the same state, refusing corrupt or stale values before live generation', async () => {
    const load = vi.fn(async () => recovery)
    const persistence = createDigitalHumanRecoveryPersistence({
      store: { recordSubmitted: vi.fn(), load } as never,
      runTransaction: async (_context, callback) => callback({} as never),
    })

    await expect(persistence.load({
      tenantId, generationRecordId, backgroundJobId: jobId, jobGeneration: 3,
    })).resolves.toEqual(recovery)
    load.mockResolvedValueOnce({ ...recovery, tenantId: 'different-tenant' })
    await expect(persistence.load({
      tenantId, generationRecordId, backgroundJobId: jobId, jobGeneration: 3,
    })).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_RECOVERY_INVALID' })

    load.mockRejectedValueOnce(new DigitalHumanRecoveryStoreError('DIGITAL_HUMAN_RECOVERY_CORRUPT'))
    await expect(persistence.load({
      tenantId, generationRecordId, backgroundJobId: jobId, jobGeneration: 3,
    })).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_RECOVERY_INVALID' })
  })
})
