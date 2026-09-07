import { createHash } from 'node:crypto'

import {
  DIGITAL_HUMAN_LIVE_PROVENANCE_SCHEMA_VERSION,
  DIGITAL_HUMAN_RECOVERY_SCHEMA_VERSION,
  digitalHumanRecoveryStateSchema,
  type DigitalHumanExecutionBinding,
  type DigitalHumanLiveProvenance,
  type DigitalHumanRecoveryState,
} from '@aivoya/contracts'
import type {
  DigitalHumanKnowledgePoint,
  GroundedDigitalHumanScript,
} from './grounded-script.js'
import { DigitalHumanMp4DownloadError } from './mp4-download.js'
import {
  DigitalHumanVideoProviderError,
  type DigitalHumanVideoProvider,
} from './provider-port.js'

export {
  DIGITAL_HUMAN_LIVE_PROVENANCE_SCHEMA_VERSION,
  DIGITAL_HUMAN_RECOVERY_SCHEMA_VERSION,
}
export type { DigitalHumanExecutionBinding, DigitalHumanLiveProvenance, DigitalHumanRecoveryState }

export type DigitalHumanLiveGenerationErrorCode =
  | 'DIGITAL_HUMAN_ABORTED'
  | 'DIGITAL_HUMAN_PROVIDER_ERROR'
  | 'DIGITAL_HUMAN_RENDER_FAILED'
  | 'DIGITAL_HUMAN_POLL_LIMIT'
  | 'DIGITAL_HUMAN_DOWNLOAD_ERROR'
  | 'DIGITAL_HUMAN_RECOVERY_RECORD_FAILED'
  | 'DIGITAL_HUMAN_RECOVERY_INVALID'

export class DigitalHumanLiveGenerationError extends Error {
  readonly videoId: string
  readonly recoverable = true

  constructor(
    readonly code: DigitalHumanLiveGenerationErrorCode,
    readonly retryable: boolean,
    readonly recovery: DigitalHumanRecoveryState,
  ) {
    super(`${code} video_id=${recovery.videoId}`)
    this.name = 'DigitalHumanLiveGenerationError'
    this.videoId = recovery.videoId
  }
}

export type DigitalHumanLiveGenerationOutput = Readonly<{
  bytes: Uint8Array
  mimeType: 'video/mp4'
  filename: string
  videoId: string
  provenance: DigitalHumanLiveProvenance
}>

type Sleep = (milliseconds: number, signal: AbortSignal) => Promise<void>

export type DigitalHumanLiveCoreDependencies = Readonly<{
  knowledgeSource: Readonly<{
    load(input: Readonly<{
      tenantId: string
      productId: string
      requestId: string
      knowledgeVersionIds: readonly string[]
      evidenceIds: readonly string[]
    }>): Promise<readonly DigitalHumanKnowledgePoint[]>
  }>
  scriptGenerator: Readonly<{
    generate(input: Readonly<{
      tenantId: string
      requestId: string
      signal: AbortSignal
      knowledge: readonly DigitalHumanKnowledgePoint[]
    }>): Promise<GroundedDigitalHumanScript>
  }>
  videoProvider: DigitalHumanVideoProvider
  downloadMp4(input: Readonly<{
    videoId: string
    videoUrl: string
    signal: AbortSignal
  }>): Promise<Uint8Array>
  recordSubmitted(recovery: DigitalHumanRecoveryState): Promise<void>
  sleep?: Sleep
  maxPollAttempts?: number
  pollIntervalMs?: number
}>

export type GenerateDigitalHumanLiveVideoInput = Readonly<{
  tenantId: string
  productId: string
  requestId: string
  signal: AbortSignal
  voiceId: string
  avatarImageUrl: string
  executionBinding: DigitalHumanExecutionBinding
  attemptNumber: number
  knowledgeVersionIds: readonly string[]
  evidenceIds: readonly string[]
  resume?: DigitalHumanRecoveryState
}>

