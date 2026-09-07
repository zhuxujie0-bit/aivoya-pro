import { describe, expect, it } from 'vitest'

import {
  DIGITAL_HUMAN_RECOVERY_SCHEMA_VERSION,
  digitalHumanRecoveryStateSchema,
} from './digital-human.js'
import { fixedContentAssetJobResultSchema } from './jobs.js'

const recovery = {
  schemaVersion: DIGITAL_HUMAN_RECOVERY_SCHEMA_VERSION,
  tenantId: '11111111-1111-4111-8111-111111111111',
  productId: '22222222-2222-4222-8222-222222222222',
  requestId: 'request-one',
  executionBinding: {
    jobId: '33333333-3333-4333-8333-333333333333',
    generationRecordId: '44444444-4444-4444-8444-444444444444',
    generation: 3,
  },
  submittedAttemptNumber: 1,
  videoId: 'video-123',
  provenance: {
    schemaVersion: 'digital-human-live-provenance/1',
    knowledge: [{
      entryId: 'entry-one', versionId: 'version-one', versionNumber: 3,
      confidence: 94, origin: 'AI_EXTRACTED', evidenceIds: ['evidence-one'],
      contentSha256: 'a'.repeat(64),
    }],
    script: {
      text: 'Grounded script text.', wordCount: 127, scriptSha256: 'b'.repeat(64),
      knowledgeVersionIds: ['version-one'],
      model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' },
      profileVersion: 'digital-human-script/en-grounded/2',
      promptFingerprint: 'c'.repeat(64), tokenUsage: { inputTokens: 321, outputTokens: 145 },
      sentences: [{
        text: 'Grounded script text.', knowledgeVersionIds: ['version-one'],
        supportingSpan: 'Grounded script text.', supportingSpanSha256: 'd'.repeat(64),
      }],
    },
    speech: {
      providerId: 'heygen', apiVersion: 'v3', modelId: null,
      profileVersion: 'heygen-voice-speech/1', voiceId: 'voice-01',
      audioUrlSha256: 'e'.repeat(64), durationMs: 8_250,
    },
    render: {
      providerId: 'heygen', apiVersion: 'v3', modelId: null,
      profileVersion: 'heygen-image-avatar/1', videoId: 'video-123',
      avatarImageUrl: 'https://assets.example/avatar.png', aspectRatio: '16:9',
      resolution: '720p',
    },
  },
} as const

describe('digitalHumanRecoveryStateSchema', () => {
  it('accepts only the safe, fully bound recovery state', () => {
    expect(digitalHumanRecoveryStateSchema.parse(recovery)).toEqual(recovery)
  })

  it('rejects raw provider payloads and secrets instead of persisting them', () => {
    expect(() => digitalHumanRecoveryStateSchema.parse({
      ...recovery,
      providerPayload: { apiKey: 'heygen-secret', raw: { data: 'unbounded' } },
    })).toThrow()
  })

  it('requires the generation record and submitted attempt fence', () => {
    expect(() => digitalHumanRecoveryStateSchema.parse({
      ...recovery,
      executionBinding: { jobId: recovery.executionBinding.jobId, generation: 3 },
    })).toThrow()
    expect(() => digitalHumanRecoveryStateSchema.parse({
      ...recovery,
      submittedAttemptNumber: 0,
    })).toThrow()
  })
})

describe('fixedContentAssetJobResultSchema DIGITAL_HUMAN live output', () => {
  it('preserves storage, video, script, Knowledge and provider provenance without raw payloads', () => {
    const value = {
      generationRecordId: recovery.executionBinding.generationRecordId,
      generationType: 'DIGITAL_HUMAN', truthLabel: 'PROVIDER_GENERATED',
      objectKey: `content-assets/${recovery.tenantId}/${recovery.executionBinding.jobId}/live/digital-human/video-123.mp4`,
      storageProvider: 's3-compatible', mimeType: 'video/mp4', sha256: 'f'.repeat(64),
      byteSize: '102401', filename: 'digital-human.mp4', videoId: 'video-123',
      executionBinding: recovery.executionBinding, provenance: recovery.provenance,
    }

    expect(fixedContentAssetJobResultSchema.parse(value)).toEqual(value)
    expect(() => fixedContentAssetJobResultSchema.parse({
      ...value, rawProviderPayload: { apiKey: 'secret' },
    })).toThrow()
  })

  it('refuses a provider-generated label without full live provenance', () => {
    expect(() => fixedContentAssetJobResultSchema.parse({
      generationRecordId: recovery.executionBinding.generationRecordId,
      generationType: 'DIGITAL_HUMAN', truthLabel: 'PROVIDER_GENERATED',
      objectKey: 'content-assets/video.mp4', mimeType: 'video/mp4', sha256: 'f'.repeat(64),
      byteSize: '102401', filename: 'digital-human.mp4',
    })).toThrow()
  })
})
