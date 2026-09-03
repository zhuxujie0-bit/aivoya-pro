import { createHash } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import type {
  DigitalHumanKnowledgePoint,
  GroundedDigitalHumanScript,
} from './grounded-script.js'
import { HeyGenV3ProviderError } from './heygen-v3.js'
import {
  DigitalHumanLiveGenerationError,
  generateDigitalHumanLiveVideo,
  type DigitalHumanLiveCoreDependencies,
} from './live-core.js'
import type { DigitalHumanVideoProvider } from './provider-port.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const productId = '22222222-2222-4222-8222-222222222222'
const avatarImageUrl = 'https://assets.example/avatar.png'
const videoId = 'video-123'
const jobId = '33333333-3333-4333-8333-333333333333'
const generationRecordId = '44444444-4444-4444-8444-444444444444'

const knowledge: readonly DigitalHumanKnowledgePoint[] = [{
  entryId: 'entry-one', versionId: 'version-one', versionNumber: 3,
  title: 'Rated input', body: 'The documented input is 12 kW.', confidence: 94,
  origin: 'AI_EXTRACTED', evidenceIds: ['evidence-one'], contentSha256: 'a'.repeat(64),
}]

const script: GroundedDigitalHumanScript = {
  text: 'Grounded script text.',
  wordCount: 127,
  scriptSha256: createHash('sha256').update('Grounded script text.').digest('hex'),
  knowledgeVersionIds: ['version-one'],
  model: { providerId: 'openai-compatible', modelId: 'gpt-5.6-luna' },
  profileVersion: 'digital-human-script/en-grounded/2',
  promptFingerprint: 'c'.repeat(64),
  tokenUsage: { inputTokens: 321, outputTokens: 145 },
  sentences: [{
    text: 'Grounded script text.', knowledgeVersionIds: ['version-one'],
    supportingSpan: 'Grounded script text.',
    supportingSpanSha256: createHash('sha256').update('Grounded script text.').digest('hex'),
  }],
}

function validMp4(): Uint8Array {
  const bytes = new Uint8Array(100 * 1024 + 1)
  bytes.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d])
  return bytes
}

function dependencies(statuses: Array<'in_progress' | 'completed' | 'failed'> = ['completed']): {
  deps: DigitalHumanLiveCoreDependencies
  loadKnowledge: ReturnType<typeof vi.fn>
  generateScript: ReturnType<typeof vi.fn>
  synthesizeSpeech: ReturnType<typeof vi.fn>
  submitVideo: ReturnType<typeof vi.fn>
  getVideoStatus: ReturnType<typeof vi.fn>
  downloadMp4: ReturnType<typeof vi.fn>
  recordSubmitted: ReturnType<typeof vi.fn>
  sleep: ReturnType<typeof vi.fn>
} {
  const loadKnowledge = vi.fn(async () => knowledge)
  const generateScript = vi.fn(async () => script)
  const synthesizeSpeech = vi.fn(async () => ({
    audioUrl: 'https://files.heygen.test/audio.mp3', durationMs: 8_250,
  }))
  const submitVideo = vi.fn(async () => ({ videoId }))
  let read = 0
  const getVideoStatus = vi.fn(async () => {
    const status = statuses[Math.min(read, statuses.length - 1)]!
    read += 1
    return status === 'completed'
      ? { status, videoUrl: 'https://files.heygen.test/video.mp4' } as const
      : { status } as const
  })
  const videoProvider: DigitalHumanVideoProvider = {
    identity: {
      providerId: 'heygen', apiVersion: 'v3', modelId: null,
      speechProfileVersion: 'heygen-voice-speech/1',
      renderProfileVersion: 'heygen-image-avatar/1',
    },
    synthesizeSpeech,
    submitVideo,
    getVideoStatus,
  }
  const downloadMp4 = vi.fn(async () => validMp4())
  const recordSubmitted = vi.fn(async () => undefined)
  const sleep = vi.fn(async () => undefined)
  return {
    deps: {
      knowledgeSource: { load: loadKnowledge },
      scriptGenerator: { generate: generateScript },
      videoProvider,
      downloadMp4,
      recordSubmitted,
      sleep,
      maxPollAttempts: 3,
      pollIntervalMs: 10,
    },
    loadKnowledge, generateScript, synthesizeSpeech, submitVideo, getVideoStatus,
    downloadMp4, recordSubmitted, sleep,
  }
}

const generationInput = {
  tenantId,
  productId,
  requestId: 'request-one',
  executionBinding: { jobId, generationRecordId, generation: 3 },
  attemptNumber: 1,
  knowledgeVersionIds: ['version-one'],
  evidenceIds: ['evidence-one'],
  signal: new AbortController().signal,
  voiceId: 'voice-01',
  avatarImageUrl,
} as const