export async function generateDigitalHumanLiveVideo(
  input: GenerateDigitalHumanLiveVideoInput,
  dependencies: DigitalHumanLiveCoreDependencies,
): Promise<DigitalHumanLiveGenerationOutput> {
  const maxPollAttempts = positiveInteger(dependencies.maxPollAttempts ?? 60, 'maxPollAttempts')
  const pollIntervalMs = nonNegativeInteger(dependencies.pollIntervalMs ?? 15_000, 'pollIntervalMs')
  const sleep = dependencies.sleep ?? abortableSleep
  validateExecutionBinding(input.executionBinding)
  validateGenerationInputFence(input)

  if (input.resume) {
    const recovery = validateRecovery(input.resume, dependencies.videoProvider, input)
    return finishSubmittedRender({
      input,
      dependencies,
      recovery,
      maxPollAttempts,
      pollIntervalMs,
      sleep,
    })
  }

  input.signal.throwIfAborted()
  const knowledge = await dependencies.knowledgeSource.load({
    tenantId: input.tenantId,
    productId: input.productId,
    requestId: input.requestId,
    knowledgeVersionIds: input.knowledgeVersionIds,
    evidenceIds: input.evidenceIds,
  })
  const script = await dependencies.scriptGenerator.generate({
    tenantId: input.tenantId,
    requestId: input.requestId,
    signal: input.signal,
    knowledge,
  })
  const usedKnowledge = selectUsedKnowledge(knowledge, script.knowledgeVersionIds)
  input.signal.throwIfAborted()
  const speech = await dependencies.videoProvider.synthesizeSpeech({
    text: script.text,
    voiceId: input.voiceId,
    signal: input.signal,
  })
  input.signal.throwIfAborted()
  const submission = await dependencies.videoProvider.submitVideo({
    imageUrl: input.avatarImageUrl,
    audioUrl: speech.audioUrl,
    signal: input.signal,
  })
  const identity = dependencies.videoProvider.identity
  const provenance: DigitalHumanLiveProvenance = {
    schemaVersion: DIGITAL_HUMAN_LIVE_PROVENANCE_SCHEMA_VERSION,
    knowledge: usedKnowledge.map((point) => ({
      entryId: point.entryId,
      versionId: point.versionId,
      versionNumber: point.versionNumber,
      confidence: point.confidence,
      origin: point.origin,
      evidenceIds: [...point.evidenceIds],
      contentSha256: point.contentSha256,
    })),
    script: toContractScript(script),
    speech: {
      providerId: identity.providerId,
      apiVersion: identity.apiVersion,
      modelId: identity.modelId,
      profileVersion: identity.speechProfileVersion,
      voiceId: input.voiceId,
      audioUrlSha256: createHash('sha256').update(speech.audioUrl).digest('hex'),
      ...(speech.durationMs === undefined ? {} : { durationMs: speech.durationMs }),
    },
    render: {
      providerId: identity.providerId,
      apiVersion: identity.apiVersion,
      modelId: identity.modelId,
      profileVersion: identity.renderProfileVersion,
      videoId: submission.videoId,
      avatarImageUrl: input.avatarImageUrl,
      aspectRatio: '16:9',
      resolution: '720p',
    },
  }
  const recovery: DigitalHumanRecoveryState = {
    schemaVersion: DIGITAL_HUMAN_RECOVERY_SCHEMA_VERSION,
    tenantId: input.tenantId,
    productId: input.productId,
    requestId: input.requestId,
    executionBinding: input.executionBinding,
    submittedAttemptNumber: input.attemptNumber,
    videoId: submission.videoId,
    provenance,
  }
  try {
    await dependencies.recordSubmitted(recovery)
  } catch {
    // The video is already submitted (paid), so the job blocks rather than resubmits. The database
    // error is deliberately collapsed to a fixed stage code; arbitrary driver messages can contain
    // SQL, connection strings, or tenant data.
    process.stdout.write(`${JSON.stringify({
      event: 'digital_human_recovery_record_failed',
      stage: 'recovery_record',
      reason: 'UNKNOWN_RECOVERY_RECORD',
      videoIdSha256: createHash('sha256').update(submission.videoId).digest('hex').slice(0, 12),
    })}\n`)
    throw new DigitalHumanLiveGenerationError(
      'DIGITAL_HUMAN_RECOVERY_RECORD_FAILED',
      false,
      recovery,
    )
  }
  return finishSubmittedRender({
    input,
    dependencies,
    recovery,
    maxPollAttempts,
    pollIntervalMs,
    sleep,
  })
}

async function finishSubmittedRender(input: Readonly<{
  input: GenerateDigitalHumanLiveVideoInput
  dependencies: DigitalHumanLiveCoreDependencies
  recovery: DigitalHumanRecoveryState
  maxPollAttempts: number
  pollIntervalMs: number
  sleep: Sleep
}>): Promise<DigitalHumanLiveGenerationOutput> {
  const { recovery } = input
  try {
    for (let attempt = 0; attempt < input.maxPollAttempts; attempt += 1) {
      if (input.input.signal.aborted) fail('DIGITAL_HUMAN_ABORTED', true, recovery)
      const status = await input.dependencies.videoProvider.getVideoStatus(
        recovery.videoId,
        input.input.signal,
      )
      if (status.status === 'failed') fail('DIGITAL_HUMAN_RENDER_FAILED', false, recovery)
      if (status.status === 'completed') {
        const bytes = await input.dependencies.downloadMp4({
          videoId: recovery.videoId,
          videoUrl: status.videoUrl,
          signal: input.input.signal,
        })
        return {
          bytes,
          mimeType: 'video/mp4',
          filename: `digital-human-${input.input.productId.slice(0, 8)}.mp4`,
          videoId: recovery.videoId,
          provenance: recovery.provenance,
        }
      }
      if (attempt + 1 < input.maxPollAttempts) {
        await input.sleep(input.pollIntervalMs, input.input.signal)
      }
    }
    fail('DIGITAL_HUMAN_POLL_LIMIT', true, recovery)
  } catch (error) {
    if (error instanceof DigitalHumanLiveGenerationError) throw error
    if (input.input.signal.aborted) fail('DIGITAL_HUMAN_ABORTED', true, recovery)
    if (error instanceof DigitalHumanVideoProviderError) {
      fail('DIGITAL_HUMAN_PROVIDER_ERROR', error.retryable, recovery)
    }
    if (error instanceof DigitalHumanMp4DownloadError) {
      fail('DIGITAL_HUMAN_DOWNLOAD_ERROR', error.retryable, recovery)
    }
    fail('DIGITAL_HUMAN_PROVIDER_ERROR', false, recovery)
  }
}

