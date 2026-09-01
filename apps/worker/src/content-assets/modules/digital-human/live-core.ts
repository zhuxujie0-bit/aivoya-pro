import { createHash } from 'node:crypto'

import type {
  DigitalHumanKnowledgePoint,
  GroundedDigitalHumanScript,
} from './grounded-script.js'
import { DigitalHumanMp4DownloadError } from './mp4-download.js'
import {
  DigitalHumanVideoProviderError,
  type DigitalHumanVideoProvider,
} from './provider-port.js'

export const DIGITAL_HUMAN_LIVE_PROVENANCE_SCHEMA_VERSION =
  'digital-human-live-provenance/1' as const
export const DIGITAL_HUMAN_RECOVERY_SCHEMA_VERSION = 'digital-human-recovery/1' as const

export type DigitalHumanExecutionBinding = Readonly<{
  jobId: string
  generation: number
}>

export type DigitalHumanLiveProvenance = Readonly<{
  schemaVersion: typeof DIGITAL_HUMAN_LIVE_PROVENANCE_SCHEMA_VERSION
  knowledge: readonly Readonly<{
    entryId: string
    versionId: string
    versionNumber: number
    confidence: number
    origin: string
    evidenceIds: readonly string[]
    contentSha256: string
  }>[]
  script: GroundedDigitalHumanScript
  speech: Readonly<{
    providerId: string
    apiVersion: string
    modelId: string | null
    profileVersion: string
    voiceId: string
    audioUrlSha256: string
    durationMs?: number
  }>
  render: Readonly<{
    providerId: string
    apiVersion: string
    modelId: string | null
    profileVersion: string
    videoId: string
    avatarImageUrl: string
    aspectRatio: '16:9'
    resolution: '720p'
  }>
}>

export type DigitalHumanRecoveryState = Readonly<{
  schemaVersion: typeof DIGITAL_HUMAN_RECOVERY_SCHEMA_VERSION
  tenantId: string
  productId: string
  requestId: string
  executionBinding: DigitalHumanExecutionBinding
  videoId: string
  provenance: DigitalHumanLiveProvenance
}>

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

  if (input.resume) {
    validateRecovery(input.resume, dependencies.videoProvider, input)
    return finishSubmittedRender({
      input,
      dependencies,
      recovery: withRecoveryVersion(input.resume),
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
    script,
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
    videoId: submission.videoId,
    provenance,
  }
  try {
    await dependencies.recordSubmitted(recovery)
  } catch {
    throw new DigitalHumanLiveGenerationError(
      'DIGITAL_HUMAN_RECOVERY_RECORD_FAILED',
      true,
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
    'tenantId' | 'productId' | 'requestId' | 'executionBinding'>,
): void {
  const render = recovery.provenance.render
  const script = recovery.provenance.script
  const knowledgeIds = new Set(recovery.provenance.knowledge.map(({ versionId }) => versionId))
  const valid = recovery.schemaVersion === DIGITAL_HUMAN_RECOVERY_SCHEMA_VERSION
    && recovery.tenantId === input.tenantId
    && recovery.productId === input.productId
    && recovery.requestId === input.requestId
    && sameExecutionBinding(recovery.executionBinding, input.executionBinding)
    && recovery.videoId.length > 0
    && recovery.videoId === render.videoId
    && recovery.provenance.schemaVersion === DIGITAL_HUMAN_LIVE_PROVENANCE_SCHEMA_VERSION
    && render.providerId === provider.identity.providerId
    && render.apiVersion === provider.identity.apiVersion
    && render.profileVersion === provider.identity.renderProfileVersion
    && createHash('sha256').update(script.text).digest('hex') === script.scriptSha256
    && script.knowledgeVersionIds.length > 0
    && script.knowledgeVersionIds.every((id) => knowledgeIds.has(id))
  if (!valid) {
    throw new DigitalHumanLiveGenerationError(
      'DIGITAL_HUMAN_RECOVERY_INVALID',
      false,
      withRecoveryVersion(recovery),
    )
  }
}

function validateExecutionBinding(binding: DigitalHumanExecutionBinding): void {
  if (!binding.jobId.trim()
    || !Number.isSafeInteger(binding.generation) || binding.generation < 0) {
    throw new TypeError('executionBinding is invalid')
  }
}

function sameExecutionBinding(
  left: DigitalHumanExecutionBinding,
  right: DigitalHumanExecutionBinding,
): boolean {
  return left.jobId === right.jobId && left.generation === right.generation
}

function withRecoveryVersion(recovery: DigitalHumanRecoveryState): DigitalHumanRecoveryState {
  return recovery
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
