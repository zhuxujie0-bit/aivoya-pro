export const HEYGEN_V3_API_VERSION = 'v3' as const
export const HEYGEN_V3_SPEECH_PROFILE_VERSION = 'heygen-voice-speech/1' as const
export const HEYGEN_V3_RENDER_PROFILE_VERSION = 'heygen-image-avatar/1' as const

export type HeyGenV3Stage = 'speech' | 'video_submit' | 'video_status'
export type HeyGenV3ProviderErrorCode =
  | 'HEYGEN_ABORTED'
  | 'HEYGEN_TIMEOUT'
  | 'HEYGEN_AUTHENTICATION_FAILED'
  | 'HEYGEN_THROTTLED'
  | 'HEYGEN_UNAVAILABLE'
  | 'HEYGEN_INVALID_RESPONSE'
  | 'HEYGEN_SUBMISSION_UNKNOWN'

export class HeyGenV3ProviderError extends DigitalHumanVideoProviderError {
  constructor(
    readonly code: HeyGenV3ProviderErrorCode,
    readonly stage: HeyGenV3Stage,
    readonly retryable: boolean,
    readonly videoId?: string,
  ) {
    super(code, stage, retryable, videoId)
    this.name = 'HeyGenV3ProviderError'
  }
}

export type HeyGenV3VideoStatus = DigitalHumanVideoStatus
export type { DigitalHumanVideoProvider } from './provider-port.js'

export class HeyGenV3Client implements DigitalHumanVideoProvider {
  readonly identity = {
    providerId: 'heygen',
    apiVersion: HEYGEN_V3_API_VERSION,
    modelId: null,
    speechProfileVersion: HEYGEN_V3_SPEECH_PROFILE_VERSION,
    renderProfileVersion: HEYGEN_V3_RENDER_PROFILE_VERSION,
  } as const

  private readonly fetcher: typeof fetch
  private readonly baseUrl: string

  constructor(private readonly options: Readonly<{
    baseUrl: string
    apiKey: string
    fetch?: typeof fetch
    requestTimeoutMs: number
  }>) {
    this.fetcher = options.fetch ?? fetch
    this.baseUrl = options.baseUrl.replace(/\/+$/u, '')
    if (!Number.isSafeInteger(options.requestTimeoutMs) || options.requestTimeoutMs <= 0) {
      throw new TypeError('requestTimeoutMs must be a positive integer')
    }
  }

  async synthesizeSpeech(input: Readonly<{
    text: string
    voiceId: string
    signal: AbortSignal
  }>): Promise<Readonly<{ audioUrl: string; durationMs?: number }>> {
    const payload = await this.request('/v3/voices/speech', 'speech', {
      method: 'POST',
      body: JSON.stringify({ text: input.text, voice_id: input.voiceId, speed: 1 }),
    }, input.signal)
    const data = nestedRecord(payload, 'data')
    const audioUrl = stringField(data, 'audio_url')
    if (!audioUrl || !isSafeHttpsUrl(audioUrl)) this.invalid('speech')
    const duration = data?.duration
    return {
      audioUrl,
      ...(typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
        ? { durationMs: Math.round(duration * 1_000) }
        : {}),
    }
  }

  async submitVideo(input: Readonly<{
    imageUrl: string
    audioUrl: string
    signal: AbortSignal
  }>): Promise<Readonly<{ videoId: string }>> {
    if (!isSafeHttpsUrl(input.imageUrl) || !isSafeHttpsUrl(input.audioUrl)) {
      this.invalid('video_submit')
    }
    const payload = await this.request('/v3/videos', 'video_submit', {
      method: 'POST',
      body: JSON.stringify({
        type: 'image',
        image: { type: 'url', url: input.imageUrl },
        audio_url: input.audioUrl,
        aspect_ratio: '16:9',
        resolution: '720p',
      }),
    }, input.signal)
    const videoId = stringField(nestedRecord(payload, 'data'), 'video_id')
    if (!videoId || !isProviderOperationId(videoId)) {
      throw this.error('HEYGEN_SUBMISSION_UNKNOWN', 'video_submit', false)
    }
    return { videoId }
  }

  async getVideoStatus(videoId: string, signal: AbortSignal): Promise<DigitalHumanVideoStatus> {
    if (!isProviderOperationId(videoId)) this.invalid('video_status')
    const payload = await this.request(
      `/v3/videos/${encodeURIComponent(videoId)}`,
      'video_status',
      { method: 'GET' },
      signal,
      videoId,
    )
    const data = nestedRecord(payload, 'data')
    const status = stringField(data, 'status')?.toLowerCase()
    if (status === 'completed' || status === 'success' || status === 'done') {
      const videoUrl = stringField(data, 'video_url')
      if (!videoUrl || !isSafeHttpsUrl(videoUrl)) this.invalid('video_status', videoId)
      return { status: 'completed', videoUrl }
    }
    if (status === 'failed' || status === 'error') return { status: 'failed' }
    if (status === 'pending' || status === 'processing' || status === 'running'
      || status === 'waiting' || status === 'queued') {
      return { status: 'in_progress' }
    }
    return this.invalid('video_status', videoId)
  }