function validateRecovery(
  recovery: DigitalHumanRecoveryState,
  provider: DigitalHumanVideoProvider,
  input: Pick<GenerateDigitalHumanLiveVideoInput,
    'tenantId' | 'productId' | 'requestId' | 'executionBinding' | 'knowledgeVersionIds' | 'evidenceIds'>,
): DigitalHumanRecoveryState {
  const parsed = digitalHumanRecoveryStateSchema.safeParse(recovery)
  if (!parsed.success) invalidRecovery(recovery)
  const validated = parsed.data
  const render = validated.provenance.render
  const script = validated.provenance.script
  const knowledgeIds = new Set(validated.provenance.knowledge.map(({ versionId }) => versionId))
  const frozenKnowledgeIds = new Set(input.knowledgeVersionIds)
  const frozenEvidenceIds = new Set(input.evidenceIds)
  const valid = validated.tenantId === input.tenantId
    && recovery.productId === input.productId
    && recovery.requestId === input.requestId
    && sameExecutionBinding(validated.executionBinding, input.executionBinding)
    && validated.videoId === render.videoId
    && render.providerId === provider.identity.providerId
    && render.apiVersion === provider.identity.apiVersion
    && render.profileVersion === provider.identity.renderProfileVersion
    && createHash('sha256').update(script.text).digest('hex') === script.scriptSha256
    && script.knowledgeVersionIds.length > 0
    && script.knowledgeVersionIds.every((id) => knowledgeIds.has(id))
    && validated.provenance.knowledge.every(({ versionId, evidenceIds }) =>
      frozenKnowledgeIds.has(versionId) && evidenceIds.every((id) => frozenEvidenceIds.has(id)))
  if (!valid) {
    invalidRecovery(validated)
  }
  return validated
}

function validateExecutionBinding(binding: DigitalHumanExecutionBinding): void {
  if (!binding.jobId.trim()
    || !binding.generationRecordId.trim()
    || !Number.isSafeInteger(binding.generation) || binding.generation < 0) {
    throw new TypeError('executionBinding is invalid')
  }
}

function validateGenerationInputFence(input: Pick<GenerateDigitalHumanLiveVideoInput,
  'attemptNumber' | 'knowledgeVersionIds' | 'evidenceIds'>): void {
  if (!Number.isSafeInteger(input.attemptNumber) || input.attemptNumber <= 0
    || input.knowledgeVersionIds.length === 0 || input.knowledgeVersionIds.length > 128
    || new Set(input.knowledgeVersionIds).size !== input.knowledgeVersionIds.length
    || input.evidenceIds.length === 0 || input.evidenceIds.length > 1_024
    || new Set(input.evidenceIds).size !== input.evidenceIds.length) {
    throw new TypeError('generation input fence is invalid')
  }
}

function sameExecutionBinding(
  left: DigitalHumanExecutionBinding,
  right: DigitalHumanExecutionBinding,
): boolean {
  return left.jobId === right.jobId
    && left.generationRecordId === right.generationRecordId
    && left.generation === right.generation
}

function invalidRecovery(recovery: DigitalHumanRecoveryState): never {
  throw new DigitalHumanLiveGenerationError(
    'DIGITAL_HUMAN_RECOVERY_INVALID',
    false,
    recovery,
  )
}

function selectUsedKnowledge(
  knowledge: readonly DigitalHumanKnowledgePoint[],
  versionIds: readonly string[],
): readonly DigitalHumanKnowledgePoint[] {
  const byId = new Map(knowledge.map((point) => [point.versionId, point]))
  return versionIds.map((versionId) => {
    const point = byId.get(versionId)
    if (!point) throw new TypeError('script cited unavailable Knowledge')
    return point
  })
}

function toContractScript(script: GroundedDigitalHumanScript): DigitalHumanLiveProvenance['script'] {
  return {
    ...script,
    knowledgeVersionIds: [...script.knowledgeVersionIds],
    sentences: script.sentences.map((sentence) => ({
      ...sentence,
      knowledgeVersionIds: [...sentence.knowledgeVersionIds],
    })),
  }
}

function fail(
  code: DigitalHumanLiveGenerationErrorCode,
  retryable: boolean,
  recovery: DigitalHumanRecoveryState,
): never {
  throw new DigitalHumanLiveGenerationError(code, retryable, recovery)
}

function abortableSleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, milliseconds)
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

function positiveInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError(`${label} must be a positive integer`)
  return value
}

function nonNegativeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${label} must be a non-negative integer`)
  return value
}