describe('generateDigitalHumanLiveVideo', () => {
  it('refuses an invalid attempt or empty frozen input fence before any provider call', async () => {
    const harness = dependencies(['completed'])

    await expect(generateDigitalHumanLiveVideo({
      ...generationInput, attemptNumber: 0, knowledgeVersionIds: [], evidenceIds: [],
    }, harness.deps)).rejects.toThrow('generation input fence is invalid')
    expect(harness.loadKnowledge).not.toHaveBeenCalled()
    expect(harness.submitVideo).not.toHaveBeenCalled()
  })

  it('submits one v3 render and returns exact provider/model/profile/Knowledge/script provenance', async () => {
    const harness = dependencies(['in_progress', 'completed'])

    const output = await generateDigitalHumanLiveVideo(generationInput, harness.deps)

    expect(harness.loadKnowledge).toHaveBeenCalledWith({
      tenantId, productId, requestId: 'request-one',
      knowledgeVersionIds: ['version-one'], evidenceIds: ['evidence-one'],
    })
    expect(harness.synthesizeSpeech).toHaveBeenCalledOnce()
    expect(harness.synthesizeSpeech).toHaveBeenCalledWith({
      text: script.text, voiceId: 'voice-01', signal: generationInput.signal,
    })
    expect(harness.submitVideo).toHaveBeenCalledOnce()
    expect(harness.submitVideo).toHaveBeenCalledWith({
      imageUrl: avatarImageUrl,
      audioUrl: 'https://files.heygen.test/audio.mp3',
      signal: generationInput.signal,
    })
    expect(harness.getVideoStatus).toHaveBeenCalledTimes(2)
    expect(harness.recordSubmitted).toHaveBeenCalledOnce()
    expect(harness.recordSubmitted).toHaveBeenCalledWith(expect.objectContaining({
      executionBinding: generationInput.executionBinding,
      submittedAttemptNumber: 1,
    }))
    expect(harness.recordSubmitted.mock.calls[0]?.[0]?.executionBinding)
      .toBe(generationInput.executionBinding)
    expect(harness.recordSubmitted.mock.invocationCallOrder[0])
      .toBeLessThan(harness.getVideoStatus.mock.invocationCallOrder[0]!)
    expect(harness.sleep).toHaveBeenCalledOnce()
    expect(output).toMatchObject({
      mimeType: 'video/mp4', filename: 'digital-human-22222222.mp4', videoId,
      provenance: {
        schemaVersion: 'digital-human-live-provenance/1',
        knowledge: [{
          entryId: 'entry-one', versionId: 'version-one', versionNumber: 3,
          evidenceIds: ['evidence-one'], contentSha256: 'a'.repeat(64),
        }],
        script,
        speech: {
          providerId: 'heygen', apiVersion: 'v3', modelId: null,
          profileVersion: 'heygen-voice-speech/1', voiceId: 'voice-01', durationMs: 8_250,
          audioUrlSha256: createHash('sha256')
            .update('https://files.heygen.test/audio.mp3').digest('hex'),
        },
        render: {
          providerId: 'heygen', apiVersion: 'v3', modelId: null,
          profileVersion: 'heygen-image-avatar/1', videoId, avatarImageUrl,
          aspectRatio: '16:9', resolution: '720p',
        },
      },
    })
    expect(output.bytes).toEqual(validMp4())
  })

  it('resumes a preserved video_id without reloading, regenerating, synthesizing, or submitting', async () => {
    const first = dependencies(['completed'])
    const completed = await generateDigitalHumanLiveVideo(generationInput, first.deps)
    const recovery = first.recordSubmitted.mock.calls[0]?.[0]
    const resumed = dependencies(['completed'])

    const output = await generateDigitalHumanLiveVideo({
      ...generationInput,
      attemptNumber: 2,
      resume: recovery,
    }, resumed.deps)

    expect(resumed.loadKnowledge).not.toHaveBeenCalled()
    expect(resumed.generateScript).not.toHaveBeenCalled()
    expect(resumed.synthesizeSpeech).not.toHaveBeenCalled()
    expect(resumed.submitVideo).not.toHaveBeenCalled()
    expect(resumed.recordSubmitted).not.toHaveBeenCalled()
    expect(resumed.getVideoStatus).toHaveBeenCalledOnce()
    expect(output.videoId).toBe(videoId)
    expect(output.provenance).toEqual(completed.provenance)
  })

  it.each([
    ['tenantId', 'different-tenant'],
    ['productId', 'different-product'],
    ['requestId', 'different-request'],
  ] as const)('refuses recovery bound to a different %s before any provider call', async (field, value) => {
    const first = dependencies(['completed'])
    await generateDigitalHumanLiveVideo(generationInput, first.deps)
    const recovery = first.recordSubmitted.mock.calls[0]?.[0]
    const resumed = dependencies(['completed'])

    await expect(generateDigitalHumanLiveVideo({
      ...generationInput,
      [field]: value,
      resume: recovery,
    }, resumed.deps)).rejects.toMatchObject({
      code: 'DIGITAL_HUMAN_RECOVERY_INVALID', videoId,
    })
    expect(resumed.loadKnowledge).not.toHaveBeenCalled()
    expect(resumed.getVideoStatus).not.toHaveBeenCalled()
  })

  it('refuses recovery bound to a different stable job generation', async () => {
    const first = dependencies(['completed'])
    await generateDigitalHumanLiveVideo({
      ...generationInput, executionBinding: { jobId, generationRecordId, generation: 3 },
    }, first.deps)
    const recovery = first.recordSubmitted.mock.calls[0]?.[0]
    const resumed = dependencies(['completed'])

    await expect(generateDigitalHumanLiveVideo({
      ...generationInput,
      executionBinding: { jobId, generationRecordId, generation: 4 },
      resume: recovery,
    }, resumed.deps)).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_RECOVERY_INVALID', videoId })
    expect(resumed.getVideoStatus).not.toHaveBeenCalled()
  })

  it('rejects an unversioned durable recovery state before any provider call', async () => {
    const first = dependencies(['completed'])
    const completed = await generateDigitalHumanLiveVideo(generationInput, first.deps)
    const resumed = dependencies(['completed'])

    await expect(generateDigitalHumanLiveVideo({
      ...generationInput,
      resume: {
        schemaVersion: 'legacy', tenantId, productId, requestId: 'request-one',
        executionBinding: generationInput.executionBinding,
        videoId, provenance: completed.provenance,
      } as never,
    }, resumed.deps)).rejects.toMatchObject({
      code: 'DIGITAL_HUMAN_RECOVERY_INVALID', videoId,
    })
    expect(resumed.getVideoStatus).not.toHaveBeenCalled()
  })

  it('preserves recovery state and video_id when the caller aborts during polling', async () => {
    const controller = new AbortController()
    const harness = dependencies(['in_progress'])
    harness.sleep.mockImplementationOnce(async () => { controller.abort() })

    let thrown: unknown
    try {
      await generateDigitalHumanLiveVideo({ ...generationInput, signal: controller.signal }, harness.deps)
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(DigitalHumanLiveGenerationError)
    expect(thrown).toMatchObject({
      code: 'DIGITAL_HUMAN_ABORTED', videoId, recoverable: true,
      recovery: {
        tenantId, productId, requestId: 'request-one', videoId,
        provenance: { render: { videoId } },
      },
    })
    expect(String(thrown)).toBe(
      'DigitalHumanLiveGenerationError: DIGITAL_HUMAN_ABORTED video_id=video-123',
    )
    expect(harness.submitVideo).toHaveBeenCalledOnce()
    expect(harness.getVideoStatus).toHaveBeenCalledOnce()
  })

  it('preserves recovery state on provider errors after submit', async () => {
    const harness = dependencies(['in_progress'])
    harness.getVideoStatus.mockRejectedValueOnce(new HeyGenV3ProviderError(
      'HEYGEN_UNAVAILABLE', 'video_status', true, videoId,
    ))

    await expect(generateDigitalHumanLiveVideo(generationInput, harness.deps))
      .rejects.toMatchObject({
        code: 'DIGITAL_HUMAN_PROVIDER_ERROR', videoId, retryable: true, recoverable: true,
        recovery: { videoId },
      })
    expect(harness.submitVideo).toHaveBeenCalledOnce()
  })

  it('stops after a durable-record failure and exposes the submitted video_id', async () => {
    const sensitiveKey = 'sk-test-SHOULD-NOT-LEAK'
    const sensitiveMessage = `${sensitiveKey} 假正文 database://user:password@host/db?token=secret`
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const harness = dependencies(['completed'])
    harness.recordSubmitted.mockRejectedValueOnce(new Error(sensitiveMessage))

    let thrown: unknown
    try {
      await generateDigitalHumanLiveVideo(generationInput, harness.deps)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toMatchObject({
      code: 'DIGITAL_HUMAN_RECOVERY_RECORD_FAILED', videoId, retryable: false,
      recovery: {
        schemaVersion: 'digital-human-recovery/1', tenantId, productId,
        requestId: 'request-one', videoId,
      },
    })
    const logged = stdout.mock.calls.map(([chunk]) => String(chunk)).join('')
    expect(logged).toContain('"stage":"recovery_record"')
    expect(logged).toContain('"reason":"UNKNOWN_RECOVERY_RECORD"')
    expect(logged).toMatch(/"videoIdSha256":"[a-f0-9]{12}"/u)
    expect(logged).not.toContain(sensitiveKey)
    expect(logged).not.toContain('假正文')
    expect(logged).not.toContain('password')
    expect(logged).not.toContain('?token=secret')
    expect(logged).not.toContain(videoId)
    expect(harness.submitVideo).toHaveBeenCalledOnce()
    expect(harness.getVideoStatus).not.toHaveBeenCalled()
    stdout.mockRestore()
  })

  it('stops at the poll limit with a reusable video_id instead of resubmitting', async () => {
    const harness = dependencies(['in_progress'])

    await expect(generateDigitalHumanLiveVideo(generationInput, harness.deps))
      .rejects.toMatchObject({
        code: 'DIGITAL_HUMAN_POLL_LIMIT', videoId, retryable: true, recoverable: true,
      })
    expect(harness.submitVideo).toHaveBeenCalledOnce()
    expect(harness.getVideoStatus).toHaveBeenCalledTimes(3)
  })
})