  private async request(
    path: string,
    stage: HeyGenV3Stage,
    init: RequestInit,
    callerSignal: AbortSignal,
    videoId?: string,
  ): Promise<unknown> {
    if (callerSignal.aborted) throw this.error('HEYGEN_ABORTED', stage, false, videoId)
    const controller = new AbortController()
    let abortCause: 'caller' | 'timeout' | undefined
    const abortWith = (cause: 'caller' | 'timeout') => {
      abortCause ??= cause
      controller.abort()
    }
    const callerAbort = () => abortWith('caller')
    callerSignal.addEventListener('abort', callerAbort, { once: true })
    const timer = setTimeout(() => abortWith('timeout'), this.options.requestTimeoutMs)
    try {
      const response = await this.fetcher(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'x-api-key': this.options.apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        signal: controller.signal,
      })
      if (!response.ok) {
        // Every non-2xx at video_submit collapses into SUBMISSION_UNKNOWN by design (the provider
        // may have accepted the job). Never consume or log the provider body: it can echo request
        // prompts, credentials, or signed URLs.
        const providerError = this.httpError(response.status, stage, videoId)
        await response.body?.cancel().catch(() => undefined)
        process.stdout.write(`${JSON.stringify({
          event: 'heygen_http_error', stage, status: response.status, reason: providerError.code,
        })}\n`)
        throw providerError
      }
      try {
        return await response.json()
      } catch {
        if (stage === 'video_submit') {
          throw this.error('HEYGEN_SUBMISSION_UNKNOWN', stage, false)
        }
        throw this.error('HEYGEN_INVALID_RESPONSE', stage, false, videoId)
      }
    } catch (error) {
      if (error instanceof HeyGenV3ProviderError) throw error
      process.stdout.write(`${JSON.stringify({
        event: 'heygen_transport_error',
        stage,
        reason: transportTelemetryReason(stage, abortCause),
        ...(abortCause === undefined ? {} : { abortCause }),
      })}\n`)
      if (stage === 'video_submit') {
        throw this.error('HEYGEN_SUBMISSION_UNKNOWN', stage, false)
      }
      if (abortCause === 'caller') throw this.error('HEYGEN_ABORTED', stage, false, videoId)
      if (abortCause === 'timeout') throw this.error('HEYGEN_TIMEOUT', stage, true, videoId)
      throw this.error('HEYGEN_UNAVAILABLE', stage, true, videoId)
    } finally {
      clearTimeout(timer)
      callerSignal.removeEventListener('abort', callerAbort)
    }
  }

  private httpError(status: number, stage: HeyGenV3Stage, videoId?: string): HeyGenV3ProviderError {
    if (status === 401 || status === 403) {
      return this.error('HEYGEN_AUTHENTICATION_FAILED', stage, false, videoId)
    }
    if (stage === 'video_submit' && (status === 408 || status === 429 || status >= 500)) {
      return this.error('HEYGEN_SUBMISSION_UNKNOWN', stage, false)
    }
    if (status === 408) return this.error('HEYGEN_TIMEOUT', stage, true, videoId)
    if (status === 429) return this.error('HEYGEN_THROTTLED', stage, true, videoId)
    if (status >= 500) return this.error('HEYGEN_UNAVAILABLE', stage, true, videoId)
    return this.error('HEYGEN_INVALID_RESPONSE', stage, false, videoId)
  }

  private invalid(stage: HeyGenV3Stage, videoId?: string): never {
    throw this.error('HEYGEN_INVALID_RESPONSE', stage, false, videoId)
  }

  private error(
    code: HeyGenV3ProviderErrorCode,
    stage: HeyGenV3Stage,
    retryable: boolean,
    videoId?: string,
  ): HeyGenV3ProviderError {
    return new HeyGenV3ProviderError(code, stage, retryable, videoId)
  }
}

function nestedRecord(value: unknown, field: string): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  const nested = value[field]
  return isRecord(nested) ? nested : undefined
}

function stringField(value: Record<string, unknown> | undefined, field: string): string | undefined {
  const fieldValue = value?.[field]
  return typeof fieldValue === 'string' && fieldValue.trim() ? fieldValue.trim() : undefined
}

function isSafeHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return false
    const hostname = url.hostname.toLowerCase()
    return hostname !== 'localhost'
      && hostname !== '::1'
      && hostname !== '0.0.0.0'
      && !hostname.startsWith('127.')
      && !hostname.endsWith('.local')
  } catch {
    return false
  }
}

function isProviderOperationId(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,256}$/u.test(value)
}

function transportTelemetryReason(
  stage: HeyGenV3Stage,
  abortCause: 'caller' | 'timeout' | undefined,
): HeyGenV3ProviderErrorCode | 'UNKNOWN_SPEECH' | 'UNKNOWN_VIDEO_SUBMIT' | 'UNKNOWN_VIDEO_STATUS' {
  if (stage === 'video_submit' && abortCause !== undefined) return 'HEYGEN_SUBMISSION_UNKNOWN'
  if (abortCause === 'caller') return 'HEYGEN_ABORTED'
  if (abortCause === 'timeout') return 'HEYGEN_TIMEOUT'
  if (stage === 'speech') return 'UNKNOWN_SPEECH'
  if (stage === 'video_submit') return 'UNKNOWN_VIDEO_SUBMIT'
  return 'UNKNOWN_VIDEO_STATUS'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
import {
  DigitalHumanVideoProviderError,
  type DigitalHumanVideoProvider,
  type DigitalHumanVideoStatus,
} from './provider-port.js'
